import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFFmpegPath, resolveFFprobePath } from './ffmpeg-bin';
import { measurePcm } from './audio-measure';

export class ProbeFailure extends Error {}
export async function probeSound(bytes: Buffer, signal?: AbortSignal, at?: number) {
  const fmt =
    bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE'
      ? 'wav'
      : bytes.toString('ascii', 4, 8) === 'ftyp'
        ? 'mov'
        : bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224)
          ? 'mp3'
          : '';
  if (!bytes.length) throw new ProbeFailure('空文件');
  if (!fmt) throw new ProbeFailure('无法解码或格式不支持');
  if (
    fmt === 'wav' &&
    bytes.length === 44 &&
    bytes.toString('ascii', 36, 40) === 'data' &&
    !bytes.readUInt32LE(40)
  )
    throw new ProbeFailure('空音轨');
  const dir = await mkdtemp(join(tmpdir(), 'wc-audio-check-'));
  try {
    const path = join(dir, 'source.' + fmt);
    await writeFile(path, bytes, { mode: 0o600, signal });
    const source = ['-protocol_whitelist', 'file', '-f', fmt, '-i', path];
    const info = await promisify(execFile)(
      resolveFFprobePath(),
      [
        '-v',
        'error',
        ...source,
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=sample_rate,channels,duration',
        '-of',
        'json',
      ],
      { timeout: 12000, maxBuffer: 65536, signal },
    );
    const audio = JSON.parse(info.stdout).streams?.[0];
    if (!audio) throw new ProbeFailure('没有音频流');
    const rate = Number(audio.sample_rate),
      channels = Number(audio.channels);
    if (
      !Number.isSafeInteger(rate) ||
      rate < 8000 ||
      rate > 192000 ||
      !Number.isSafeInteger(channels) ||
      channels < 1 ||
      channels > 8
    )
      throw new ProbeFailure('采样率或声道数不支持');
    const maxBytes = 96 * 1024 * 1024;
    if (Number(audio.duration) * rate * channels * 4 > maxBytes)
      throw new ProbeFailure('音轨较长，请按片段检查');
    const result = await promisify(execFile)(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-hide_banner',
        '-nostats',
        '-xerror',
        '-v',
        'info',
        ...source,
        '-map',
        '0:a:0',
        '-vn',
        '-sn',
        '-dn',
        '-af',
        'ebur128=peak=true:framelog=verbose',
        '-f',
        'f32le',
        'pipe:1',
      ],
      { timeout: 45000, maxBuffer: maxBytes, signal, encoding: 'buffer' },
    );
    if (!result.stdout.length) throw new ProbeFailure('空音轨');
    const report = measurePcm(result.stdout, rate, channels, result.stderr.toString('utf8'));
    if (at === undefined) return report;
    if (!report.faults.some((f) => f.fromMs === at)) throw new ProbeFailure('异常位置已变化，请重新测量。');
    const start = Math.floor((Math.max(0, at - 500) * rate) / 1000);
    const end = Math.min(report.frames, start + rate * 3);
    const slice = result.stdout.subarray(start * channels * 4, end * channels * 4);
    const wav = new Uint8Array(44 + slice.length / 2);
    const header = new DataView(wav.buffer);
    const tag = (offset: number, name: string) => wav.set(new TextEncoder().encode(name), offset);
    tag(0, 'RIFF');
    header.setUint32(4, wav.length - 8, true);
    tag(8, 'WAVEfmt ');
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, channels, true);
    header.setUint32(24, rate, true);
    header.setUint32(28, rate * channels * 2, true);
    header.setUint16(32, channels * 2, true);
    header.setUint16(34, 16, true);
    tag(36, 'data');
    header.setUint32(40, wav.length - 44, true);
    for (let i = 0; i < slice.length; i += 4) {
      const x = Math.round(32768 * slice.readFloatLE(i));
      header.setInt16(44 + i / 2, Math.max(-32768, Math.min(32767, x)), true);
    }
    return wav;
  } catch (e) {
    if (e instanceof ProbeFailure) throw e;
    if ((e as { code?: string }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
      throw new ProbeFailure('音轨较长，请按片段检查');
    throw new ProbeFailure('无法解码，请检查文件与 FFmpeg。');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
