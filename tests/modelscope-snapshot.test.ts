import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const script = path.resolve('scripts/modelscope-sync.mjs');
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-test-'));
  roots.push(root);
  const cwd = path.join(root, 'repo');
  const card = path.join(cwd, 'docs/modelscope-intro.md');
  const record = path.join(root, 'record');
  fs.mkdirSync(path.dirname(card), { recursive: true });
  const env = {
    PATH: root + path.delimiter + process.env.PATH,
    HOME: root, TMPDIR: root, RECORD: record,
    GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd, env, stdio: 'pipe' });
  const commit = () => {
    git('add', '-A');
    git('-c', 'user.email=test@example.invalid', '-c', 'user.name=test', 'commit', '-qm', 'fixture');
  };
  git('init', '-q');
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  fs.writeFileSync(path.join(cwd, 'package-lock.json'), JSON.stringify({ version: '1.2.3', packages: { '': { version: '1.2.3' } } }));
  fs.writeFileSync(path.join(cwd, 'README.md'), 'project');
  fs.writeFileSync(card, 'committed');
  commit();
  // 模拟 CLI 在介绍页上传处停止。网络和实际账户均不参与。
  fs.writeFileSync(path.join(root, 'modelscope'), [
    '#!/bin/sh', 'set -eu',
    'printf "%s " "$PWD" >> "$RECORD"',
    'cat docs/modelscope-intro.md >> "$RECORD"', 'echo >> "$RECORD"',
    'if [ "$3" = "." ]; then exit 0; fi',
    'echo "$MODELSCOPE_API_TOKEN" >&2', 'exit 8',
  ].join('\n'), { mode: 0o755 });
  return {
    card, cwd, commit,
    run(args: string[], auth = false) {
      const synthetic = 'ms-' + randomUUID();
      const r = spawnSync(process.execPath, [script, ...args], {
        cwd, env: { ...env, MODELSCOPE_API_TOKEN: auth ? synthetic : '' },
        timeout: 15000, encoding: 'utf8',
      });
      const out = r.stdout + r.stderr;
      expect(out.includes(synthetic)).toBe(false);
      expect(fs.readdirSync(root).some(f => f.startsWith('ms-sync-'))).toBe(false);
      const uploads = fs.existsSync(record) ? fs.readFileSync(record, 'utf8').trim().split('\n') : [];
      return { out, status: r.status, uploads };
    },
  };
}

describe('ModelScope 只读取已提交快照', () => {
  it.each([false, true])('工作目录的介绍页草稿不会上传，cardOnly = %s', (cardOnly) => {
    const f = fixture();
    fs.writeFileSync(f.card, 'private draft');
    const r = f.run(cardOnly ? ['--card-only'] : [], true);
    expect(r.status).toBe(1);
    expect(r.uploads).toHaveLength(cardOnly ? 1 : 2);
    expect(new Set(r.uploads).size).toBe(1);
    expect(r.uploads[0]).toMatch(/ms-sync-\S+ committed$/);
  });
  it('检查模式无需令牌，参数拼错不能意外上传', () => {
    const f = fixture();
    const r = f.run(['--dry-run']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('未上传');
    expect(r.uploads).toEqual([]);
    expect(f.run(['--verify-only', '--dry-run'], true)).toMatchObject({ status: 2, uploads: [] });
    expect(f.run(['--dryrun'], true)).toMatchObject({ status: 2, uploads: [] });
    expect(f.run(['--preview-deletes', '--card-only'], true)).toMatchObject({ status: 2, uploads: [] });
  });
  it.each(['nested/.env.local', '.npmrc', 'private.pem', 'app.db-wal', 'bad-link', 'draft'])('拒绝 %s', (filename) => {
    const f = fixture();
    const p = path.join(f.cwd, filename);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (filename === 'bad-link') fs.symlinkSync('../outside', p);
    else if (filename === 'draft') fs.writeFileSync(f.card, '/Users/example/private/file');
    else fs.writeFileSync(p, 'synthetic');
    f.commit();
    const r = f.run([], true);
    expect(r.status).toBe(1);
    expect(r.uploads).toEqual([]);
    expect(r.out).toContain('已停止');
    expect(r.out).not.toContain('example/private');
  });
});
