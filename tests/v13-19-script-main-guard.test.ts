/**
 * v13.19 · 脚本「是不是被直接运行」的判断(scripts/lib/is-main.mjs)。
 *
 * 原写法 `import.meta.url === \`file://${process.argv[1]}\`` 在路径经软链接、含空格或非 ASCII 时为 false:
 * `main()` 不执行,脚本退出码 0、一个字不打印。八个脚本里有三个是门禁(依赖审计、版本哈希核对、
 * 媒体体积预算)—— 门禁静默退出 0 就是放行。本文件全部真跑子进程,不 mock。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isMain } from '../scripts/lib/is-main.mjs';

const HELPER_URL = pathToFileURL(path.resolve('scripts/lib/is-main.mjs')).href;
let tmp = '';
let realTmp = '';

/** 探针脚本:同时报出新判断与旧等式的结果 */
const PROBE = `import { isMain } from ${JSON.stringify(HELPER_URL)};
const legacy = import.meta.url === \`file://\${process.argv[1]}\`;
console.log(JSON.stringify({ isMain: isMain(import.meta.url), legacy }));
`;

function runNode(scriptPath: string, extraEnv: Record<string, string> = {}) {
  return spawnSync(process.execPath, [scriptPath], { encoding: 'utf8', timeout: 60_000, cwd: os.tmpdir(), env: { ...process.env, ...extraEnv } });
}
const probe = (scriptPath: string) => JSON.parse(runNode(scriptPath).stdout.trim()) as { isMain: boolean; legacy: boolean };

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-is-main-'));
  realTmp = fs.realpathSync(tmp);
  fs.mkdirSync(path.join(realTmp, 'plain'));
  fs.writeFileSync(path.join(realTmp, 'plain', 'probe.mjs'), PROBE);
  fs.symlinkSync(path.join(realTmp, 'plain'), path.join(realTmp, 'link'));
  fs.mkdirSync(path.join(realTmp, '带 空格 中文'));
  fs.writeFileSync(path.join(realTmp, '带 空格 中文', 'probe.mjs'), PROBE);
  // 「被别的脚本 import」:入口是 importer,probe 不是 main
  fs.writeFileSync(path.join(realTmp, 'plain', 'importer.mjs'), `import './probe.mjs';\n`);
});
afterAll(() => { if (realTmp) fs.rmSync(realTmp, { recursive: true, force: true }); });

describe('v13.19 · isMain 在各种路径下都认得出「被直接运行」', () => {
  it('普通路径:新旧判断都为 true(对照 —— 平时为什么没出事)', () => {
    expect(probe(path.join(realTmp, 'plain', 'probe.mjs'))).toEqual({ isMain: true, legacy: true });
  });

  it('经软链接目录运行:旧等式 false(脚本什么都不做),新判断 true', () => {
    expect(probe(path.join(realTmp, 'link', 'probe.mjs'))).toEqual({ isMain: true, legacy: false });
  });

  it('路径含空格和中文:旧等式 false,新判断 true', () => {
    expect(probe(path.join(realTmp, '带 空格 中文', 'probe.mjs'))).toEqual({ isMain: true, legacy: false });
  });

  it('被别的脚本 import 时不是 main', () => {
    expect(probe(path.join(realTmp, 'plain', 'importer.mjs'))).toEqual({ isMain: false, legacy: false });
  });

  it('在本测试进程里(入口是 vitest)不是 main;argv 缺失或 URL 不合法也不是', () => {
    expect(isMain(HELPER_URL)).toBe(false);
    expect(isMain(HELPER_URL, undefined)).toBe(false);
    expect(isMain('not-a-url', '/x')).toBe(false);
  });

  it('入口文件已不存在(realpath 抛错)时退回字面比较,不抛异常', () => {
    const ghost = path.join(realTmp, 'ghost.mjs');
    expect(isMain(pathToFileURL(ghost).href, ghost)).toBe(true);
    expect(isMain(pathToFileURL(ghost).href, path.join(realTmp, 'other.mjs'))).toBe(false);
  });
});

describe('v13.19 · 依赖审计门禁经软链接 / 含空格中文的路径运行,照样真的检查', () => {
  /** 把门禁脚本连同 lib 复制到一个目录,给一份空例外清单 */
  function stage(dir: string) {
    fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
    fs.copyFileSync('scripts/audit-gate.mjs', path.join(dir, 'scripts', 'audit-gate.mjs'));
    fs.copyFileSync('scripts/lib/is-main.mjs', path.join(dir, 'scripts', 'lib', 'is-main.mjs'));
    fs.writeFileSync(path.join(dir, 'scripts', 'audit-exceptions.json'), '[]');
  }
  // registry 指到本机没人听的端口:不联网,且门禁此时的正确行为是「读不到 → 退出 1」
  const OFFLINE = { npm_config_registry: 'http://127.0.0.1:9', npm_config_fetch_retries: '0', npm_config_update_notifier: 'false' };

  // 每次调用都建新目录:vitest 配了 retry,固定名字的软链接在重试时会 EEXIST,盖住真正的失败原因
  const fresh = (prefix: string) => fs.mkdtempSync(path.join(realTmp, prefix));
  it.each([
    ['软链接目录', () => { const base = fresh('gate-'); const real = path.join(base, 'real'); stage(real); const link = path.join(base, 'link'); fs.symlinkSync(real, link); return link; }],
    ['含空格和中文的目录', () => { const d = path.join(fresh('gate-'), '门禁 目录'); stage(d); return d; }],
  ])('%s → 退出码 1 并说明原因(修前:退出码 0、没有任何输出)', (_name, make) => {
    const r = runNode(path.join(make(), 'scripts', 'audit-gate.mjs'), OFFLINE);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('读不到不等于没有');
  }, 90_000);
});

describe('v13.19 · scripts/ 里不再有那条脆弱的等式', () => {
  const dir = 'scripts';
  const files = fs.readdirSync(dir).filter((f) => /\.(mjs|js|ts)$/.test(f)).map((f) => path.join(dir, f));
  /** 去掉注释再看:lib/is-main.mjs 的说明里引用了旧写法原文 */
  const code = (f: string) => fs.readFileSync(f, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('窗口自证:扫到了足够多的脚本', () => {
    expect(files.length).toBeGreaterThan(30);
  });

  it('没有脚本再拿 import.meta.url 去和 process.argv[1] 拼的字符串比', () => {
    const fragile = files.filter((f) => /import\.meta\.url\s*===?\s*[`'"]file:\/\//.test(code(f)) || /[`'"]file:\/\/\$\{process\.argv\[1\]\}/.test(code(f)));
    expect(fragile).toEqual([]);
  });

  it('带入口守卫的脚本都改用 isMain(v13.19 时八个;之后新增的 release.mjs 也在内)', () => {
    const users = files.filter((f) => /\bisMain\(import\.meta\.url\)/.test(code(f))).map((f) => path.basename(f)).sort();
    expect(users).toEqual([
      'audit-gate.mjs', 'audit-orphan-endpoints.mjs', 'bind-tripo-desktop.mjs', 'gen-star-history.mjs', 'milestone-pack.mjs', 'modelscope-sync.mjs',
      'optimize-media.mjs', 'platform-report.mjs', 'release-evidence.mjs', 'release.mjs', 'sponsor-slot.mjs', 'sync-doc-stats.mjs', 'sync-version-hashes.mjs',
    ]);
    for (const f of users) expect(code(path.join(dir, f)), f).toContain("from './lib/is-main.mjs'");
  });

  it('镜像里 scripts 是整目录复制的(否则 scripts/lib 进不了镜像,脚本一 import 就崩)', () => {
    const docker = fs.readFileSync('Dockerfile', 'utf-8').split('\n').filter((l) => !l.trim().startsWith('#'));
    expect(docker.filter((l) => /COPY .*\/app\/scripts \.\/scripts/.test(l))).toHaveLength(1);
  });
});
