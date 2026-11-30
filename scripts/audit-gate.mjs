#!/usr/bin/env node
/**
 * v13.19 — 依赖安全门禁:high / critical 一律拦;**暂无修复版的开发依赖公告可以登记例外,例外自带到期条件**。
 *
 * 为什么不再直接跑 `npm audit --audit-level=high`:
 * 2026-11-17 GHSA-fc5q-39xc-vjpf(picomatch ReDoS)被更新为「≤4.0.7 全部受影响、暂无修复版」。
 * picomatch 经 vitest / vite 进开发依赖树,于是那条命令从这一刻起对**任何提交**都退出 1 ——
 * 包括一个字没改的 main。门禁一直红就等于没有门禁:下一条真正的高危会被同一片红盖住。
 * 那条公告约 16 小时后(11-18)被撤回,所以例外清单现在是空的;但那 16 小时里能选的只有
 * 「顶着红灯推」或「把审计关掉 / 改成 --omit=dev」。下一次再遇到,走下面这套。
 *
 * 也不能改成 `--omit=dev` 了事:那会让开发依赖里**有修复版**的高危永远静默通过。
 *
 * 所以:
 *   1. high / critical 公告默认拦(与原来相同)。
 *   2. 登记在 scripts/audit-exceptions.json 里的公告放行,但每条例外必须同时满足:
 *      a. 只在开发依赖树里 —— `npm audit --omit=dev` 报到它就拦,生产依赖没有例外;
 *      b. 还没有不跨大版本的修复 —— npm 一旦报 fixAvailable(非 semver-major)就拦,提示升级并删掉例外;
 *      c. 没过复核日 —— reviewBy 最多比 addedOn 晚 45 天,到期必须有人重新确认。
 *   3. 例外对应的公告不再命中(已升级 / 公告撤回)→ 也拦,逼着把过期的例外删掉。
 *   4. 审计数据读不到(registry 不通、输出不是预期结构)→ 拦。读不到不等于没有。
 *   5. 例外按「公告 + 包」登记,一条只管一个包:同一条公告命中两个包,就要两条例外。
 *   6. 审计的是**脚本所在的仓库**,不是你当前所在的目录(否则从别处调用会审到别人的依赖树)。
 *
 * 用法:node scripts/audit-gate.mjs          (CI 与 preflight 里跑,非零退出即阻断)
 *      node scripts/audit-gate.mjs --json   (机读)
 */
import { isMain } from './lib/is-main.mjs';
import { spawnSync } from 'child_process';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/** 例外的最长有效期(天)。到期不是自动续,是必须有人重新看一眼。 */
export const MAX_EXCEPTION_DAYS = 45;
const BLOCKING = new Set(['high', 'critical']);
const DAY_MS = 24 * 60 * 60 * 1000;

const isIsoDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const dayOf = (s) => Date.parse(`${s}T00:00:00Z`);
const ghsaOf = (url) => (typeof url === 'string' ? (url.match(/GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i) || [null])[0] : null);

/** npm audit --json 的输出是不是我们认识的结构。认不出一律当「没读到」。 */
export function looksLikeAuditReport(report) {
  return !!(report && typeof report === 'object' && !report.error
    && report.vulnerabilities && typeof report.vulnerabilities === 'object'
    && report.metadata && typeof report.metadata === 'object'
    && report.metadata.vulnerabilities && typeof report.metadata.vulnerabilities === 'object');
}

const SEVERITY_RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const worse = (a, b) => ((SEVERITY_RANK[a] ?? -1) >= (SEVERITY_RANK[b] ?? -1) ? a : b);
const keyOf = (x) => `${x.id}|${x.package}`;

/**
 * 从审计报告里取出公告,按「GHSA + 包名」去重。
 * `via` 里的**对象**是公告本身,**字符串**只是「经由哪个包传过来」—— 后者不是一条新公告。
 *
 * 「有没有修复」只读**带公告对象的那个条目**自己的 fixAvailable,不看只有字符串 via 的上游条目:
 * npm(arborist 的 vuln.js)里 fixAvailable 的**初始值就是 true**,只有根依赖算出结果后才沿 via 往下改写。
 * 所以传递依赖条目上的 true 多半只是「没人算过」—— 2026-11-18 的真实输出里 fdir 就是 true,
 * 而 picomatch 此刻根本没有修复版。把上游的 true 也算进来,今天这道门禁就会误判成「已有修复」。
 */
export function collectAdvisories(report) {
  const byKey = new Map();
  for (const [pkgName, entry] of Object.entries(report.vulnerabilities || {})) {
    for (const via of entry.via || []) {
      if (!via || typeof via !== 'object') continue;
      const id = ghsaOf(via.url) || `npm-${via.source}`;
      const pkg = via.name || pkgName;
      const fix = entry.fixAvailable;
      // 「有修复」只认不跨大版本的:npm 给的 { isSemVerMajor: true } 往往是「把 vitest 降回 3.x」这类回退
      const fixable = fix === true || (!!fix && typeof fix === 'object' && fix.isSemVerMajor === false);
      const key = `${id}|${pkg}`;
      const prev = byKey.get(key);
      byKey.set(key, {
        key,
        id,
        package: pkg,
        severity: prev ? worse(prev.severity, via.severity || entry.severity) : (via.severity || entry.severity),
        title: prev?.title || via.title || '',
        url: prev?.url || via.url || '',
        range: prev?.range || via.range || '',
        fixable: (prev?.fixable ?? false) || fixable,
      });
    }
  }
  return [...byKey.values()];
}

/** 例外条目自身是否合规(与当天日期无关的部分)。返回问题列表。 */
export function exceptionEntryProblems(ex) {
  const p = [];
  const tag = ex && ex.id ? ex.id : JSON.stringify(ex);
  if (!ex || typeof ex !== 'object') return [`例外条目不是对象:${tag}`];
  if (!/^GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}$/i.test(ex.id || '')) p.push(`例外 ${tag}:id 必须是 GHSA 编号`);
  if (typeof ex.package !== 'string' || !ex.package) p.push(`例外 ${tag}:缺 package`);
  if (typeof ex.reason !== 'string' || ex.reason.trim().length < 30) p.push(`例外 ${tag}:reason 要写清为什么可以放行(至少 30 个字符)`);
  if (!isIsoDate(ex.addedOn)) p.push(`例外 ${tag}:addedOn 必须是 YYYY-MM-DD`);
  if (!isIsoDate(ex.reviewBy)) p.push(`例外 ${tag}:reviewBy 必须是 YYYY-MM-DD`);
  if (isIsoDate(ex.addedOn) && isIsoDate(ex.reviewBy)) {
    const span = (dayOf(ex.reviewBy) - dayOf(ex.addedOn)) / DAY_MS;
    if (span <= 0) p.push(`例外 ${tag}:reviewBy 必须晚于 addedOn`);
    if (span > MAX_EXCEPTION_DAYS) p.push(`例外 ${tag}:有效期 ${span} 天,超过上限 ${MAX_EXCEPTION_DAYS} 天`);
  }
  return p;
}

/**
 * 判定。纯函数:审计报告、例外清单、当天日期都由调用方给。
 * @param {{ full: any, prod: any, exceptions: any[], today: string }} input today 为 YYYY-MM-DD
 * @returns {{ ok: boolean, problems: string[], waived: Array<{id:string, package:string, reviewBy:string}>, blocking: number }}
 */
export function evaluateAudit({ full, prod, exceptions, today }) {
  const problems = [];
  const waived = [];
  if (!isIsoDate(today)) return { ok: false, problems: [`today 不是合法日期:${today}`], waived, blocking: 0 };
  if (!looksLikeAuditReport(full)) problems.push('全量审计(npm audit --json)没读到或结构不认识 —— 读不到不等于没有漏洞');
  if (!looksLikeAuditReport(prod)) problems.push('生产依赖审计(npm audit --omit=dev --json)没读到或结构不认识');
  if (!Array.isArray(exceptions)) problems.push('例外清单必须是数组');
  if (problems.length) return { ok: false, problems, waived, blocking: 0 };

  const registered = exceptions.filter((e) => e && typeof e === 'object' && e.id);
  /** 条目自身不合规的例外:问题照报,但**不拿它放行任何东西** */
  const invalid = new Set();
  for (const ex of exceptions) {
    const ps = exceptionEntryProblems(ex);
    if (!ps.length) continue;
    problems.push(...ps);
    if (ex && typeof ex === 'object' && ex.id) invalid.add(keyOf(ex));
  }
  const keys = registered.map(keyOf);
  for (const k of new Set(keys)) if (keys.filter((x) => x === k).length > 1) problems.push(`例外 ${k.replace('|', ' · ')} 登记了不止一次`);
  const exByKey = new Map(registered.map((e) => [keyOf(e), e]));

  const blockingAll = collectAdvisories(full).filter((a) => BLOCKING.has(a.severity));
  const prodKeys = new Set(collectAdvisories(prod).filter((a) => BLOCKING.has(a.severity)).map((a) => a.key));

  for (const adv of blockingAll) {
    const ex = exByKey.get(adv.key);
    const head = `${adv.severity} · ${adv.package} · ${adv.id}(${adv.title})`;
    if (!ex) {
      const others = registered.filter((e) => e.id === adv.id).map((e) => e.package);
      problems.push(others.length
        ? `${head}:例外登记的包是 ${others.join('、')},公告命中的是 ${adv.package} —— 例外按「公告 + 包」登记,一条只管一个包`
        : `${head}:未登记 —— 升级到修复版;确实暂无修复版且只在开发依赖里时,才能在 scripts/audit-exceptions.json 登记例外`);
      continue;
    }
    if (invalid.has(adv.key)) continue;
    if (prodKeys.has(adv.key)) { problems.push(`${head}:在**生产依赖树**里 —— 生产依赖没有例外,必须修`); continue; }
    if (adv.fixable) { problems.push(`${head}:已有不跨大版本的修复 —— 升级,并删掉 scripts/audit-exceptions.json 里这条例外`); continue; }
    if (dayOf(today) > dayOf(ex.reviewBy)) {
      problems.push(`${head}:例外已过复核日 ${ex.reviewBy} —— 重新确认仍无修复版后把 reviewBy 往后改(最多 ${MAX_EXCEPTION_DAYS} 天),或升级并删除`);
      continue;
    }
    waived.push({ id: adv.id, package: adv.package, reviewBy: ex.reviewBy });
  }

  const hitIds = new Set(blockingAll.map((a) => a.id));
  for (const ex of registered) {
    // 同一条公告还在、只是包对不上的,上面已经报过了,这里不重复
    if (!hitIds.has(ex.id)) problems.push(`例外 ${ex.id}(${ex.package})对应的公告已不再命中 —— 把这条例外删掉`);
  }
  return { ok: problems.length === 0, problems, waived, blocking: blockingAll.length };
}

function runAudit(args, cwd) {
  // npm audit 发现漏洞时退出码非 0,结果仍在 stdout;所以只看能不能解析。
  // cwd 固定为仓库根:不给的话 npm 审计的是「你当前所在目录」的依赖树。
  const r = spawnSync('npm', ['audit', '--json', ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  try { return JSON.parse(r.stdout); } catch { return null; }
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let exceptions;
  try { exceptions = JSON.parse(readFileSync(path.join(root, 'scripts', 'audit-exceptions.json'), 'utf8')); } catch (e) {
    console.error(`[audit-gate] 读不到例外清单 scripts/audit-exceptions.json:${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
  const today = new Date().toISOString().slice(0, 10);
  const result = evaluateAudit({ full: runAudit([], root), prod: runAudit(['--omit=dev'], root), exceptions, today });
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ today, ...result }, null, 2)); process.exit(result.ok ? 0 : 1); }
  for (const w of result.waived) console.log(`[audit-gate] 例外放行:${w.package} ${w.id}(开发依赖、暂无修复版;复核日 ${w.reviewBy})`);
  if (!result.ok) {
    console.error(`[audit-gate] ✗ ${result.problems.length} 个问题:`);
    for (const p of result.problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`[audit-gate] ✓ high / critical 公告 ${result.blocking} 条,其中登记例外放行 ${result.waived.length} 条,未登记 0 条`);
}

if (isMain(import.meta.url)) main();
