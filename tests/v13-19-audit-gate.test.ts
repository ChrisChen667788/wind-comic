/**
 * v13.19 · 依赖安全门禁(scripts/audit-gate.mjs)。
 *
 * 起因:2026-11-17 picomatch 的 GHSA-fc5q-39xc-vjpf 被更新为「≤4.0.7 全部受影响、暂无修复版」,
 * `npm audit --audit-level=high` 从那一刻起对任何提交都退出 1(picomatch 经 vitest / vite 在开发依赖里)。
 * 约 16 小时后(11-18)公告被撤回。门禁改成:high / critical 默认拦,例外逐条登记,且例外**自带到期条件**。
 *
 * 夹具都是真跑 `npm audit --json` / `npm audit --omit=dev --json` 的原始输出,没有手写:
 *   - full.json / prod.json:2026-11-18 公告还在时抓的;
 *   - full-after-withdrawal.json / prod-after-withdrawal.json:2026-11-26 公告撤回后在本版 lockfile 上抓的;
 *   - registry-unreachable.json:把 registry 指到没人听的端口时的输出。
 * 其它情形都从它们派生,每条只改一处。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  evaluateAudit,
  collectAdvisories,
  exceptionEntryProblems,
  looksLikeAuditReport,
  MAX_EXCEPTION_DAYS,
} from '../scripts/audit-gate.mjs';

const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf-8'));
const FULL = readJson('tests/fixtures/v13-19-audit/full.json');
const PROD = readJson('tests/fixtures/v13-19-audit/prod.json');
/** registry 连不上时 `npm audit --json` 的真实输出(本机把 registry 指到一个没人听的端口抓的) */
const UNREACHABLE = readJson('tests/fixtures/v13-19-audit/registry-unreachable.json');
const FULL_AFTER = readJson('tests/fixtures/v13-19-audit/full-after-withdrawal.json');
const PROD_AFTER = readJson('tests/fixtures/v13-19-audit/prod-after-withdrawal.json');
/** 仓库里实际生效的例外清单 */
const SHIPPED = readJson('scripts/audit-exceptions.json') as Array<Record<string, string>>;
/**
 * 2026-11-18 公告还在时登记过的那一条。公告当天撤回后它已从仓库清单里删掉(门禁自己报的「已不再命中」),
 * 这里留着它推演各种情形。
 */
const EXCEPTIONS: Array<Record<string, string>> = [{
  id: 'GHSA-fc5q-39xc-vjpf',
  package: 'picomatch',
  addedOn: '2026-11-18',
  reviewBy: '2026-12-18',
  reason: 'picomatch 的 ReDoS。公告更新为 ≤4.0.7 全部受影响,最新版就是 4.0.7,暂无修复版;只经 vitest / vite / tinyglobby / fdir 进开发依赖树,工具链不接外部输入。',
}];
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const PICO = 'GHSA-fc5q-39xc-vjpf';
const TODAY = '2026-11-18';

const run = (over: Partial<{ full: unknown; prod: unknown; exceptions: unknown; today: string }> = {}) =>
  evaluateAudit({ full: FULL, prod: PROD, exceptions: EXCEPTIONS, today: TODAY, ...over } as never);

describe('v13.19 · 夹具是真的审计输出', () => {
  it('窗口自证:全量 6 个 high 都来自 picomatch 这一条公告,生产依赖树 0 个', () => {
    expect(FULL.metadata.vulnerabilities.high).toBe(6);
    expect(PROD.metadata.vulnerabilities.total).toBe(0);
    const advs = collectAdvisories(FULL);
    expect(advs.map((a) => a.id)).toEqual([PICO]);
    expect(advs[0]).toMatchObject({ package: 'picomatch', severity: 'high', fixable: false });
  });

  it('`via` 里的字符串只是传递路径,不算新公告(6 个受影响的包 ≠ 6 条公告)', () => {
    expect(Object.keys(FULL.vulnerabilities).length).toBe(6);
    expect(collectAdvisories(FULL)).toHaveLength(1);
  });

  it('上游条目上的 fixAvailable: true 不算「有修复」—— 它是 npm 的初始值,今天的真实输出里 fdir 就是 true', () => {
    // 复审建议过「把只有字符串 via 的上游条目的 fixAvailable 也算进来」。照做的话今天就会误判成已有修复:
    // picomatch 此刻最新版 4.0.7 仍在受影响范围内,根本没有修复版。
    expect(FULL.vulnerabilities.fdir.fixAvailable).toBe(true);
    expect(FULL.vulnerabilities.fdir.via.every((v: unknown) => typeof v === 'string')).toBe(true);
    expect(collectAdvisories(FULL)[0].fixable).toBe(false);
    expect(run().ok).toBe(true);
  });
});

describe('v13.19 · 公告撤回之后(2026-11-26 的真实输出)', () => {
  it('窗口自证:撤回后全量和生产依赖审计都是 0 条', () => {
    expect(FULL_AFTER.metadata.vulnerabilities.total).toBe(0);
    expect(PROD_AFTER.metadata.vulnerabilities.total).toBe(0);
    expect(collectAdvisories(FULL_AFTER)).toEqual([]);
  });

  it('仓库里现在的清单 + 撤回后的审计 → 通过,没有任何放行', () => {
    expect(evaluateAudit({ full: FULL_AFTER, prod: PROD_AFTER, exceptions: SHIPPED, today: '2026-11-26' }))
      .toEqual({ ok: true, problems: [], waived: [], blocking: 0 });
  });

  it('那条例外要是还留着 → 拦,要求删掉(11-26 续做时门禁就是这么报出来的)', () => {
    const r = evaluateAudit({ full: FULL_AFTER, prod: PROD_AFTER, exceptions: EXCEPTIONS, today: '2026-11-26' });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(['例外 GHSA-fc5q-39xc-vjpf(picomatch)对应的公告已不再命中 —— 把这条例外删掉']);
  });
});

describe('v13.19 · 公告还在时的真实状态(2026-11-18)', () => {
  it('登记了例外 → 放行,并说明放行的是哪一条', () => {
    const r = run();
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.blocking).toBe(1);
    expect(r.waived).toEqual([{ id: PICO, package: 'picomatch', reviewBy: '2026-12-18' }]);
  });

  it('对照:没登记例外 → 拦,报出包名和 GHSA 编号(= 原来 npm audit --audit-level=high 的结果)', () => {
    const r = run({ exceptions: [] });
    expect(r.ok).toBe(false);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('picomatch');
    expect(r.problems[0]).toContain(PICO);
    expect(r.problems[0]).toContain('未登记');
  });
});

describe('v13.19 · 例外的三个到期条件', () => {
  it('① 公告出现在生产依赖树里 → 拦(生产依赖没有例外)', () => {
    const prod = clone(PROD);
    prod.vulnerabilities.picomatch = clone(FULL.vulnerabilities.picomatch);
    prod.metadata.vulnerabilities.high = 1;
    const r = run({ prod });
    expect(r.ok).toBe(false);
    expect(r.waived).toEqual([]);
    expect(r.problems.join('\n')).toContain('生产依赖树');
  });

  it('② npm 报已有修复(fixAvailable: true)→ 拦,提示升级并删掉例外', () => {
    const full = clone(FULL);
    full.vulnerabilities.picomatch.fixAvailable = true;
    const r = run({ full });
    expect(r.ok).toBe(false);
    expect(r.waived).toEqual([]);
    expect(r.problems.join('\n')).toMatch(/已有不跨大版本的修复[\s\S]*删掉/);
  });

  it('② 修复以对象给出且不跨大版本 → 同样拦', () => {
    const full = clone(FULL);
    full.vulnerabilities.picomatch.fixAvailable = { name: 'picomatch', version: '4.0.8', isSemVerMajor: false };
    expect(run({ full }).ok).toBe(false);
  });

  it('② 对照:npm 给的「修复」是跨大版本回退(把 vitest 降到 3.x)→ 不算有修复,仍放行', () => {
    expect(FULL.vulnerabilities.picomatch.fixAvailable).toMatchObject({ name: 'vitest', isSemVerMajor: true });
    expect(run().ok).toBe(true);
  });

  it('③ 过了复核日 → 拦;复核日当天还放行', () => {
    expect(run({ today: '2026-12-18' }).ok).toBe(true);
    const late = run({ today: '2026-12-19' });
    expect(late.ok).toBe(false);
    expect(late.waived).toEqual([]);
    expect(late.problems.join('\n')).toContain('已过复核日 2026-12-18');
  });
});

describe('v13.19 · 例外清单不能变成垃圾桶', () => {
  it('公告不再命中(升级了 / 撤回了)→ 拦,要求删掉这条例外', () => {
    const r = run({ full: PROD });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([expect.stringContaining('已不再命中')]);
  });

  it('另一条没登记的 high 混进来 → 只报没登记的那条,已登记的照常放行', () => {
    const full = clone(FULL);
    full.vulnerabilities.next = {
      name: 'next', severity: 'high', isDirect: true, range: '16.0.0 - 16.4.4', nodes: ['node_modules/next'], effects: [],
      via: [{ source: 999001, name: 'next', dependency: 'next', title: 'made-up advisory for this test', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', severity: 'high', range: '<=16.4.4' }],
      fixAvailable: true,
    };
    const r = run({ full });
    expect(r.ok).toBe(false);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain('GHSA-aaaa-bbbb-cccc');
    expect(r.waived.map((w) => w.id)).toEqual([PICO]);
  });

  it('critical 与 high 同样拦', () => {
    const full = clone(FULL);
    full.vulnerabilities.picomatch.via[0].severity = 'critical';
    expect(run({ full, exceptions: [] }).problems[0]).toContain('critical');
  });

  it('只有 moderate → 不拦(门槛仍是 high,与原来一致)', () => {
    const full = clone(FULL);
    for (const v of Object.values(full.vulnerabilities) as Array<{ severity: string; via: unknown[] }>) {
      v.severity = 'moderate';
      for (const via of v.via) if (via && typeof via === 'object') (via as { severity: string }).severity = 'moderate';
    }
    const r = run({ full, exceptions: [] });
    expect(r.ok).toBe(true);
    expect(r.blocking).toBe(0);
  });

  it('例外登记的包名与公告命中的包对不上 → 拦', () => {
    const ex = clone(EXCEPTIONS);
    ex[0].package = 'vitest';
    expect(run({ exceptions: ex }).problems.join('\n')).toContain('登记的包是 vitest');
  });

  it('同一条例外登记两次 → 拦', () => {
    expect(run({ exceptions: [EXCEPTIONS[0], EXCEPTIONS[0]] }).problems.join('\n')).toContain('不止一次');
  });

  /** 同一条 GHSA 同时命中第二个包(多包公告):在真实输出上给 tinyglobby 也挂一份同编号的公告对象 */
  const twoPackages = () => {
    const full = clone(FULL);
    const adv = clone(full.vulnerabilities.picomatch.via[0]);
    adv.name = 'tinyglobby'; adv.dependency = 'tinyglobby';
    full.vulnerabilities.tinyglobby.via.push(adv);
    return full;
  };

  it('一条公告命中两个包:是两条待处理项,例外一条只管一个包', () => {
    const full = twoPackages();
    expect(collectAdvisories(full).map((a) => `${a.id}|${a.package}`).sort()).toEqual([`${PICO}|picomatch`, `${PICO}|tinyglobby`]);
    const r = run({ full });
    expect(r.ok).toBe(false);
    expect(r.blocking).toBe(2);
    expect(r.waived.map((w) => w.package)).toEqual(['picomatch']);
    expect(r.problems).toEqual([expect.stringContaining('例外登记的包是 picomatch,公告命中的是 tinyglobby')]);
  });

  it('两个包各登记一条 → 都放行;结果不随条目先后顺序变', () => {
    const second = { ...EXCEPTIONS[0], package: 'tinyglobby' };
    for (const exceptions of [[EXCEPTIONS[0], second], [second, EXCEPTIONS[0]]]) {
      const r = run({ full: twoPackages(), exceptions });
      expect(r.problems).toEqual([]);
      expect(r.waived.map((w) => w.package).sort()).toEqual(['picomatch', 'tinyglobby']);
    }
  });

  it('同一个包的同一条公告出现在两个条目里(别名安装)→ 仍是一条,严重度取更重的', () => {
    const adv = clone(FULL.vulnerabilities.picomatch.via[0]);
    adv.severity = 'critical';
    const alias = { ...clone(FULL.vulnerabilities.picomatch), name: 'picomatch-alias', via: [adv] };
    // 两种先后顺序都要取到更重的那个(只取后到的话,其中一种顺序会得到 high)
    for (const vulnerabilities of [
      { 'picomatch-alias': alias, ...clone(FULL.vulnerabilities) },
      { ...clone(FULL.vulnerabilities), 'picomatch-alias': alias },
    ]) {
      const advs = collectAdvisories({ ...clone(FULL), vulnerabilities });
      expect(advs).toHaveLength(1);
      expect(advs[0]).toMatchObject({ package: 'picomatch', severity: 'critical' });
    }
  });

  it('例外条目自身不合规(复核日写错)→ 问题照报,而且**不拿它放行**', () => {
    const r = run({ exceptions: [{ ...EXCEPTIONS[0], reviewBy: '2026/12/18' }] });
    expect(r.ok).toBe(false);
    expect(r.waived).toEqual([]);
    expect(r.problems).toEqual([expect.stringContaining('reviewBy 必须是 YYYY-MM-DD')]);
  });
});

describe('v13.19 · 例外条目自身的规矩', () => {
  const base = { id: PICO, package: 'picomatch', addedOn: '2026-11-18', reviewBy: '2026-12-18', reason: '只在开发依赖里,暂无修复版,工具链不接外部输入。——占位说明足够长' };

  it('仓库里的清单是数组,登记的每一条都合规(现在是空的:唯一登记过的那条公告已撤回)', () => {
    expect(Array.isArray(SHIPPED)).toBe(true);
    for (const ex of SHIPPED) expect(exceptionEntryProblems(ex), ex.id).toEqual([]);
    expect(new Set(SHIPPED.map((e) => `${e.id}|${e.package}`)).size).toBe(SHIPPED.length);
  });

  it('推演用的那条(11-18 登记过的原样)本身合规', () => {
    expect(exceptionEntryProblems(EXCEPTIONS[0])).toEqual([]);
  });

  it(`有效期超过 ${MAX_EXCEPTION_DAYS} 天 → 不合规(例外不能一登记就管一年)`, () => {
    expect(exceptionEntryProblems({ ...base, reviewBy: '2026-12-31' })).toEqual([]); // 43 天
    expect(exceptionEntryProblems({ ...base, reviewBy: '2027-01-03' })).toEqual([expect.stringContaining('有效期 46 天,超过上限')]);
    expect(exceptionEntryProblems({ ...base, reviewBy: '2027-11-18' })[0]).toContain('超过上限');
  });

  it('上限那一天本身合规,多一天就不合规(边界)', () => {
    expect(MAX_EXCEPTION_DAYS).toBe(45);
    expect(exceptionEntryProblems({ ...base, reviewBy: '2027-01-02' })).toEqual([]); // 2026-11-18 + 45 天
    expect(exceptionEntryProblems({ ...base, reviewBy: '2027-01-03' })).toHaveLength(1); // + 46 天
  });

  it('复核日不晚于登记日、缺理由、id 不是 GHSA、日期写错 → 各自报出', () => {
    expect(exceptionEntryProblems({ ...base, reviewBy: '2026-11-18' })[0]).toContain('必须晚于');
    expect(exceptionEntryProblems({ ...base, reason: '没事' })[0]).toContain('reason');
    expect(exceptionEntryProblems({ ...base, id: 'CVE-2026-1' })[0]).toContain('GHSA');
    expect(exceptionEntryProblems({ ...base, addedOn: '2026/11/18' })[0]).toContain('addedOn');
    expect(exceptionEntryProblems({ ...base, package: '' })[0]).toContain('package');
  });

  it('条目不合规时整体判定也拦', () => {
    expect(run({ exceptions: [{ ...base, reviewBy: '2027-11-18' }] }).ok).toBe(false);
  });
});

describe('v13.19 · 读不到数据不能放行', () => {
  it.each([
    ['null(npm 输出不是 JSON)', null],
    ['registry 连不上时的真实输出', UNREACHABLE],
    ['结构完整但带 error 字段(审计中途出错)', { ...FULL, error: { summary: '', detail: '' } }],
    ['缺 metadata', { vulnerabilities: {} }],
    ['缺 vulnerabilities', { metadata: { vulnerabilities: { high: 0 } } }],
  ])('全量审计是 %s → 拦', (_name, full) => {
    expect(looksLikeAuditReport(full)).toBe(false);
    const r = run({ full });
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toContain('读不到不等于没有');
  });

  it('生产依赖审计读不到 → 也拦(否则「只在开发依赖里」无从判断)', () => {
    expect(run({ prod: null }).ok).toBe(false);
  });

  it('例外清单不是数组、日期不合法 → 拦', () => {
    expect(run({ exceptions: {} }).ok).toBe(false);
    expect(run({ today: '18/11/2026' }).ok).toBe(false);
  });

  it('对照:结构完整的空报告 + 空例外 → 通过', () => {
    expect(looksLikeAuditReport(PROD)).toBe(true);
    expect(run({ full: PROD, exceptions: [] })).toMatchObject({ ok: true, blocking: 0, waived: [] });
  });

  it('窗口自证:那份「连不上」的夹具确实是 npm 的报错结构', () => {
    expect(Object.keys(UNREACHABLE).sort()).toEqual(['error', 'message']);
    expect(UNREACHABLE.message).toContain('ECONNREFUSED');
  });

  it('真跑脚本:registry 连不上 → 退出码 1,说明原因(不联网:registry 指到本机没人听的端口)', () => {
    const r = spawnSync(process.execPath, ['scripts/audit-gate.mjs'], {
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, npm_config_registry: 'http://127.0.0.1:9', npm_config_fetch_retries: '0', npm_config_update_notifier: 'false' },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('读不到不等于没有');
    expect(r.stdout).not.toContain('✓');
  }, 90_000);
});

describe('v13.19 · 真跑脚本的正常侧(假 npm 喂真实审计输出,不联网)', () => {
  /**
   * 把门禁脚本复制到临时目录,PATH 最前面放一个假的 npm:带 --omit=dev 时吐生产依赖审计,
   * 否则吐全量审计(并像真 npm 一样在有漏洞时退出 1)。例外清单的日期按**今天**现写 ——
   * 脚本用的是真实日期,用仓库里那份的话这条用例过了复核日就会自己变红。
   */
  function stage(exceptions: unknown[]) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wc-audit-gate-')));
    fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.copyFileSync('scripts/audit-gate.mjs', path.join(dir, 'scripts', 'audit-gate.mjs'));
    fs.copyFileSync('scripts/lib/is-main.mjs', path.join(dir, 'scripts', 'lib', 'is-main.mjs'));
    fs.writeFileSync(path.join(dir, 'scripts', 'audit-exceptions.json'), JSON.stringify(exceptions));
    const fx = path.resolve('tests/fixtures/v13-19-audit');
    fs.writeFileSync(path.join(dir, 'bin', 'npm'), [
      '#!/bin/sh',
      `echo "$*" >> "${path.join(dir, 'calls.log')}"`,
      `pwd -P >> "${path.join(dir, 'cwd.log')}"`,
      'case "$*" in',
      `  *--omit=dev*) cat "${path.join(fx, 'prod.json')}" ;;`,
      `  *) cat "${path.join(fx, 'full.json')}"; exit 1 ;;`,
      'esac',
      '',
    ].join('\n'), { mode: 0o755 });
    // 故意从**别的目录**调用:门禁必须审计脚本所在的仓库,而不是当前目录
    const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'audit-gate.mjs')], {
      encoding: 'utf8', timeout: 60_000, cwd: fs.realpathSync(os.tmpdir()),
      env: { ...process.env, PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}` },
    });
    const lines = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf-8').trim().split('\n') : []);
    const calls = lines('calls.log');
    const cwds = lines('cwd.log');
    fs.rmSync(dir, { recursive: true, force: true });
    return { r, calls, cwds, dir };
  }
  const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
  const fresh = { ...EXCEPTIONS[0], addedOn: iso(0), reviewBy: iso(30) };

  it('登记了例外 → 退出码 0,打印放行的是哪一条;全量和生产依赖各审计一次', () => {
    const { r, calls } = stage([fresh]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`例外放行:picomatch ${PICO}`);
    expect(r.stdout).toContain('✓ high / critical 公告 1 条,其中登记例外放行 1 条');
    expect(calls).toEqual(['audit --json', 'audit --json --omit=dev']);
  });

  it('从别的目录调用,npm 仍在脚本所在的仓库根目录里跑(否则审到的是别人的依赖树)', () => {
    const { r, cwds, dir } = stage([fresh]);
    expect(r.status).toBe(0);
    expect(dir).not.toBe(fs.realpathSync(os.tmpdir()));
    expect(cwds).toEqual([dir, dir]);
  });

  it('没登记例外 → 退出码 1,报出 picomatch 那条', () => {
    const { r } = stage([]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(PICO);
    expect(r.stderr).toContain('未登记');
  });

  it('例外已过复核日(按真实日期)→ 退出码 1', () => {
    const { r } = stage([{ ...EXCEPTIONS[0], addedOn: iso(-40), reviewBy: iso(-1) }]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('已过复核日');
  });
});

describe('v13.19 · 接线:CI 与 preflight 跑的都是这道门禁', () => {
  const CI = fs.readFileSync('.github/workflows/ci.yml', 'utf-8');
  const PRE = fs.readFileSync('scripts/preflight.mjs', 'utf-8');
  /** 只看 YAML 里真正执行的 run: 行,不看注释 */
  const ciRunLines = CI.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('run:') || l.startsWith('- run:'));
  /** preflight 里真正执行的命令(STEPS 的 cmd 字段),不看头部注释 */
  const preCmds = [...PRE.matchAll(/cmd:\s*'([^']+)'/g)].map((m) => m[1]);

  it('窗口自证:解析到了 CI 的 run 行和 preflight 的 cmd', () => {
    expect(ciRunLines.length).toBeGreaterThan(5);
    expect(preCmds.length).toBeGreaterThan(5);
  });

  it('CI 的 Security job 执行 node scripts/audit-gate.mjs', () => {
    expect(ciRunLines.filter((l) => l.includes('scripts/audit-gate.mjs'))).toHaveLength(1);
  });

  it('CI 不再直接执行 npm audit --audit-level(否则那条公告会让每次提交都红)', () => {
    expect(ciRunLines.filter((l) => /npm audit\b/.test(l))).toEqual([]);
  });

  it('preflight 同一步也换成了它', () => {
    expect(preCmds).toContain('node scripts/audit-gate.mjs');
    expect(preCmds.filter((c) => /npm audit\b/.test(c))).toEqual([]);
  });

  it('门禁脚本直接运行时才执行检查,被 import 时不跑 npm(否则本文件一导入就会联网)', () => {
    const src = fs.readFileSync('scripts/audit-gate.mjs', 'utf-8');
    expect(src).toContain("import { isMain } from './lib/is-main.mjs';");
    expect(src.split('\n').filter((l) => /\bmain\(\);/.test(l))).toEqual(['if (isMain(import.meta.url)) main();']);
  });
});
