import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isIP } from 'node:net';

export type ArkSettings = { base: string; key: string };
const defaultBase = 'https://ark.cn-beijing.volces.com/api/v3';
const directory = () => join(process.cwd(), 'data', '.provider-settings');
const master = () => {
  const hex = process.env.WC_SETTINGS_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  return Buffer.from(hex, 'hex');
};
export const settingsEnabled = () => !!master() && process.env.MOCK_ENGINES !== '1';

// 只接受部署者预先指定的完整服务地址，不允许客户端以已有密钥试探新主机。
export function arkDestinations() {
  const out = new Set([defaultBase]);
  for (const item of (process.env.WC_ARK_ALLOWED_BASES || '').split(',')) {
    const raw = item.trim().replace(/\/+$/, '');
    if (!raw) continue;
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash ||
        !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(u.hostname) || isIP(u.hostname) ||
        !/^\/[a-z0-9_./-]+$/i.test(u.pathname) || u.href !== raw) continue;
      out.add(raw);
    } catch { /* 忽略配置错误的选项 */ }
  }
  return [...out];
}

function valid(x: unknown): x is ArkSettings {
  const v = x as ArkSettings;
  return !!v && arkDestinations().includes(v.base) && typeof v.key === 'string' &&
    /^[!-~]{8,2048}$/.test(v.key) && !v.key.startsWith('your_');
}

// 每次读取完整快照，进行中的任务固定使用原配对。损坏时禁用该引擎，不能悄悄换付费账号。
export function readArkSettings(): ArkSettings | undefined {
  if (process.env.MOCK_ENGINES === '1') return;
  try {
    const bytes = readFileSync(join(directory(), 'ark.enc'));
    // 已持久化过账号时，漏挂主密钥也不得切换到部署者的另一个计费账号。
    const secret = master();
    if (!secret) return { base: defaultBase, key: '' };
    const cipher = createDecipheriv('aes-256-gcm', secret, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    const settings = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
    if (valid(settings)) return settings;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
  }
  return { base: defaultBase, key: '' };
}

export function saveArkSettings(settings: ArkSettings | null) {
  if (!settingsEnabled()) throw Error('配置功能未启用');
  const dir = directory();
  const file = join(dir, 'ark.enc');
  if (!settings) return rmSync(file, { force: true });
  if (!valid(settings)) throw Error('配置无效');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', master()!, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(settings)), cipher.final()]);
  const tmp = join(dir, iv.toString('hex') + '.tmp');
  try {
    writeFileSync(tmp, Buffer.concat([iv, cipher.getAuthTag(), data]), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, file);
  } finally { rmSync(tmp, { force: true }); }
}
