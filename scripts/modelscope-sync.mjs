#!/usr/bin/env node
/**
 * ModelScope 代码镜像 + 模型卡同步 —— v12.340。
 *
 * ## 为什么要有这个脚本
 *
 * 这套同步有三个**每次都要按顺序做、漏一步就出事**的动作,此前全靠人记:
 *
 * 1. **只传 git 跟踪的内容**。直接传工作目录会把 `.env.local`、`node_modules`、
 *    未提交的草稿一起送出去。必须 `git archive HEAD` 导出。
 *
 * 2. **文件夹上传会用仓库根的 README.md 覆盖模型卡**。而 GitHub 版 README 里是
 *    相对路径图片,在 ModelScope 上一张都渲染不出来。**传完必须立刻用
 *    `docs/modelscope-intro.md` 重刷一次模型卡** —— 这一步我已经漏过两次,
 *    最近一次(v12.339)覆盖后卡上留下 30 处相对路径图片。
 *
 * 3. **`--sync` 会删掉「远端有、本地无」的文件**。平台建库时自带的
 *    `configuration.json` 不在 git 里,曾因此被删且无法找回(ModelScope 没有
 *    可用的提交历史 API)。所以默认**不带 --sync**;确需清理陈旧文件时,
 *    先用 `--preview-deletes` 只读地列出会删什么。
 *
 * ## 令牌
 * 先读环境变量 `MODELSCOPE_API_TOKEN`;没有就在终端里**隐藏输入**(v13.0:不回显、不进 shell 历史、
 * 也不出现在命令原文里 —— 此前要用户把占位符换成令牌再跑,占位文字被原样执行过两次)。
 * **不写盘、不打印**。失败输出里可能带 `oauth2:<令牌>@` 形式的远端地址,已做掩码。
 *
 * 用法:
 *   npm run ms:sync                                       # 提示时粘贴令牌(ms- 开头,不回显)
 *   node scripts/modelscope-sync.mjs --preview-deletes    # 只读:列出 --sync 会删什么
 *   npm run ms:sync -- --dry-run                        # 本地检查提交快照，无上传
 *   npm run ms:sync -- --verify-only                    # 只读核对远端，无上传
 *   node scripts/modelscope-sync.mjs --card-only          # 只重刷模型卡
 */
import { privacyRisk } from './media-privacy.mjs';
import { isMain } from './lib/is-main.mjs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = 'haozi667788/wind-comic';
const CARD_SRC = 'docs/modelscope-intro.md';
const RESOLVE = `https://modelscope.cn/models/${REPO}/resolve/master`;

/** 令牌绝不能进终端/日志 —— 见过失败信息里带 oauth2:<令牌>@ 的远端 URL。 */
const redact = (s) => String(s)
  .split(process.env.MODELSCOPE_API_TOKEN?.trim() || '\0').join('***')
  .replace(/ms-[0-9a-f-]{8,}/gi, 'ms-***')
  .replace(/oauth2:[^@\s]+@/g, 'oauth2:***@');

function sh(cmd, args, opts = {}) {
  try {
    const env = { ...process.env };
    if (cmd !== 'modelscope') delete env.MODELSCOPE_API_TOKEN;
    return execFileSync(cmd, args, { stdio: 'pipe', env, encoding: 'utf-8', maxBuffer: 1 << 28, ...opts });
  } catch (e) {
    throw new Error(redact(`${e.stdout || ''}${e.stderr || ''}${e.message}`).slice(0, 800));
  }
}

/** 导出 git 跟踪的内容到临时目录 —— 绝不直接传工作目录。 */
export function exportTracked(dest) {
  fs.mkdirSync(dest, { recursive: true });
  // 带上 LFS 成片后,完整 tar 已超过 sh 的 256 MiB 输出缓冲。让 git 直接写文件。
  const tmp = path.resolve(dest, '.export.tar');
  try {
    sh('git', ['archive', 'HEAD', '--format=tar', '--output', tmp]);
    sh('tar', ['-xf', tmp, '-C', dest]);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink() || (!e.isFile() && !e.isDirectory())) throw Error('快照含链接或特殊文件，已停止');
      if (/^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.ssh|\.aws|\.git|id_rsa|id_ed25519)$/i.test(e.name)
          && e.name !== '.env.example') throw Error('快照含私有配置文件，已停止');
      if (/\.(?:sqlite3?|db)(?:-wal|-shm|-journal)?$|\.(?:pem|p12|pfx|key)$/i.test(e.name)) {
        throw Error('快照含数据库或密钥文件，已停止');
      }
      if (e.isDirectory()) walk(p);
      else files.push(path.relative(dest, p));
    }
  })(dest);
  return files;
}

/** 模型卡自检:GitHub 版 README 的特征是相对路径图片,它在 ModelScope 上渲染不出来。 */
export function cardLooksClobbered(markdown) {
  const rel = (markdown.match(/(?:src|srcset)="assets\//g) || []).length;
  const ms = (markdown.match(/modelscope\.cn\/models\/[^/]+\/[^/]+\/resolve/g) || []).length;
  return { rel, ms, clobbered: rel > 0 };
}

/**
 * v12.458:令牌格式预检。返回 null = 通过;否则返回一句人话 —— **绝不含令牌本身**。
 *
 * 实际发生过两次:一次把占位文字「你的令牌」原样传进来,一次首字符是 macOS 上 ⌥V 打出的「√」
 * (粘贴应是 ⌘V)。两次都一路走到 modelscope CLI 里,炸成几十行 `UnicodeEncodeError: 'latin-1'`
 * 的 Python traceback(令牌被塞进 Cookie 头,HTTP 头只收 latin-1)—— 看不出是令牌错了,
 * 还白白导出了一遍 2000 多个文件。令牌只会是可打印 ASCII,在这里拦下并说清楚。
 */
export function tokenProblem(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return '缺 MODELSCOPE_API_TOKEN(不写盘:请在提示处粘贴,或设环境变量)';
  // v13.0:整段「变量名=令牌」被粘进来(命令行习惯带过来的),令牌本身不含「=」前缀
  if (/^[A-Z][A-Z0-9_]*=/.test(t)) return '看起来粘的是「变量名=令牌」,只需要粘令牌本身(ModelScope 访问令牌,ms- 开头)';
  for (let i = 0; i < t.length; i++) {
    const code = t.charCodeAt(i);
    if (code >= 0x21 && code <= 0x7e) continue;
    const ch = t[i];
    const hint = ch === '√' ? ' —— macOS 上 ⌥V 会打出「√」,粘贴请用 ⌘V'
      : /[\u3400-\u9fff]/.test(ch) ? ' —— 看起来还是占位文字,请换成 ModelScope 个人中心「访问令牌」里的真实令牌'
      : /\s/.test(ch) ? ' —— 令牌中间不该有空白,可能粘贴时混进了换行或空格'
      : ch === '\x1b' ? ' —— 混进了终端的控制符(多半是粘贴标记),令牌本身没错,重新粘贴一次'
      : '';
    return `MODELSCOPE_API_TOKEN 第 ${i + 1} 个字符不是可打印 ASCII(共 ${t.length} 个字符)${hint}`;
  }
  return null;
}

/**
 * 隐藏输入的按键处理(纯函数,v13.0):剥掉 bracketed paste 的 ESC[200~ / ESC[201~,
 * 回车结束、Ctrl-C / Ctrl-D 放弃、退格删一位。终端粘贴常一次送来整段,所以按「块」处理而不是按键。
 * raw 模式下 Ctrl-D 不是 EOF,而是一个 0x04 字节 —— 不单独处理就会被悄悄拼进令牌。
 *
 * v13.15:标记会被**拆在两块里**送来(Claude 桌面版的终端面板实测:ESC 单独一块、`[200~令牌` 下一块),
 * 只在单块里剥就剥不掉,令牌变成 45 个字符、首字符是 ESC,被 tokenProblem 拦下。所以回车时再对
 * 攒下的整段剥一遍。
 */
export function applyTokenKeystrokes(buf, chunk) {
  let b = buf;
  for (const ch of String(chunk).replace(/\x1b\[20[01]~/g, '')) {
    if (ch === '\r' || ch === '\n') return { buf: b.replace(/\x1b\[20[01]~/g, ''), done: true, abort: false };
    if (ch === '\u0003' || ch === '\u0004') return { buf: '', done: false, abort: true };
    if (ch === '\u007f' || ch === '\b') { b = b.slice(0, -1); continue; }
    b += ch;
  }
  return { buf: b, done: false, abort: false };
}

/**
 * 没有环境变量时在终端里隐藏输入令牌。非交互环境(没有 TTY)直接返回空串,交给 tokenProblem 报「缺令牌」——
 * 不会挂在那里等一个永远来不了的输入。
 */
function promptHiddenToken() {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    stdout.write('[ms-sync] 粘贴 ModelScope 访问令牌(ms- 开头)后回车,输入不回显:');
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    let buf = '';
    // 等输入时被 kill / 关终端:不先退出 raw 模式,用户的终端会一直不回显
    const onSignal = (sig) => { cleanup(); process.exit(sig === 'SIGHUP' ? 129 : 143); };
    const cleanup = () => {
      stdin.off('data', onData); process.off('SIGTERM', onSignal); process.off('SIGHUP', onSignal);
      // SIGHUP 时终端可能已经关了,setRawMode 会抛 —— 抛了就走不到 process.exit
      try { stdin.setRawMode(false); stdin.pause(); stdout.write('\n'); } catch { /* 终端已不在 */ }
    };
    process.once('SIGTERM', onSignal);
    process.once('SIGHUP', onSignal);
    function onData(chunk) {
      const r = applyTokenKeystrokes(buf, chunk);
      buf = r.buf;
      if (r.abort) { cleanup(); process.exit(130); }
      if (r.done) { cleanup(); resolve(buf); }
    }
    stdin.on('data', onData);
  });
}

function digest(text) {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n').trimEnd()).digest('hex');
}

function readVersion(text, file) {
  try {
    const value = JSON.parse(text);
    if (typeof value.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(value.version)) throw Error();
    if (file === 'package-lock.json' && value.packages?.['']?.version !== value.version) throw Error();
    return value.version;
  } catch {
    throw Error(`${file} 版本信息无效`);
  }
}

export function mirrorSnapshot(read, cardOnly) {
  const card = read(CARD_SRC);
  if (!card.trim() || cardLooksClobbered(card).clobbered) throw Error('本地模型卡无效');
  const expected = { 'README.md': { hash: digest(card) } };
  if (!cardOnly) {
    let version;
    for (const file of ['package.json', 'package-lock.json']) {
      const text = read(file);
      const found = readVersion(text, file);
      if (version && version !== found) throw Error('提交的依赖锁版本不一致');
      version = found;
      expected[file] = { version, hash: digest(text) };
    }
  }
  return expected;
}

/** 只读公开文件。错误中只返回确定的文件名、状态和已验证过的版本，不回显响应或请求地址。 */
export async function verifyMirror(expected, request = fetch) {
  const problems = [];
  for (const [file, info] of Object.entries(expected)) {
    let text;
    try {
      const response = await request(`${RESOLVE}/${file}`, {
        headers: { 'User-Agent': 'wind-comic-sync' }, credentials: 'omit',
        cache: 'no-store', signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        problems.push(`${file} HTTP ${response.status}`);
        continue;
      }
      text = await response.text();
    } catch {
      problems.push(`${file} 读取失败`);
      continue;
    }
    if (!text.trim()) {
      problems.push(`${file} 响应为空`);
      continue;
    }
    if (file === 'README.md') {
      const { clobbered } = cardLooksClobbered(text);
      if (clobbered) {
        problems.push('模型卡仍含相对路径图片');
        continue;
      }
    } else {
      let version;
      try { version = readVersion(text, file); } catch {
        problems.push(`${file} 版本信息无效`);
        continue;
      }
      if (version !== info.version) {
        problems.push(`${file} 远端 v${version}，本地 v${info.version}`);
        continue;
      }
    }
    if (digest(text) !== info.hash) problems.push(`${file} 内容不一致`);
  }
  if (problems.length) throw Error('镜像未通过核对。' + problems.join('。'));
}

async function main() {
  const argv = process.argv.slice(2);
  const cardOnly = argv.includes('--card-only');
  const preview = argv.includes('--preview-deletes');
  const dry = argv.includes('--dry-run');
  const verify = argv.includes('--verify-only');
  const allowed = new Set(['--preview-deletes', '--card-only', '--dry-run', '--verify-only']);
  if (argv.some((arg) => !allowed.has(arg)) || (preview && argv.length !== 1) || (verify && dry)) {
    console.error('[ms-sync] 参数不支持或冲突，已停止。可用 --dry-run、--verify-only、--card-only 或单独使用 --preview-deletes');
    process.exitCode = 2;
    return;
  }
  if (verify) {
    const rev = sh('git', ['rev-parse', 'HEAD']).trim();
    const expected = mirrorSnapshot((file) => sh('git', ['show', rev + ':' + file]), cardOnly);
    await verifyMirror(expected);
    console.log(cardOnly ? '[ms-sync] 模型卡一致，未上传' : '[ms-sync] 模型卡、清单和依赖锁一致，未上传');
    return;
  }
  if (!preview && !dry) {
    let token = process.env.MODELSCOPE_API_TOKEN;
    if (!token) token = await promptHiddenToken();
    const bad = tokenProblem(token);
    if (bad) {
      console.error(`[ms-sync] ${bad}`);
      process.exit(2);
    }
    // 首尾空白(粘贴常带换行)去掉;交给 modelscope CLI 只走环境变量
    process.env.MODELSCOPE_API_TOKEN = token.trim();
  }

  if (preview) {
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-preview-'));
    let local;
    try { local = new Set(exportTracked(dest)); } finally { fs.rmSync(dest, { recursive: true, force: true }); }
    const roots = ['', 'assets', 'docs', 'docs/screenshots', 'scripts', 'lib', 'services'];
    const remote = new Set();
    for (const root of roots) {
      const u = `https://modelscope.cn/api/v1/models/${REPO}/repo/files?Revision=master&Root=${encodeURIComponent(root)}`;
      try {
        const d = await (await fetch(u)).json();
        for (const f of d?.Data?.Files || []) {
          const p = f.Path || f.Name;
          if (p && !(f.Type === 'tree' || f.IsDir)) remote.add(p);
        }
      } catch { /* 列不到就不猜 */ }
    }
    const gone = [...remote].filter((r) => !local.has(r)).sort();
    console.log(`[ms-sync] 抽样 ${roots.length} 个目录:远端 ${remote.size} · 本地 ${local.size}`);
    console.log(`[ms-sync] --sync 会删除 ${gone.length} 个(**抽样结果,不是全量**):`);
    for (const g of gone.slice(0, 30)) console.log('   ✗', g);
    console.log('[ms-sync] ⚠️ 抽样不等于完整清单;不确定就别带 --sync。');
    return;
  }

  // 两次上传读取同一个提交快照。即使只刷新介绍页也不能读取工作目录里的草稿。
  let expected;
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-sync-'));
  try {
    const files = exportTracked(dest);
    console.log(`[ms-sync] 导出 ${files.length} 个 git 跟踪文件`);
    const version = JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8')).version;
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('提交版本号无效');
    for (const rel of ['README.md', CARD_SRC]) {
      if (!files.includes(rel)) throw Error('快照缺少介绍页');
      const text = fs.readFileSync(path.join(dest, rel), 'utf8');
      if (!text.trim() || privacyRisk(text)) throw Error('介绍页内容为空或含隐私信息，已停止');
      if (rel === CARD_SRC && cardLooksClobbered(text).clobbered) throw Error('模型卡含相对图片路径，请先重新生成并提交');
    }
    expected = mirrorSnapshot((file) => fs.readFileSync(path.join(dest, file), 'utf8'), cardOnly);
    if (dry) {
      console.log(`[ms-sync] v${version} 提交快照检查通过，未上传`);
      return;
    }
    if (!cardOnly) {
      console.log('[ms-sync] 上传已提交文件，保留远端独有文件…');
      sh('modelscope', ['upload', REPO, '.', '--repo-type', 'model'], { cwd: dest });
    }
    console.log('[ms-sync] 从同一快照刷新模型卡…');
    sh('modelscope', ['upload', REPO, CARD_SRC, 'README.md', '--repo-type', 'model'], { cwd: dest });
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
  }

  await verifyMirror(expected);
  console.log(cardOnly ? '[ms-sync] 已核对模型卡' : '[ms-sync] 已核对模型卡、清单和依赖锁');
}

if (isMain(import.meta.url)) {
  main().catch((e) => { console.error('[ms-sync]', redact(e?.message || e)); process.exit(1); });
}
