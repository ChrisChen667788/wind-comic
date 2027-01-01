import { constants } from 'node:fs';
import { mkdtemp, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { serveFileAllowedRoots } from './serve-file-sign';
import { serveFileToLocalPath } from './first-frame';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { handoffLimits } from './handoff-format';

const run = promisify(execFile);
type Copy =
  | { state: 'ready'; ext: string; bytes: Buffer }
  | { state: 'external' | 'missing' | 'too-large' | 'unsupported' };

// Feed only recognized, local media to the decoders. Do not preserve original filenames, metadata or chapters.
export async function cleanHandoffMedia(input: Buffer, signal?: AbortSignal): Promise<Copy> {
  const tag = input.toString('ascii', 0, 4);
  const image =
    input.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
    input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    (tag === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP');
  if (image) {
    const source = sharp(input, { limitInputPixels: 24_000_000, animated: false });
    const info = await source.metadata();
    if ((info.pages ?? 1) > 1) return { state: 'unsupported' };
    const bytes = await source.rotate().webp({ lossless: true }).toBuffer();
    return { state: 'ready', ext: 'webp', bytes };
  }
  const movie = input.toString('ascii', 4, 8) === 'ftyp';
  const wav = tag === 'RIFF' && input.toString('ascii', 8, 12) === 'WAVE';
  const mp3 = input.toString('ascii', 0, 3) === 'ID3' || (input[0] === 255 && (input[1] & 0xe0) === 0xe0);
  if (!movie && !wav && !mp3) return { state: 'unsupported' };
  const ext = movie ? 'mp4' : wav ? 'wav' : 'mp3';
  const dir = await mkdtemp(path.join(tmpdir(), 'wc-handoff-'));
  try {
    const src = path.join(dir, 'input');
    const dst = path.join(dir, 'clean.' + ext);
    await writeFile(src, input, { mode: 0o600, flag: 'wx' });
    await run(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        movie ? 'mov' : ext,
        '-i',
        src,
        ...(movie ? ['-map', '0:V:0?'] : []),
        '-map',
        '0:a:0?',
        '-map_metadata',
        '-1',
        '-map_metadata:s',
        '-1',
        '-map_chapters',
        '-1',
        '-c',
        'copy',
        '-sn',
        '-dn',
        dst,
      ],
      { timeout: 15_000, signal, maxBuffer: 65536 },
    );
    const size = (await stat(dst)).size;
    if (size > handoffLimits.single) return { state: 'too-large' };
    if (!size) return { state: 'unsupported' };
    return { state: 'ready', ext, bytes: await readFile(dst) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Retain the source time base for local cut review. Raw bytes stay server-side.
export async function readLocalMedia(
  url: string,
  signal?: AbortSignal,
): Promise<{ state: 'ready'; bytes: Buffer } | Exclude<Copy, { state: 'ready' }>> {
  if (/^https?:\/\//i.test(url)) return { state: 'external' };
  if (!url.startsWith('/api/serve-file?')) return { state: 'missing' };
  const file = serveFileToLocalPath(url);
  if (!file) return { state: 'missing' };
  try {
    const roots = await Promise.all(serveFileAllowedRoots().map((r) => realpath(r).catch(() => null)));
    const source = await realpath(file);
    if (!roots.some((r) => r && source.startsWith(r + path.sep))) return { state: 'missing' };
    const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let input: Buffer;
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size === 0) return { state: 'missing' };
      if (before.size > handoffLimits.single) return { state: 'too-large' };
      input = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < before.size) {
        signal?.throwIfAborted();
        const { bytesRead } = await handle.read(input, offset, before.size - offset, offset);
        if (!bytesRead) return { state: 'missing' };
        offset += bytesRead;
      }
      const after = await handle.stat();
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) return { state: 'missing' };
    } finally {
      await handle.close();
    }
    signal?.throwIfAborted();
    return { state: 'ready', bytes: input };
  } catch {
    signal?.throwIfAborted();
    return { state: 'unsupported' };
  }
}

export async function copyHandoffMedia(url: string, signal?: AbortSignal): Promise<Copy> {
  const input = await readLocalMedia(url, signal);
  if (input.state !== 'ready') return input;
  try {
    const out = await cleanHandoffMedia(input.bytes, signal);
    if (out.state === 'ready' && out.bytes.length > handoffLimits.single) return { state: 'too-large' };
    return out;
  } catch {
    signal?.throwIfAborted();
    return { state: 'unsupported' };
  }
}
