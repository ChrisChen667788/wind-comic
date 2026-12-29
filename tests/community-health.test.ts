import { describe, expect, it, vi, afterEach } from 'vitest';
import fs, { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { DbUnreachableError, JwtSecretError } from '@/lib/server-misconfig';
import { GET as health } from '@/app/api/health/route';
import { GET as processInfo } from '@/app/api/build-info/route';

const { query, sign, driver } = vi.hoisted(() => ({ query: vi.fn(), sign: vi.fn(), driver: { dialect: 'pg' } }));
vi.mock('@/lib/db', () => ({ dbPath: '/fixture/readonly/work.db' }));
vi.mock('@/lib/db-driver', () => ({ getDbDriver: () => ({ dialect: driver.dialect, get: query }) }));
vi.mock('@/app/api/auth/lib', () => ({ signToken: sign }));

const read = (path: string) => readFileSync(path, 'utf8');
const api = parse(read('docs/openapi.yaml'));
function responseSchema(path: string, status: number) {
  const json = api.paths[path].get.responses[status].content['application/json'];
  const name = json.schema.$ref.split('/').at(-1);
  return api.components.schemas[name];
}

afterEach(() => {
  vi.restoreAllMocks();
  driver.dialect = 'pg';
  query.mockReset();
  sign.mockReset();
});

describe('local diagnostics contract', () => {
  it('returns the documented readiness response without the signed token', async () => {
    sign.mockReturnValue('test-only-marker');
    const res = await health();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toEqual({ ok: true, checks: { db: 'ok', auth: 'ok' } });
    expect(Object.keys(body).sort()).toEqual([...responseSchema('/api/health', 200).required].sort());
    expect(query).toHaveBeenCalledOnce();
    expect(sign).toHaveBeenCalledOnce();
  });

  it('reports both documented failure codes without exposing internal details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValueOnce(new DbUnreachableError('ECONNREFUSED', 'private-host'));
    sign.mockImplementationOnce(() => { throw new JwtSecretError('jwt_secret_weak', 'internal-detail'); });
    const res = await health();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ ok: false, checks: { db: 'fail', auth: 'fail' }, reasons: ['db_unreachable', 'jwt_secret_weak'] });
    const schema = responseSchema('/api/health', res.status);
    expect(Object.keys(body).sort()).toEqual([...schema.required].sort());
    expect(schema.properties.reasons.items.enum).toEqual(expect.arrayContaining(body.reasons));
  });

  it('distinguishes a readable SQLite database from a writable volume', async () => {
    driver.dialect = 'sqlite';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const access = vi.spyOn(fs, 'accessSync').mockImplementation(() => {});
    expect((await health()).status).toBe(200);
    expect(access).toHaveBeenCalledWith('/fixture/readonly/work.db', fs.constants.W_OK);
    access.mockImplementation((path) => {
      if (path === '/fixture/readonly') throw new Error('read only');
    });
    const res = await health();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, checks: { db: 'fail', auth: 'ok' }, reasons: ['db_not_writable'] });
    expect(responseSchema('/api/health', 503).properties.reasons.items.enum).toContain('db_not_writable');
  });

  it('describes the running process rather than a release version', async () => {
    const res = await processInfo();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual([...responseSchema('/api/build-info', res.status).required].sort());
    expect(body.pid).toBe(process.pid);
    expect(body.node).toBe(process.version);
    expect(body.uptimeSec).toBeGreaterThanOrEqual(0);
    expect(Date.parse(body.processStartedAt)).toBeLessThanOrEqual(Date.now());
  });
});

describe('first contribution', () => {
  it('keeps the maintainer, build and private reporting paths reachable', () => {
    const guide = read('CONTRIBUTING.md');
    for (const file of ['MAINTAINERS.md', 'BUILDING.md', 'SECURITY.md', 'docs/openapi.yaml']) {
      expect(guide).toContain('](' + file + ')');
      expect(existsSync(file)).toBe(true);
    }
    expect(guide).toContain('https://atomgit.com/ChrisChen667788/wind-comic/issues');
    const template = read('.gitcode/ISSUE_TEMPLATE.md');
    for (const field of ['SECURITY.md', '版本', '复现步骤', '脱敏', '复测']) expect(template).toContain(field);
  });
});
