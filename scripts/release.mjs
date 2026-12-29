#!/usr/bin/env node
/**
 * scripts/release.mjs — 发版的每一步一条命令;版本号只在发版那一刻取。
 *
 * ── 为什么要有它 ────────────────────────────────────────────────────
 * 这个仓库一直是「一个版本 = main 上一次提交 = VERSIONS.md 里一行」,但流程只存在于做过的人的
 * 记忆里,而发版的是好几个互不相通的会话 / 账号。2026-11~12 实际出过的事:
 *
 *   · **号被预先占了**:版本号提前写进计划、分支名、worktree 名、测试文件名。两个会话各开了一个叫
 *     v13.19 的工作目录;v13.14–v13.16 三个号做完没发,后来并进 v13.18,号就此作废。
 *   · **提交标题没按约定写**:回填脚本只认以 `vX.Y` 开头的标题。v13.20 的标题写成了
 *     `release: v13.20.0 …`,它那一行的提交号没被回填,下一版发版时才被拦下。
 *   · **仓库里那份 `scripts/release.sh` 描述的是另一套流程**(要求在 main 上、标题
 *     `chore(release): vX`),没人照着做,它的标题格式回填脚本同样认不出。
 *   · **700 多个版本只有 13 个 tag**:想回到某一版,只能去 VERSIONS.md 里抄提交号。
 *
 * ── 它管什么 ────────────────────────────────────────────────────────
 *   status    现在在哪:远端版本、本地版本、下一个号、差几个提交
 *   next      只打印下一个号(从 **origin/main** 的 package.json 算,不看本地)
 *   start     取号:改 package.json、回填上一版的提交号、在 VERSIONS.md 顶上占一行
 *   verify    核对台账(下面「台账规则」);`--publish` 再核对提交标题和号有没有往前走
 *   commit    提交,标题强制是 `vX.Y: …`;新文件里有像密钥的(.env.production、*.pem …)就停下
 *   publish   核对台账与标题 → 确认远端没往前走 → preflight → 打 tag → `git push --atomic` 把 main 和 tag 一起推
 *   tags      列出主表里还没有 tag 的版本(`--apply` 只在本地建,不推)
 *   fix-rows  修主表各行的格式毛病:补行尾竖线、转义说明里的竖线(否则 GitHub 上那一行会错位)
 *
 * ── 台账规则(`auditLedger`)────────────────────────────────────────
 *   · package.json 的版本是严格的 X.Y.Z;
 *   · VERSIONS.md 里有且只有一行是它,而且它是主表的第一行;
 *   · 全表没有重复的版本号;
 *   · 主表每一行恰好 4 列、日期是真实日期且不在未来、提交号是 `待填` 或十六进制;
 *   · 主表自上而下严格递减;
 *   · 同一大版本里跳过的号,必须登记在 scripts/release-ledger.json 的 retired 里;
 *   · 第一行的说明不能还是占位文字。
 *
 * 「主表」= 包含当前版本那一行、上下连续的版本行。更早的表格形态不一(v2.x 的 P0 标签、
 * 一行多个提交号),不按这套规则管。
 *
 * 脚本靠 cwd 定位仓库(和 competitive-scan.mjs 一样),所以测试可以拿一个临时仓库来跑它。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from './lib/is-main.mjs';

// ─── 版本号 ──────────────────────────────────────────────────────────────

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** '13.22.0' → [13, 22, 0];不是严格的 X.Y.Z 返回 null */
export function parseVersion(v) {
  const m = SEMVER.exec(String(v ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** a < b → 负数;相等 → 0;a > b → 正数。任一不是 X.Y.Z 就抛 —— 比不了的东西不该悄悄算成相等 */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`版本号不是 X.Y.Z:${JSON.stringify(a)} / ${JSON.stringify(b)}`);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * 下一个号。
 *   minor(默认):每一次正常发版 —— 13.22.0 → 13.23.0
 *   patch:对刚发出去的那一版打补丁,不带新能力 —— 13.22.0 → 13.22.1
 *   major:里程碑 —— 13.22.0 → 14.0.0
 */
export function nextVersion(current, kind = 'minor') {
  const v = parseVersion(current);
  if (!v) throw new Error(`当前版本不是 X.Y.Z:${JSON.stringify(current)}`);
  if (kind === 'major') return `${v[0] + 1}.0.0`;
  if (kind === 'patch') return `${v[0]}.${v[1]}.${v[2] + 1}`;
  if (kind === 'minor') return `${v[0]}.${v[1] + 1}.0`;
  throw new Error(`不认识的发版类型:${kind}(只有 minor / patch / major)`);
}

/** 提交标题该用的前缀:13.23.0 → 'v13.23';13.8.1 → 'v13.8.1'(补丁号不能省) */
export function subjectPrefix(version) {
  const v = parseVersion(version);
  if (!v) throw new Error(`版本号不是 X.Y.Z:${JSON.stringify(version)}`);
  return v[2] === 0 ? `v${v[0]}.${v[1]}` : `v${v[0]}.${v[1]}.${v[2]}`;
}

/**
 * 提交标题是不是这一版的发版标题。
 * 与 sync-version-hashes.mjs 认标题的规则保持一致:以 `vX.Y` 或 `vX.Y.Z` 开头,后面紧跟冒号、空白或结尾。
 * (`release: v13.20.0 …` 这种不以 v 开头的,回填脚本认不出 —— 这里同样判不是。)
 */
export function subjectMatchesVersion(subject, version) {
  const v = parseVersion(version);
  if (!v) return false;
  const m = /^v(\d+)\.(\d+)(?:\.(\d+))?(?=[:：\s]|$)/.exec(String(subject ?? ''));
  if (!m) return false;
  return Number(m[1]) === v[0] && Number(m[2]) === v[1] && Number(m[3] ?? 0) === v[2];
}

// ─── VERSIONS.md ────────────────────────────────────────────────────────

const ROW_HEAD = /^\| \*\*v(\d+\.\d+(?:\.\d+)?)\*\* \|/;
const PLACEHOLDER = /TODO|__[A-Z]+__/;

/** 第 i 个字符是否被转义:它前面连续的反斜杠是奇数个(`\|` 是转义;`\\|` 是一个字面反斜杠后面跟着真的列分隔) */
function escapedAt(s, i) {
  let n = 0;
  for (let k = i - 1; k >= 0 && s[k] === '\\'; k--) n++;
  return n % 2 === 1;
}

/** 一行里所有**没转义**的竖线的位置 */
function barePipes(s) {
  const at = [];
  for (let i = 0; i < s.length; i++) if (s[i] === '|' && !escapedAt(s, i)) at.push(i);
  return at;
}

/** 按**没转义**的竖线切一行表格;返回各列(已去首尾空白) */
export function splitCells(line) {
  const s = String(line).trim();
  const parts = [];
  let from = 0;
  for (const i of barePipes(s)) { parts.push(s.slice(from, i)); from = i + 1; }
  parts.push(s.slice(from));
  return parts.slice(1, -1).map((x) => x.trim());
}

const norm = (v) => (v.split('.').length === 2 ? `${v}.0` : v);

/** 全文里所有「| **vX.Y(.Z)** |」开头的行 */
export function versionRows(md) {
  const out = [];
  String(md).split('\n').forEach((raw, lineNo) => {
    const m = ROW_HEAD.exec(raw);
    if (m) out.push({ lineNo, label: m[1], version: norm(m[1]), raw, cells: splitCells(raw) });
  });
  return out;
}

/**
 * 主表:从当前版本那一行开始、往下连续的版本行(按文件里的顺序)。找不到当前版本返回 null。
 * 当前版本上面即使还连着版本行也不算(历史上有两行旧版本被放在了它前面);
 * 上面要是出现了**更新**的版本,由 auditLedger 单独报。
 */
export function mainTable(md, currentVersion) {
  const lines = String(md).split('\n');
  const rows = versionRows(md);
  const at = rows.find((r) => r.version === currentVersion);
  if (!at) return null;
  let bottom = at.lineNo;
  while (bottom + 1 < lines.length && ROW_HEAD.test(lines[bottom + 1])) bottom++;
  return rows.filter((r) => r.lineNo >= at.lineNo && r.lineNo <= bottom);
}

function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function dayAfter(s) {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * 核对台账。返回问题清单(空 = 没问题)。纯函数。
 *
 * @param {{ versionsMd: string, pkgVersion: string, today: string, retired?: string[] }} input
 *   today 是 YYYY-MM-DD。「日期不在未来」留一天余量:行里写的是发版人当地的日期,CI 跑在 UTC。
 */
export function auditLedger({ versionsMd, pkgVersion, today, retired = [] }) {
  const problems = [];
  if (!parseVersion(pkgVersion)) {
    return [`package.json 的版本不是严格的 X.Y.Z:${JSON.stringify(pkgVersion)}`];
  }
  const all = versionRows(versionsMd);

  const seen = new Map();
  for (const r of all) {
    if (seen.has(r.version)) {
      problems.push(`v${r.version} 在 VERSIONS.md 里出现了两次(第 ${seen.get(r.version) + 1} 行和第 ${r.lineNo + 1} 行)`);
    } else seen.set(r.version, r.lineNo);
  }

  const table = mainTable(versionsMd, pkgVersion);
  if (!table) {
    problems.push(`VERSIONS.md 里没有 v${pkgVersion} 这一行(package.json 已经是这个版本)`);
    return problems;
  }
  // 当前版本上面如果还连着更新的版本行,说明有人在表顶加了一行却没改 package.json(或反过来)
  const lines = String(versionsMd).split('\n');
  const above = table[0].lineNo > 0 ? ROW_HEAD.exec(lines[table[0].lineNo - 1]) : null;
  if (above && parseVersion(norm(above[1])) && compareVersions(norm(above[1]), pkgVersion) > 0) {
    problems.push(`表里最新的一行是 v${norm(above[1])},而 package.json 是 ${pkgVersion} —— 两处对不上`);
  }

  const latest = dayAfter(today);
  const retiredSet = new Set(retired);
  table.forEach((r, i) => {
    const where = `第 ${r.lineNo + 1} 行 v${r.label}`;
    if (!parseVersion(r.label)) problems.push(`${where}:版本号要写全三段(X.Y.Z)`);
    // 说明里的分隔符可能刚好抵消缺少的行尾竖线。不能只看列数。
    const line = r.raw.trimEnd();
    if (r.cells.length === 4 && (!line.endsWith('|') || escapedAt(line, line.length - 1))) {
      problems.push(`${where}:应当恰好 4 列,行尾缺少未转义的竖线,请检查说明里的竖线`);
    } else if (r.cells.length !== 4) {
      problems.push(`${where}:应当恰好 4 列,现在是 ${r.cells.length} 列 —— 说明里有没转义的竖线(写成 \\|),GitHub 上这一行会错位`);
    } else {
      const [, date, hash, desc] = r.cells;
      if (!isRealDate(date)) problems.push(`${where}:日期「${date}」不是真实的 YYYY-MM-DD`);
      else if (date > latest) problems.push(`${where}:日期 ${date} 在未来(今天 ${today})`);
      if (!/^`(待填|[a-f0-9]{7,40})`$/.test(hash)) problems.push(`${where}:提交号一栏应是 \`待填\` 或十六进制提交号,现在是「${hash}」`);
      if (!desc) problems.push(`${where}:说明是空的`);
      if (i === 0 && PLACEHOLDER.test(desc)) problems.push(`${where}:说明里还有占位文字(TODO 或 __X__),写完再发`);
    }
    const next = table[i + 1];
    if (!next || !parseVersion(r.version) || !parseVersion(next.version)) return;
    if (compareVersions(r.version, next.version) <= 0) {
      problems.push(`${where} 下面紧跟着 v${next.label} —— 主表要自上而下严格递减`);
      return;
    }
    const [aMaj, aMin] = parseVersion(r.version);
    const [bMaj, bMin] = parseVersion(next.version);
    if (aMaj !== bMaj) return;
    for (let m = bMin + 1; m < aMin; m++) {
      const skipped = `${aMaj}.${m}.0`;
      if (!retiredSet.has(skipped)) {
        problems.push(`v${next.label} 和 v${r.label} 之间跳过了 v${skipped} —— 这个号要么补一行,要么登记进 scripts/release-ledger.json 的 retired(写明为什么没用)`);
      }
    }
  });
  return problems;
}

const SECRET_LIKE = /(^|\/)\.env($|\.)|\.(pem|key|p12|pfx|jks|keystore)$|(^|\/)id_(rsa|dsa|ecdsa|ed25519)($|\.)|(^|\/)(credentials|secrets?|service-account)[\w.-]*\.(json|ya?ml|toml)$/i;
const EXAMPLE_ENV = /(^|\/)\.env(\.[\w-]+)*\.example$/i;

/** 从一批路径里挑出「看起来装着密钥或凭据」的(.env.production、*.pem、id_rsa、credentials.json …);示例文件不算 */
export function suspiciousFiles(paths) {
  return paths.filter((p) => SECRET_LIKE.test(p) && !EXAMPLE_ENV.test(p));
}

/**
 * 推一批版本 tag 的命令:逐个点名,**不用 `--tags`**。
 * `git push --tags` 会把本机所有 tag 一起推上去 —— 这个仓库的本机 checkout 里有不该公开的 tag
 * (改写历史前的备份、早期带日期的旧 tag),2026-12-08 补历史 tag 时差一点就照着旧提示把它们推上去。
 */
export function tagPushCommand(versions, remote = 'origin') {
  // 一个都没有就不给命令:`git push origin`(后面什么都不跟)推的是当前分支,不是「什么都不推」
  if (!versions.length) return '';
  return `git push ${remote} ${versions.map((v) => `refs/tags/v${String(v).replace(/^v/, '')}`).join(' ')}`;
}

/** 发布前另外要成立的两件事:号比远端新;最后一次提交的标题是这一版的发版标题 */
export function auditReleaseCommit({ pkgVersion, originVersion, headSubject }) {
  const problems = [];
  if (!parseVersion(pkgVersion) || !parseVersion(originVersion)) {
    return [`版本号不是 X.Y.Z:本地 ${JSON.stringify(pkgVersion)} / 远端 ${JSON.stringify(originVersion)}`];
  }
  if (compareVersions(pkgVersion, originVersion) <= 0) {
    problems.push(`本地版本 ${pkgVersion} 不比远端的 ${originVersion} 新 —— 还没取号(npm run release -- start),或者这个号已经被别的会话发掉了(合并 origin/main 后再跑一次 npm run release -- start,它会给你改号)`);
  }
  if (!subjectMatchesVersion(headSubject, pkgVersion)) {
    problems.push(`最后一次提交的标题要以「${subjectPrefix(pkgVersion)}: 」开头,现在是「${String(headSubject).slice(0, 60)}」 —— 回填脚本靠这个前缀认版本(用 npm run release -- commit 提交就不会错)`);
  }
  return problems;
}

/** 在 prevVersion 那一行上面插入新版本的占位行。prevVersion 那一行不存在就抛 */
export function scaffoldRow(md, version, today, prevVersion) {
  const lines = String(md).split('\n');
  if (versionRows(md).some((r) => r.version === version)) return md; // 已经有了
  const prev = versionRows(md).find((r) => r.version === prevVersion);
  if (!prev) throw new Error(`VERSIONS.md 里找不到上一版 v${prevVersion} 那一行,不知道新行该插在哪`);
  const row = `| **v${version}** | ${today} | \`待填\` | **TODO 一句话标题**。TODO 这一版交付了什么、怎么验证的、没做什么(整段写在这一行里;竖线要写成 \\|) |`;
  lines.splice(prev.lineNo, 0, row);
  return lines.join('\n');
}

/**
 * 本地「占了号、还没发出去」的行。
 *
 * 不能只看 `待填`:远端最新那一行也是 `待填`(它要等下一版发版时才回填)。也不能只拿原文去比:
 * 行尾多一个空格、换行符是 CRLF、或者有人顺手改了上一版那一行的措辞,原文就对不上了 ——
 * 第一版就是这么写的,会把**别人已经发出去的那一行**当成我的去改号。所以按版本号分三种情况:
 *   · 比远端新 → 只可能是我占的;
 *   · 比远端旧 → 历史遗留的待填行,不是我的;
 *   · 和远端同号 → 本地出现了**两行**同号(撞号后合并,两行都留下了)时,原文和远端不一样的那一行是我的;
 *     只有一行时它就是远端发出去的那一行,不动。
 */
export function pendingLocalRows(md, originMd, originVersion) {
  const canon = (line) => line.replace(/\s+$/, '');
  const theirs = new Set(String(originMd).split('\n').map(canon));
  const rows = versionRows(md).filter((r) => r.cells[2] === '`待填`' && parseVersion(r.version));
  return rows.filter((r) => {
    const c = compareVersions(r.version, originVersion);
    if (c > 0) return true;
    if (c < 0) return false;
    return rows.filter((x) => x.version === r.version).length > 1 && !theirs.has(canon(r.raw));
  });
}

/** 把第 lineNo 行(0 起)改号成 toVersion、日期改成今天。那一行已经有提交号就抛 —— 发出去的不能改号 */
export function renumberRow(md, lineNo, toVersion, today) {
  const lines = String(md).split('\n');
  const raw = lines[lineNo] ?? '';
  if (!ROW_HEAD.test(raw)) throw new Error(`第 ${lineNo + 1} 行不是版本行`);
  if (splitCells(raw)[2] !== '`待填`') {
    throw new Error(`第 ${lineNo + 1} 行已经有提交号(${splitCells(raw)[2]})—— 它发出去了,不能改号`);
  }
  lines[lineNo] = raw.replace(/^\| \*\*v[\d.]+\*\* \| \S+ \|/, `| **v${toVersion}** | ${today} |`);
  return lines.join('\n');
}

/**
 * 主表各行的两种格式毛病,就地修:
 *   · 行尾少了收尾的竖线(Markdown 允许省略,但这样按列读的工具会少读一列);
 *   · 说明里有没转义的竖线(`a|b` 这类),GitHub 会把它当成列分隔,那一行就错位了。
 * 返回 { md, fixed }(fixed = 改了几行)。
 */
export function normalizeRows(md, currentVersion) {
  const table = mainTable(md, currentVersion);
  if (!table) return { md, fixed: 0 };
  const lines = String(md).split('\n');
  let fixed = 0;
  for (const r of table) {
    let raw = r.raw.replace(/\s+$/, '');
    let bare = barePipes(raw);
    if (bare[bare.length - 1] !== raw.length - 1) { raw = `${raw} |`; bare = barePipes(raw); }
    // 前四个结构性的竖线(行首、版本后、日期后、提交号后)和行尾那一个保留,中间多出来的逐个转义
    const extra = new Set(bare.slice(4, -1));
    // replace 的偏移和 barePipes 都按 UTF-16 计数,说明里有 emoji 时也能对齐。
    if (extra.size) raw = raw.replace(/\|/g, (ch, i) => extra.has(i) ? '\\|' : ch);
    if (raw !== r.raw) { lines[r.lineNo] = raw; fixed++; }
  }
  return { md: lines.join('\n'), fixed };
}

// ─── 下面是要碰 git / 文件系统的部分 ─────────────────────────────────────

const ROOT = process.cwd();
const VERSIONS = path.join(ROOT, 'VERSIONS.md');
const PKG = path.join(ROOT, 'package.json');
const LEDGER = path.join(ROOT, 'scripts/release-ledger.json');

function git(args, opts = {}) {
  // maxBuffer:VERSIONS.md 超过 1MB,`git show origin/main:VERSIONS.md` 会撑爆默认的 1MB 缓冲(ENOBUFS)。
  // 第一版就栽在这里 —— 临时仓库里的小文件测不出来,拿真仓库一跑就挂。
  return execFileSync('git', args, {
    cwd: ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...opts,
  }).trim();
}
function gitOk(args) {
  try { git(args); return true; } catch { return false; }
}
function localToday() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function readPkgVersion() {
  return JSON.parse(fs.readFileSync(PKG, 'utf-8')).version || '';
}
function readRetired() {
  if (!fs.existsSync(LEDGER)) return [];
  const j = JSON.parse(fs.readFileSync(LEDGER, 'utf-8'));
  return (j.retired || []).map((r) => r.version);
}
function fail(lines) {
  for (const l of [].concat(lines)) console.error(l);
  process.exit(1);
}
function remoteName(args) {
  const i = args.indexOf('--remote');
  return i >= 0 && args[i + 1] ? args[i + 1] : 'origin';
}
/** 取远端 main 上的版本号。取不到(没联网、没有这个远端)就报错停下 —— 不拿本地的旧数凑合 */
function fetchOriginVersion(remote) {
  try {
    git(['fetch', '--quiet', remote, 'main']);
  } catch (e) {
    fail(`✗ git fetch ${remote} main 失败 —— 取号必须以远端为准,取不到就先别发。\n   ${String(e.stderr || e.message).trim().split('\n')[0]}`);
  }
  const pkg = git(['show', `${remote}/main:package.json`]);
  return JSON.parse(pkg).version || '';
}
/**
 * 把 package.json 的版本改成 version 的那次提交的标题;还没提交、或找不到,返回 ''。
 * 逐个比较「这次提交里的版本」和「它父提交里的版本」,不用 `git log -S`:后者认的是字符串出现次数的变化,
 * 之后有人重排过 package.json 的格式,它就会认到那次格式提交头上。
 */
function bumpCommitSubject(version) {
  const versionAt = (rev) => {
    try { return JSON.parse(git(['show', `${rev}:package.json`])).version || null; } catch { return null; }
  };
  const commits = git(['log', '--format=%H', '-n', '40', '--', 'package.json']).split('\n').filter(Boolean);
  for (const c of commits) {
    if (versionAt(c) !== version) return '';
    if (versionAt(`${c}^`) !== version) return git(['log', '-1', '--format=%s', c]);
  }
  return '';
}

function kindOf(args) {
  if (args.includes('--major')) return 'major';
  if (args.includes('--patch')) return 'patch';
  return 'minor';
}

function cmdStatus(args) {
  const remote = remoteName(args);
  const originVersion = fetchOriginVersion(remote);
  const local = readPkgVersion();
  const ahead = Number(git(['rev-list', '--count', `${remote}/main..HEAD`]));
  const behind = Number(git(['rev-list', '--count', `HEAD..${remote}/main`]));
  console.log(`远端 ${remote}/main:v${originVersion}(${git(['rev-parse', '--short=8', `${remote}/main`])})`);
  console.log(`本地 HEAD      :v${local}(${git(['rev-parse', '--short=8', 'HEAD'])}),领先 ${ahead} 个提交、落后 ${behind} 个`);
  console.log(`下一个号       :v${nextVersion(originVersion)}(补丁 v${nextVersion(originVersion, 'patch')})`);
  if (behind > 0) console.log(`⚠️ 落后于远端 —— 先 git merge ${remote}/main 再取号`);
  const tag = `v${local}`;
  console.log(`tag ${tag}     :${gitOk(['rev-parse', '-q', '--verify', `refs/tags/${tag}`]) ? '本地已有' : '还没有'}`);
}

function cmdNext(args) {
  console.log(nextVersion(fetchOriginVersion(remoteName(args)), kindOf(args)));
}

function cmdStart(args) {
  const remote = remoteName(args);
  const dry = args.includes('--dry-run');
  const originVersion = fetchOriginVersion(remote);
  if (!gitOk(['merge-base', '--is-ancestor', `${remote}/main`, 'HEAD'])) {
    fail(`✗ 当前分支不包含 ${remote}/main 的最新提交 —— 先 git merge ${remote}/main(或 rebase),再取号。\n   在落后的基础上取的号,很可能已经被别的会话发掉了。`);
  }
  const local = readPkgVersion();
  const target = nextVersion(originVersion, kindOf(args));
  const today = localToday();
  const steps = [];
  let md = fs.readFileSync(VERSIONS, 'utf-8');

  // 我这边有没有「占了号、还没发出去」的行?有、而且号不是这次该取的 —— 说明占的号被别的会话先发掉了,改号。
  const originMd = git(['show', `${remote}/main:VERSIONS.md`]);
  const stale = pendingLocalRows(md, originMd, originVersion).filter((r) => r.version !== target);
  if (stale.length > 1) {
    fail(`✗ 本地有 ${stale.length} 行还没发出去的版本(${stale.map((r) => `v${r.label}`).join('、')})—— 一次只发一版,先手工理成一行。`);
  }
  if (stale.length === 1) {
    steps.push(`VERSIONS.md:你占的 v${stale[0].label} 已被别的会话发掉,那一行改号成 v${target}`);
    if (!dry) md = renumberRow(md, stale[0].lineNo, target, today);
  }
  if (local === target && !stale.length) console.log(`✓ 已经取过号了:v${target}`);
  if (local !== target) steps.push(`npm version ${target} --no-git-tag-version`);

  const hasHashScript = fs.existsSync(path.join(ROOT, 'scripts/sync-version-hashes.mjs'));
  if (hasHashScript) steps.push('node scripts/sync-version-hashes.mjs   # 回填上一版的提交号');
  if (!versionRows(md).some((r) => r.version === target)) steps.push(`VERSIONS.md:在 v${originVersion} 上面占一行 v${target}`);

  if (dry) {
    console.log(`[dry-run] 取号 v${target},会做:\n${steps.map((s) => `  · ${s}`).join('\n')}`);
    return;
  }
  if (md !== fs.readFileSync(VERSIONS, 'utf-8')) fs.writeFileSync(VERSIONS, md);
  if (local !== target) {
    execFileSync('npm', ['version', target, '--no-git-tag-version', '--allow-same-version'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  }
  if (hasHashScript) execFileSync('node', ['scripts/sync-version-hashes.mjs'], { cwd: ROOT, stdio: 'inherit' });
  md = fs.readFileSync(VERSIONS, 'utf-8');
  const withRow = scaffoldRow(md, target, today, originVersion);
  if (withRow !== md) fs.writeFileSync(VERSIONS, withRow);

  console.log(`\n✓ 取号 v${target}。接下来:`);
  console.log('  1. 把 VERSIONS.md 顶上那一行的 TODO 写成这一版的说明');
  console.log('  2. node scripts/sync-doc-stats.mjs && node scripts/gen-modelscope-intro.mjs');
  console.log('  3. npx tsc --noEmit -p . && npx vitest run --maxWorkers=2   # 测试数填进说明');
  console.log(`  4. npm run release -- commit -m "一句话说这一版做了什么"   # 标题会是 ${subjectPrefix(target)}: …`);
  console.log('  5. npm run release -- publish');
}

function cmdVerify(args) {
  const pkgVersion = readPkgVersion();
  const problems = auditLedger({
    versionsMd: fs.readFileSync(VERSIONS, 'utf-8'),
    pkgVersion,
    today: localToday(),
    retired: readRetired(),
  });

  // 当前这个版本号是哪次提交写进 package.json 的?它的标题必须认得出版本。
  // 浅克隆拿不到历史就跳过(和 sync-version-hashes 的处理一致);还没提交也跳过。
  const shallow = gitOk(['rev-parse', '--is-shallow-repository']) && git(['rev-parse', '--is-shallow-repository']) === 'true';
  if (!shallow && parseVersion(pkgVersion)) {
    const subject = bumpCommitSubject(pkgVersion);
    if (subject && !subjectMatchesVersion(subject, pkgVersion)) {
      problems.push(`把版本改成 ${pkgVersion} 的那次提交,标题是「${subject.slice(0, 60)}」—— 要以「${subjectPrefix(pkgVersion)}: 」开头`);
    }
  }

  if (args.includes('--publish')) {
    const originVersion = fetchOriginVersion(remoteName(args));
    problems.push(...auditReleaseCommit({ pkgVersion, originVersion, headSubject: git(['log', '-1', '--format=%s']) }));
  }

  if (problems.length) {
    fail([`❌ 发版台账有 ${problems.length} 处问题:`, ...problems.map((p) => `   · ${p}`), '   规则见 docs/RELEASING.md']);
  }
  const table = mainTable(fs.readFileSync(VERSIONS, 'utf-8'), pkgVersion) || [];
  console.log(`✅ 发版台账:v${pkgVersion},主表 ${table.length} 行,顺序 / 列数 / 日期 / 跳号都对得上`);
}

function cmdCommit(args) {
  const pkgVersion = readPkgVersion();
  const prefix = subjectPrefix(pkgVersion);
  let message;
  const f = args.indexOf('-F');
  const m = args.indexOf('-m');
  if (f >= 0 && args[f + 1]) message = fs.readFileSync(path.resolve(ROOT, args[f + 1]), 'utf-8');
  else if (m >= 0 && args[m + 1]) message = args[m + 1];
  else fail('用法:npm run release -- commit -m "一句话说这一版做了什么"   或   -F <写好的提交信息文件>');

  const [first, ...rest] = message.replace(/\r\n/g, '\n').split('\n');
  let subject = first.trim();
  if (!subject) fail('✗ 提交信息的第一行是空的');
  if (/^v\d/.test(subject)) {
    if (!subjectMatchesVersion(subject, pkgVersion)) {
      fail(`✗ 标题写的版本和 package.json(${pkgVersion})对不上:「${subject.slice(0, 60)}」`);
    }
  } else {
    subject = `${prefix}: ${subject}`;
  }
  const full = [subject, ...rest].join('\n');
  if (!args.includes('--no-add')) {
    // `git add -A` 会把没被 .gitignore 挡住的新文件一起收进来。发版提交是推到公开仓库的,
    // 所以先看一眼新文件里有没有像是装着密钥的 —— 有就停下,让人自己决定。
    const fresh = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
    const risky = suspiciousFiles(fresh);
    if (risky.length) {
      fail([
        `✗ 这 ${risky.length} 个还没进仓库的文件看起来装着密钥或凭据,不会替你提交:`,
        ...risky.map((f) => `   · ${f}`),
        '   不该进仓库 → 加进 .gitignore;确实要进 → 自己 git add 之后用 commit --no-add。',
      ]);
    }
    if (fresh.length) console.log(`  新增 ${fresh.length} 个文件:${fresh.slice(0, 12).join('、')}${fresh.length > 12 ? ' …' : ''}`);
    git(['add', '-A']);
  }
  if (gitOk(['diff', '--cached', '--quiet'])) fail('✗ 没有要提交的改动');
  execFileSync('git', ['commit', '-q', '-F', '-'], { cwd: ROOT, input: full, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`✓ 已提交:${subject}`);
}

function cmdPublish(args) {
  const remote = remoteName(args);
  const dry = args.includes('--dry-run');
  const pkgVersion = readPkgVersion();
  const tag = `v${pkgVersion}`;
  const withTag = !args.includes('--no-tag');

  if (git(['status', '--porcelain'])) fail('✗ 工作区还有没提交的改动 —— 先提交(npm run release -- commit)');
  cmdVerify(['--publish', '--remote', remote]);
  if (!gitOk(['merge-base', '--is-ancestor', `${remote}/main`, 'HEAD'])) {
    fail(`✗ ${remote}/main 在你取号之后又往前走了 —— 别的会话先发了一版。\n   git merge ${remote}/main,再跑一次 npm run release -- start(它会给你改号),重新测、重新提交。`);
  }
  if (withTag) {
    if (gitOk(['rev-parse', '-q', '--verify', `refs/tags/${tag}`])) fail(`✗ 本地已经有 tag ${tag} —— 这个号发过了?`);
    const remoteTag = git(['ls-remote', '--tags', remote, `refs/tags/${tag}`]);
    if (remoteTag) fail(`✗ 远端已经有 tag ${tag} —— 这个号被发掉了,要重新取号`);
  }
  const pushArgs = withTag
    ? ['push', '--atomic', remote, 'HEAD:main', `refs/tags/${tag}`]
    : ['push', remote, 'HEAD:main'];

  if (!args.includes('--skip-preflight')) {
    if (dry) console.log('[dry-run] 会跑:npm run preflight');
    else {
      try {
        execFileSync('npm', ['run', 'preflight'], { cwd: ROOT, stdio: 'inherit' });
      } catch {
        fail('✗ preflight 没过 —— 没有打 tag,也没有推送任何东西。上面红的那几步就是 CI 会红的地方。');
      }
    }
  }
  if (dry) {
    if (withTag) console.log(`[dry-run] 会跑:git tag -a ${tag} -m "Wind Comic ${tag}"`);
    console.log(`[dry-run] 会跑:git ${pushArgs.join(' ')}`);
    return;
  }
  if (withTag) {
    try {
      git(['tag', '-a', tag, '-m', `Wind Comic ${tag}`]);
    } catch (e) {
      fail(`✗ 建 tag ${tag} 失败,没有推送任何东西。\n   ${String(e.stderr || e.message).trim().split('\n')[0]}`);
    }
  }
  try {
    // --atomic:main 和 tag 要么都推上去,要么都不动。两个会话抢同一个号时,后到的那个整体失败,
    // 不会出现「main 推上去了、tag 被拒」或反过来的半截状态。
    execFileSync('git', pushArgs, { cwd: ROOT, stdio: 'inherit' });
  } catch {
    if (withTag) gitOk(['tag', '-d', tag]);
    fail(`✗ 推送被拒,远端没有任何变化${withTag ? `(本地的 tag ${tag} 已删掉)` : ''}。\n   多半是别的会话先发了一版:git merge ${remote}/main → 再跑一次 npm run release -- start(它会给你改号)→ 重新测、重新提交、再 publish。`);
  }
  console.log(`\n✓ 已发布 ${tag}(${git(['rev-parse', '--short=8', 'HEAD'])})。接下来等 CI 和 Docker 两个工作流都绿,再回主仓库快进。`);
}

function cmdTags(args) {
  const pkgVersion = readPkgVersion();
  const table = mainTable(fs.readFileSync(VERSIONS, 'utf-8'), pkgVersion) || [];
  const missing = [];
  for (const r of table) {
    const hash = (r.cells[2] || '').replace(/`/g, '');
    if (!/^[a-f0-9]{7,40}$/.test(hash)) continue;
    if (gitOk(['rev-parse', '-q', '--verify', `refs/tags/v${r.version}`])) continue;
    if (!gitOk(['cat-file', '-e', `${hash}^{commit}`])) continue;
    if (!gitOk(['merge-base', '--is-ancestor', hash, 'HEAD'])) continue; // 不在当前历史里的提交不打 tag
    missing.push({ version: r.version, hash });
  }
  if (!missing.length) { console.log('主表里有提交号的版本都已经有 tag。'); return; }
  console.log(`主表里 ${missing.length} 个版本还没有 tag:`);
  for (const t of missing) console.log(`  v${t.version}  ${t.hash}`);
  if (args.includes('--apply')) {
    for (const t of missing) git(['tag', '-a', `v${t.version}`, t.hash, '-m', `Wind Comic v${t.version}`]);
    console.log(`\n✓ 已在本地建了 ${missing.length} 个 tag(没有推送)。要推,由仓库 owner 决定后执行下面这一条 ——`);
    console.log('   只点名这次新建的 tag。别用 git push --tags:它会把本机所有 tag 都推上去,包括不该公开的。\n');
    console.log(`   ${tagPushCommand(missing.map((t) => t.version))}`);
  } else {
    console.log('\n只是列出来。加 --apply 在本地建 tag(不推送)。');
  }
}

function cmdFixRows() {
  const pkgVersion = readPkgVersion();
  const { md, fixed } = normalizeRows(fs.readFileSync(VERSIONS, 'utf-8'), pkgVersion);
  if (fixed) fs.writeFileSync(VERSIONS, md);
  console.log(fixed ? `✓ 修了 ${fixed} 行(补行尾竖线 / 转义说明里的竖线)` : '主表各行的列数都对,不用改。');
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const table = {
    status: cmdStatus, next: cmdNext, start: cmdStart, verify: cmdVerify,
    commit: cmdCommit, publish: cmdPublish, tags: cmdTags, 'fix-rows': cmdFixRows,
  };
  if (!cmd || !table[cmd]) {
    console.log('用法:npm run release -- <status | next | start | verify | commit | publish | tags | fix-rows>');
    console.log('      完整流程和规则见 docs/RELEASING.md');
    process.exit(cmd ? 1 : 0);
  }
  table[cmd](args);
}

if (isMain(import.meta.url)) main();
