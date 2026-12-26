/** One local operator maps one authenticated Wind account to the desktop broker. */
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import Database from 'better-sqlite3';
import { isMain } from './lib/is-main.mjs';

async function main() {
  const root = realpathSync(process.cwd());
  const dir = join(homedir(), '.config', 'wind-comic');
  const target = join(dir, createHash('sha256').update(root).digest('hex') + '.tripo-owner');
  if (process.argv[2] === '--unbind') {
    rmSync(target, { force: true });
    console.log('已停用本机路由，未取消已提交的任务。');
    return;
  }
  if (process.argv.length !== 2 || !stdin.isTTY || !stdout.isTTY) throw Error('请在项目根目录交互运行 node scripts/bind-tripo-desktop.mjs');
  if (!['', 'sqlite'].includes((process.env.DB_DRIVER || '').toLowerCase())) throw Error('仅支持本机 SQLite。');
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const email = (await rl.question('输入你本人在本地 Wind Comic 的登录邮箱（不列出其他账号）\n')).trim();
    if (!email) return;
    if (email.toLowerCase() === 'demo@qfmanju.ai') throw Error('演示账号不能绑定个人积分。');
    const db = new Database(join(root, 'data', 'qfmj.db'), { readonly: true, fileMustExist: true });
    let rows;
    try { rows = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 2').all(email); }
    finally { db.close(); }
    if (rows.length !== 1) throw Error('未匹配到唯一用户，未绑定。');
    const yes = await rl.question('该账号可从此安装调用本机 Tripo 开发者和网页积分。请勿选择演示、共用或测试账号。输入 BIND 确认\n');
    if (yes !== 'BIND') return;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(target, rows[0].id + '\n', { mode: 0o600, flag: 'wx' });
    console.log('已绑定。刷新素材库即可，无需重启。');
  } finally { rl.close(); }
}

if (isMain(import.meta.url)) main().catch(e => {
  console.error(e.code === 'EEXIST' ? '已有绑定。请先核对挂起任务，确需更换再用 --unbind。' : e.code ? '本机绑定失败，请检查本地数据库和配置目录权限。' : e.message);
  process.exitCode = 1;
});
