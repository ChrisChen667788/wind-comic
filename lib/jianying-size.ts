import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveFFprobePath } from './ffmpeg-bin';

const probe = promisify(execFile);
export function sourceSize(value: unknown) {
  const { width, height } = (value ?? {}) as Record<string, unknown>;
  const valid = (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 32768;
  return valid(width) && valid(height) ? { width, height } : null;
}

// 仅供服务端素材库解析出的文件使用，绝不探测请求体或 path 参数中的任意路径。
export async function probeStoredSize(file: string) {
  try {
    const { stdout } = await probe(resolveFFprobePath(), [
      '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,avi',
      '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file,
    ], { timeout: 3000, maxBuffer: 16384 });
    return sourceSize(JSON.parse(stdout).streams?.[0]);
  } catch { return null; }
}
