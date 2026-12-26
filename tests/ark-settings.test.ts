import { it, beforeEach, afterEach, expect, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { GET, POST } from '@/app/api/admin/ark-settings/route';
import { arkConnection, SeedanceArkService } from '@/services/seedance-ark.service';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), request: vi.fn() }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: mocks.auth }));
vi.mock('@/lib/repos/user-repo', () => ({ findUserById: mocks.user }));
vi.mock('@/lib/ssrf-guard', () => ({ safeFetch: mocks.request }));
const url = 'https://example.org/api/admin/ark-settings';
const base = 'https://video.example.org/api/v3';
const key = 'fixture-value-only';
const request = (action: string, target = base) => POST(new Request(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, base: target, key }),
}));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wc-ark-'));
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
  vi.stubEnv('WC_SETTINGS_KEY', randomBytes(32).toString('hex'));
  vi.stubEnv('WC_ARK_ALLOWED_BASES', base);
  vi.stubEnv('SEEDANCE_ARK_API_KEY', 'environment-fixture');
  vi.stubEnv('MOCK_ENGINES', '0');
  mocks.auth.mockReturnValue({ sub: 'owner', role: 'admin' });
  mocks.user.mockResolvedValue({ role: 'admin' });
  mocks.request.mockImplementation(async () => Response.json({ error: { code: 'task_not_exist' } }, { status: 400 }));
});
afterEach(() => {
  vi.restoreAllMocks(); vi.resetAllMocks(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true });
});
it('requires both active admin membership and admin token before accessing settings', async () => {
  mocks.auth.mockReturnValueOnce(null);
  expect((await GET(new Request(url))).status).toBe(401);
  mocks.auth.mockReturnValueOnce({ sub: 'member', role: 'member' });
  expect((await request('check')).status).toBe(403);
  mocks.user.mockResolvedValueOnce({ role: 'member' });
  expect((await request('save')).status).toBe(403);
  vi.stubEnv('MOCK_ENGINES', '1');
  expect((await request('restore')).status).toBe(403);
  expect(mocks.request).not.toHaveBeenCalled();
});
it.each(['http://video.example.org/api/v3', 'https://other.example.org', base + '?query=1', base + '/other'])('rejects unapproved target %#', async target => {
  expect((await request('save', target)).status).toBe(400);
  expect(mocks.request).not.toHaveBeenCalled();
});
it('checks without changing defaults, encrypts on disk and restores without exposing the key', async () => {
  expect((await request('check')).status).toBe(200);
  expect(arkConnection().managed).toBe(false);
  expect((await request('save')).status).toBe(200);
  expect(mocks.request.mock.calls.every(([, init, opts]) => init.method === 'GET' && opts.maxRedirects === 0)).toBe(true);
  const response = await GET(new Request(url));
  expect(await response.json()).toEqual({ active: base, choices: expect.arrayContaining([base]), invalid: false });
  const file = join(dir, 'data/.provider-settings/ark.enc');
  expect(readFileSync(file).includes(key)).toBe(false);
  expect(statSync(file).mode & 0o077).toBe(0);
  const service = new SeedanceArkService();
  expect((await request('restore')).status).toBe(200);
  expect(arkConnection().key).toBe('environment-fixture');
  mocks.request.mockResolvedValueOnce(Response.json({ id: 'fixture' })).mockResolvedValueOnce(Response.json({
    status: 'succeeded', content: { video_url: 'https://example.org/movie' },
  }));
  await service.generateVideo('fixture', { pollMs: 1, maxPolls: 1 });
  expect(mocks.request.mock.calls.slice(-2).every(([address, init, opts]) =>
    address.startsWith(base + '/') && init.headers.Authorization === 'Bearer ' + key && opts.maxRedirects === 0)).toBe(true);
});
it('rejects generic 404, redacts upstream errors and fails closed on corrupt settings', async () => {
  mocks.request.mockResolvedValueOnce(new Response('not found', { status: 404 }));
  expect((await request('save')).status).toBe(422);
  mocks.request.mockResolvedValueOnce(new Response(key, { status: 401 }));
  expect(await (await request('save')).json()).toEqual({ status: 'auth_error' });
  expect(arkConnection().managed).toBe(false);
  await request('save');
  writeFileSync(join(dir, 'data/.provider-settings/ark.enc'), 'broken');
  expect(arkConnection().key).toBe('');
});

it('does not switch to another billing account when the operator key is missing or changed', async () => {
  const original = process.env.WC_SETTINGS_KEY;
  expect((await request('save')).status).toBe(200);
  for (const changed of [undefined, 'malformed', randomBytes(32).toString('hex')]) {
    vi.stubEnv('WC_SETTINGS_KEY', changed);
    expect(arkConnection()).toMatchObject({ managed: true, key: '' });
  }
  vi.stubEnv('WC_SETTINGS_KEY', original);
  expect(arkConnection()).toEqual({ base, key, managed: true });
  expect(mocks.request).toHaveBeenCalledOnce();
});

it('keeps env-only deployments working when there has never been an override', async () => {
  vi.stubEnv('WC_SETTINGS_KEY', undefined);
  expect(arkConnection()).toMatchObject({ managed: false, key: 'environment-fixture' });
  expect((await request('save')).status).toBe(403);
  expect(mocks.request).not.toHaveBeenCalled();
});
