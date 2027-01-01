// Each mark is anchored to the unedited take. Editing one gap never shifts the source of another.
export type DeliveryMark = { atMs: number; lengthMs: number; kind: 'pause' | 'emphasis' | 'hesitate' };
export const RATE = 24_000;
const frames = (ms: number) => ms * (RATE / 1000);
export const maxFrames = RATE * 60;
export const markNames = { pause: '停顿', emphasis: '重音', hesitate: '犹豫' } as const;

export function parseDelivery(value: unknown, samples: number): DeliveryMark[] {
  if (!Number.isSafeInteger(samples) || samples < frames(20) || samples > maxFrames)
    throw new Error('仅支持 20 毫秒到 60 秒的单句录音。');
  if (!Array.isArray(value) || value.length > 24) throw new Error('每句最多 24 个标记。');
  const ordered: DeliveryMark[] = value
    .map((m) => {
      const { atMs, lengthMs, kind } = m || {};
      if (
        !['pause', 'emphasis', 'hesitate'].includes(kind) ||
        !Number.isSafeInteger(atMs) ||
        atMs < 0 ||
        frames(atMs) >= samples ||
        !Number.isSafeInteger(lengthMs) ||
        lengthMs < 40 ||
        lengthMs > 2000
      )
        throw new Error('位置须在原声内，时长须为 40 至 2000 毫秒。');
      if (kind === 'emphasis' && frames(atMs + lengthMs) > samples) throw new Error('重音范围超出原声。');
      return { atMs, lengthMs, kind };
    })
    .sort((a, b) => a.atMs - b.atMs);
  let extra = 0,
    until = 0;
  for (const m of ordered) {
    if (m.atMs < until) throw new Error('已有标记占用这个位置，请移动或删去原标记。');
    until = m.atMs + (m.kind === 'emphasis' ? m.lengthMs : 1);
    if (m.kind !== 'emphasis') extra += m.lengthMs;
  }
  if (extra > 10_000) throw new Error('单句累计留白不能超过 10 秒。');
  return ordered;
}

// A single canonical mono PCM format for browser previews, saved takes and clip-relative captions.
export function renderDelivery(input: Int16Array, value: unknown) {
  const marks = parseDelivery(value, input.length);
  const extra = marks.reduce((n, m) => n + (m.kind === 'emphasis' ? 0 : frames(m.lengthMs)), 0);
  const result = new Int16Array(input.length + extra);
  let src = 0,
    dst = 0;
  function copy(end: number) {
    result.set(input.subarray(src, end), dst);
    dst += end - src;
    src = end;
  }
  for (const m of marks) {
    copy(frames(m.atMs));
    const count = frames(m.lengthMs);
    if (m.kind === 'emphasis') {
      // +3.5 dB near quiet samples, tapered at the edges and softened near full scale.
      for (let i = 0; i < count; i++) {
        const x = input[src++];
        const edge = Math.min(1, i / frames(10), (count - 1 - i) / frames(10));
        const gain = 1 + 0.5 * edge;
        result[dst++] = Math.round((x * gain) / (1 + ((gain - 1) * Math.abs(x)) / 32767));
      }
    } else {
      const before = Math.min(frames(5), dst);
      for (let i = 0; i < before; i++) result[dst - 1 - i] = Math.round((result[dst - 1 - i] * i) / before);
      dst += count;
    }
  }
  copy(input.length);
  let offset = 0;
  for (const m of marks) {
    if (m.kind === 'emphasis') continue;
    offset += frames(m.lengthMs);
    const start = frames(m.atMs) + offset;
    // Hesitation is a quiet, gradual re-entry, never a filler word or a provider token.
    const rise = frames(m.kind === 'hesitate' ? 120 : 5);
    for (let i = 0; i < rise && start + i < result.length; i++)
      result[start + i] = Math.round((result[start + i] * i) / rise);
  }
  const durationMs = Math.round((result.length * 1000) / RATE);
  return { pcm: result, marks, durationMs };
}

export function lineCaption(text: string, durationMs: number): string {
  const pad = (n: number, size = 2) => String(n).padStart(size, '0');
  const end =
    '00:' +
    pad(Math.floor(durationMs / 60000)) +
    ':' +
    pad(Math.floor(durationMs / 1000) % 60) +
    ',' +
    pad(durationMs % 1000, 3);
  return '1\n00:00:00,000 --> ' + end + '\n' + text.replace(/[\r\n]+/g, ' ').trim() + '\n';
}

export function monoWav(pcm: Int16Array) {
  const bytes = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(bytes.buffer);
  function tag(pos: number, word: string) {
    for (let i = 0; i < word.length; i++) bytes[pos + i] = word.charCodeAt(i);
  }
  tag(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
  return bytes;
}

export function readMono(bytes: Uint8Array) {
  if (bytes.length % 2 || bytes.length > maxFrames * 2) throw new Error('录音格式或长度不支持。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Int16Array(bytes.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true);
  return samples;
}
