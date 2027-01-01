export const trackKinds: Record<string, string> = {
  'shot-audio': '对白',
  audio: '音频',
  voice: '旁白',
  music: '配乐',
  sfx: '环境声',
  final_video: '成片',
};
export type Fault = { kind: 'quiet' | 'clip'; fromMs: number; untilMs: number; channel?: number };
export type AudioMeasure = {
  frames: number;
  rate: number;
  channels: number;
  durationMs: number;
  integrated: number | null;
  truePeak: number | null;
  samplePeak: number | null;
  silent: boolean;
  faults: Fault[];
  more: number;
};
export type AudioItem = {
  ref: string;
  revision: string;
  name: string;
  kind: string;
  shot: number | null;
  startMs: number | null;
  issue: string;
};

// Run detection at the native sampling rate on every channel. Downmixing before this
// check would hide a clipped left channel if its right counterpart had opposite phase.
export function measurePcm(raw: Uint8Array, rate: number, channels: number, summary: string): AudioMeasure {
  if (
    !Number.isSafeInteger(channels) ||
    channels < 1 ||
    channels > 8 ||
    !Number.isSafeInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    !raw.length ||
    raw.length % (channels * 4)
  )
    throw new Error('音频数据不完整。');
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength),
    frames = raw.byteLength / (4 * channels);
  const faults: Fault[] = [];
  let peak = 0,
    quiet = -1,
    more = 0;
  const runs = new Int32Array(channels).fill(-1),
    sign = new Int8Array(channels);
  function record(kind: Fault['kind'], from: number, end: number, channel?: number) {
    if (faults.length >= 100) {
      more++;
      return;
    }
    faults.push({
      kind,
      fromMs: Math.floor((from * 1000) / rate),
      untilMs: Math.ceil((end * 1000) / rate),
      ...(channel !== undefined ? { channel: channel + 1 } : {}),
    });
  }
  for (let frame = 0; frame <= frames; frame++) {
    let low = frame !== frames;
    for (let ch = 0; ch < channels; ch++) {
      const val = frame === frames ? 0 : v.getFloat32(4 * (frame * channels + ch), true);
      if (!Number.isFinite(val)) throw new Error('音频包含非法样本。');
      const level = Math.abs(val);
      peak = Math.max(peak, level);
      if (level > 0.001) low = false;
      const current = level >= 32767 / 32768 ? Math.sign(val) : 0;
      if (current !== sign[ch]) {
        if (runs[ch] >= 0 && frame - runs[ch] >= 3) record('clip', runs[ch], frame, ch);
        sign[ch] = current;
        runs[ch] = current ? frame : -1;
      }
    }
    if (low && quiet === -1) quiet = frame;
    if (!low && quiet >= 0) {
      if (frame - quiet >= rate * 0.4) record('quiet', quiet, frame);
      quiet = -1;
    }
  }
  const block = summary.slice(summary.lastIndexOf('Summary:'));
  const i = Number(block.match(/\bI:\s*([+-]?\d+(?:\.\d+)?)\s+LUFS/i)?.[1]);
  const tp = Number(block.match(/True peak:\s*Peak:\s*([+-]?\d+(?:\.\d+)?)\s+dB/i)?.[1]);
  const silent = peak === 0;
  return {
    frames,
    channels,
    rate,
    durationMs: Math.max(1, Math.round((frames * 1000) / rate)),
    silent,
    integrated: !silent && frames >= 0.4 * rate && Number.isFinite(i) && i > -70 ? i : null,
    truePeak: !silent && Number.isFinite(tp) ? tp : null,
    samplePeak: peak > 0 ? (Math.round(200 * Math.log10(peak)) / 10 || 0) : null,
    faults: faults.sort((a, b) => a.fromMs - b.fromMs),
    more,
  };
}
export function audioVerdict(m: AudioMeasure) {
  if (m.silent) return '整轨无声';
  if (m.faults.some((f) => f.kind === 'clip') || m.more || (m.truePeak != null && m.truePeak >= 0))
    return '复核峰值与波形';
  if (m.faults.length) return '复核静音区间';
  if (m.integrated === null || m.truePeak === null) return '读数不足';
  return '已测量';
}
