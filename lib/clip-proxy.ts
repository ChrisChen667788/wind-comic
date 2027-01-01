import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { contentStamp, probeTrimVideo, TrimFailure } from './clip-trim-media';

// Private cache only. No proxy is ever an asset or an alternate source for final rendering.
export class ProxyCache {
  private readonly items = new Map<string, Buffer>();
  private total = 0;
  constructor(private readonly limit = 32 * 1024 * 1024) {}
  get(key: string) {
    const data = this.items.get(key);
    if (data) {
      this.items.delete(key);
      this.items.set(key, data);
    }
    return data;
  }
  keep(key: string, data: Buffer) {
    const prev = this.items.get(key);
    if (prev) {
      this.items.delete(key);
      this.total -= prev.length;
    }
    if (!data.length || data.length > this.limit) return;
    for (const [id, item] of this.items) {
      if (this.items.size < 128 && this.total + data.length <= this.limit) break;
      this.items.delete(id);
      this.total -= item.length;
    }
    this.items.set(key, data);
    this.total += data.length;
  }
}
const cache = new ProxyCache();
export async function makeLocalProxy(
  project: string,
  bytes: Buffer,
  expected: unknown,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw new TrimFailure('仅支持本机 MP4。');
  const digest = contentStamp(bytes);
  if (typeof expected !== 'string' || !expected || digest !== expected)
    throw new TrimFailure('原片内容已变，请重新读取。', 409);
  const key = JSON.stringify(['proxy-512-v1', project, digest]);
  const existing = cache.get(key);
  if (existing) return { data: existing, cached: true };
  const dir = await mkdtemp(join(tmpdir(), 'wc-proxy-'));
  try {
    const input = join(dir, 'source.mp4'),
      output = join(dir, 'review.mp4');
    await writeFile(input, bytes, { signal, mode: 0o600 });
    const before = await probeTrimVideo(input, signal);
    await promisify(execFile)(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-threads',
        '1',
        '-filter_threads',
        '1',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-i',
        input,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-vf',
        "scale=w='min(iw,512)':h='min(ih,512)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
        '-r',
        before.rate,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-threads',
        '2',
        '-crf',
        '29',
        '-maxrate',
        '540k',
        '-bufsize',
        '1080k',
        '-preset',
        'veryfast',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-ac',
        '2',
        '-fs',
        String(13 * 1024 * 1024),
        '-movflags',
        '+faststart',
        output,
      ],
      { signal, timeout: 60000, maxBuffer: 512 * 1024, killSignal: 'SIGKILL' },
    );
    if ((await stat(output)).size > 12 * 1024 * 1024) throw new TrimFailure('代理片过大，请改用较短的片段。');
    const verified = await probeTrimVideo(output, signal);
    if (verified.frames !== before.frames || verified.rate !== before.rate || verified.sound !== before.sound)
      throw new TrimFailure('代理片与原片时间不符，已停止预览。');
    const data = await readFile(output, { signal });
    cache.keep(key, data);
    return { data, cached: false };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
