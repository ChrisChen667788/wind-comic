import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { readLocalMedia } from './handoff-media';
import { mixRate, applyBed, type MixSettings } from './project-mix';
import { MixError, requireMixInput, type MixSession } from './repos/project-mix';

const stride = (mixRate / 1000) * 2;
export function stereoWave(pcm: Int16Array) {
  const data = new Uint8Array(44 + pcm.byteLength),
    v = new DataView(data.buffer);
  const tag = (n: number, word: string) => data.set(new TextEncoder().encode(word), n);
  tag(0, 'RIFF');
  v.setUint32(4, pcm.byteLength + 36, true);
  tag(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, mixRate, true);
  v.setUint32(28, 4 * mixRate, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, pcm.byteLength, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + 2 * i, pcm[i], true);
  return data;
}
export async function decodeMixSource(src: string, maxSeconds: number, signal?: AbortSignal) {
  const input = await readLocalMedia(src, signal);
  if (input.state !== 'ready') throw new MixError('本机音轨缺失或超出读取上限。');
  return decodeMixBytes(input.bytes, maxSeconds, signal);
}
export async function decodeMixBytes(b: Buffer, maxSeconds: number, signal?: AbortSignal) {
  const fmt =
    b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'
      ? 'wav'
      : b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 224) === 224)
        ? 'mp3'
        : '';
  if (!fmt) throw new MixError('混音支持本地 WAV 和 MP3 文件。');
  try {
    const cmd = promisify(execFile)(
      resolveFFmpegPath(),
      [
        '-v',
        'error',
        '-nostdin',
        '-xerror',
        '-protocol_whitelist',
        'pipe',
        '-f',
        fmt,
        '-i',
        'pipe:0',
        '-map',
        '0:a:0',
        '-t',
        String(maxSeconds + 1),
        '-vn',
        '-sn',
        '-dn',
        '-ac',
        '2',
        '-ar',
        String(mixRate),
        '-f',
        's16le',
        'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: (maxSeconds + 2) * mixRate * 4, timeout: 30000, signal },
    );
    cmd.child.stdin?.on('error', () => {}).end(b);
    const { stdout } = await cmd;
    if (stdout.length % 4 || !stdout.length) throw Error('empty');
    if (stdout.length > maxSeconds * mixRate * 4)
      throw new MixError('音轨超过 ' + maxSeconds + ' 秒，请先截取所需片段。');
    const pcm = new Int16Array(stdout.length / 2);
    for (let i = 0; i < pcm.length; i++) pcm[i] = stdout.readInt16LE(i * 2);
    return pcm;
  } catch (e) {
    if (e instanceof MixError) throw e;
    throw new MixError('音轨解码失败，请检查音频和 FFmpeg。');
  }
}

export async function renderMix(
  ctx: MixSession,
  ref: string,
  settings: MixSettings,
  mode: 'compare' | 'listen' | 'bed',
  signal: AbortSignal,
) {
  const track = requireMixInput(ctx, ref);
  const samples = await decodeMixSource(ctx.sources.get(ref)!, 180, signal);
  const span = track.start + samples.length / stride;
  if (!ctx.report.cues.some((c) => c.start < span && c.end > track.start))
    throw new MixError('音轨与对白时段没有重合。');
  const adjusted = mode === 'compare' ? samples : applyBed(samples, track.start, ctx.report.cues, settings);
  if (mode === 'bed') return stereoWave(adjusted);
  const length = Math.max(
    track.start * stride + samples.length,
    ...ctx.speech.map((s) => (s.end + 60) * stride),
  );
  if (length > 180060 * stride) throw new MixError('预览时段超过 3 分钟。');
  let used = track.start * stride + samples.length;
  const sum = new Int32Array(length);
  sum.set(adjusted, track.start * stride);
  for (const line of ctx.speech) {
    const voice = await decodeMixSource(ctx.sources.get(line.ref)!, 60, signal);
    if (Math.abs(voice.length / stride - (line.end - line.start)) > 60)
      throw new MixError('镜 ' + line.shot + ' 实际录音时长发生变化，请重新确认。');
    const start = line.start * stride;
    used = Math.max(used, start + voice.length);
    for (let i = 0; i < voice.length; i++) sum[start + i] += voice[i];
  }
  let peak = 1;
  for (const n of sum) peak = Math.max(peak, Math.abs(n));
  const gain = Math.min(1, 32000 / peak);
  return stereoWave(Int16Array.from(sum.subarray(0, used), (n) => Math.round(n * gain)));
}
