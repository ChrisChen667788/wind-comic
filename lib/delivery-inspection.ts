import { rates, type EditRate } from './edit-timebase';
import { frameTime } from './clip-speed';

export const deliveryId = 'wind-comic/qc-v1';
export type InspectionPlan = {
  format: typeof deliveryId;
  file: string;
  rate: EditRate;
  width: number;
  height: number;
  frames: number;
  channels: number;
  cuts: number[];
  blackAllowed: { start: number; end: number }[];
  captions: { file: string; count: number }[];
  required: string[];
};
export const sampleDelivery: InspectionPlan = {
  format: deliveryId,
  file: 'film.mp4',
  rate: '24/1',
  width: 1280,
  height: 720,
  frames: 96,
  channels: 2,
  cuts: [24, 48, 72],
  blackAllowed: [],
  captions: [{ file: 'captions.srt', count: 1 }],
  required: [],
};
export type Finding = { code: string; message: string; frame?: number; item?: number };
function check(b: unknown): asserts b {
  if (!b) throw Error('交付清单参数无效');
}
function good(n: number, min: number, max: number) {
  return Number.isSafeInteger(n) && n >= min && n <= max;
}
function name(file: unknown) {
  return (
    typeof file === 'string' &&
    file.length <= 160 &&
    !file.startsWith('.') &&
    !file.endsWith('.') &&
    file === file.trim() &&
    !/[/\\:\x00-\x1f?*#]/.test(file) &&
    file.length > 0
  );
}
export function parseInspectionPlan(input: unknown): InspectionPlan {
  const p = input as InspectionPlan;
  check(
    p?.format === deliveryId &&
      Object.keys(p).length === Object.keys(sampleDelivery).length &&
      Object.keys(sampleDelivery).every((key) => Object.hasOwn(p, key)),
  );
  check(name(p.file) && /\.mp4$/i.test(p.file) && typeof p.rate === 'string' && Object.hasOwn(rates, p.rate));
  check(
    good(p.width, 2, 8192) &&
      good(p.height, 2, 8192) &&
      p.width * p.height <= 3840 * 2160 &&
      p.width % 2 === 0 &&
      p.height % 2 === 0,
  );
  check(good(p.frames, 1, 3600) && frameTime(p.frames, p.rate) <= 120.05 && good(p.channels, 0, 8));
  check(
    Array.isArray(p.cuts) &&
      p.cuts.length < p.frames &&
      p.cuts.every((n, i) => good(n, 1, p.frames - 1) && (!i || n > p.cuts[i - 1])),
  );
  check(
    Array.isArray(p.blackAllowed) &&
      p.blackAllowed.length <= p.frames &&
      p.blackAllowed.every(
        (r, i) =>
          r &&
          Object.keys(r).length === 2 &&
          good(r.start, 0, p.frames - 1) &&
          good(r.end, r.start + 1, p.frames) &&
          (!i || r.start >= p.blackAllowed[i - 1].end),
      ),
  );
  check(
    Array.isArray(p.captions) &&
      p.captions.length <= 12 &&
      p.captions.every(
        (c) =>
          c &&
          Object.keys(c).length === 2 &&
          name(c.file) &&
          /\.(srt|vtt)$/i.test(c.file) &&
          good(c.count, 1, 5000),
      ),
  );
  check(Array.isArray(p.required) && p.required.length <= 100 && p.required.every(name));
  const names = [p.file, ...p.captions.map((c) => c.file), ...p.required];
  check(new Set(names.map((n) => n.normalize().toLowerCase())).size === names.length);
  return p;
}
export const frameStride = 32 * 18 * 3;
/** Read 32 x 18 RGB thumbnails from every decoded frame in display order. */
export function inspectPixels(raw: Uint8Array, p: InspectionPlan): Finding[] {
  const issues: Finding[] = [];
  const n = Math.floor(raw.length / frameStride);
  if (n !== p.frames || raw.length % frameStride)
    issues.push({ code: 'length', frame: Math.min(n, p.frames), message: '实际解码帧数与预期不同' });
  let black = false,
    missing = false;
  const cuts = new Set(p.cuts);
  for (let i = 0; i < n; i++) {
    const offset = i * frameStride;
    let dark = 0,
      diff = 0;
    for (let k = offset; k < offset + frameStride; k += 3) {
      if (Math.max(raw[k], raw[k + 1], raw[k + 2]) <= 12) dark++;
      if (cuts.has(i)) for (let j = 0; j < 3; j++) diff += Math.abs(raw[k + j] - raw[k + j - frameStride]);
    }
    if (!black && dark >= 0.98 * 32 * 18 && !p.blackAllowed.some((r) => r.start <= i && i < r.end)) {
      black = true;
      issues.push({ code: 'black', message: '画面近黑，请检查是否为预期留黑', frame: i });
    }
    if (!missing && cuts.has(i) && diff / frameStride < 3) {
      missing = true;
      issues.push({ code: 'cut', message: '指定硬切前后画面几乎相同', frame: i });
    }
  }
  return issues.sort((a, b) => (a.frame ?? 0) - (b.frame ?? 0));
}
