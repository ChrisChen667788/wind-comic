/** Read-only interchange. Do not use a rounded display FPS as a timebase.
 * Keep absolute integer ticks across conversions. The grid
 * represents each supported frame and 44.1/48 kHz samples exactly. */
export const rates = {
  '24000/1001': '23.976',
  '24/1': '24',
  '25/1': '25',
  '30000/1001': '29.97',
  '30/1': '30',
} as const;
export type EditRate = keyof typeof rates;
export const names = { picture: '画面', subtitle: '字幕', narration: '解说', bgm: '音乐' };
export type Lane = keyof typeof names;
type Segment = { startSec: number; durationSec: number; muted: boolean };
export type LegacyCut = {
  shots: ReadonlyArray<{ shotNumber: number; duration: number }>;
  tracks: { subtitle: readonly Segment[]; narration?: readonly Segment[]; bgm: readonly Segment[] };
};
export type Boundary = { lane: Lane; number: number; inTick: number; outTick: number; muted: boolean };
export type Interval = Boundary & { start: number; endExclusive: number; last: number | null };
export type Sheet = {
  format: 'wind-comic/timebase/1';
  ticksPerSecond: number;
  round: 'nearest-ties-up';
  end: 'exclusive';
  rate: EditRate;
  frames: number;
  parts: Interval[];
};
export const ticksPerSecond = 352800000;
const max = 864000 * ticksPerSecond;
function tick(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 864000)
    throw Error('时间必须在 0 至 10 天之间。');
  return Math.round(seconds * ticksPerSecond);
}
export function legacyBounds(input: LegacyCut): Boundary[] {
  const parts: Boundary[] = [];
  let cursor = 0,
    carry = 0;
  for (const s of input.shots) {
    // Accumulate seconds with compensation. Quantize each absolute boundary once.
    const delta = s.duration - carry;
    const next = cursor + delta;
    carry = next - cursor - delta;
    parts.push({
      lane: 'picture',
      number: s.shotNumber,
      muted: false,
      inTick: tick(cursor),
      outTick: tick(next),
    });
    cursor = next;
  }
  for (const lane of ['subtitle', 'narration', 'bgm'] as const) {
    const cues = input.tracks[lane] ?? [];
    cues.forEach((cue, i) => {
      const start = cue.startSec;
      parts.push({
        lane,
        number: i + 1,
        muted: cue.muted,
        inTick: tick(start),
        outTick: tick(start + cue.durationSec),
      });
    });
  }
  return parts;
}
export function convertTimebase(parts: readonly Boundary[], rate: EditRate): Sheet {
  if (!Object.hasOwn(rates, rate)) throw Error('请选择有效的帧率分数。');
  const [n, d] = rate.split('/').map(Number);
  const span = (ticksPerSecond / n) * d;
  const frame = (t: number) => Math.floor((t + span / 2) / span);
  let cursor = 0;
  const seen = new Set<string>();
  const result = parts.map(({ lane, number, muted, inTick, outTick }) => {
    if (
      !Object.hasOwn(names, lane) ||
      !Number.isSafeInteger(number) ||
      number < 1 ||
      typeof muted !== 'boolean' ||
      seen.has(lane + number)
    )
      throw Error('请检查重复镜号、轨道及静音状态。');
    seen.add(lane + number);
    const a = inTick,
      b = outTick;
    if (![a, b].every((t) => Number.isSafeInteger(t) && t >= 0 && t <= max))
      throw Error('请检查原始时间边界。');
    if (b <= a) throw Error(names[lane] + ' ' + number + ' 的时长必须大于零。');
    if (lane === 'picture') {
      if (cursor !== a) throw Error('画面切点必须首尾相接。');
      cursor = b;
    }
    const start = frame(a),
      endExclusive = frame(b);
    return {
      lane,
      number,
      muted,
      inTick,
      outTick,
      start,
      endExclusive,
      last: endExclusive > start ? endExclusive - 1 : null,
    };
  });
  if (cursor === 0) throw Error('没有可转换的画面。');
  return {
    format: 'wind-comic/timebase/1',
    ticksPerSecond,
    rate,
    round: 'nearest-ties-up',
    end: 'exclusive',
    frames: frame(cursor),
    parts: result,
  };
}
export function warnings(sheet: Sheet) {
  return sheet.parts.flatMap((p) => {
    const issue =
      p.last === null ? '不足一帧，转换后消失' : p.endExclusive > sheet.frames ? '超出画面尾部' : null;
    return issue ? [{ lane: p.lane, number: p.number, muted: p.muted, issue }] : [];
  });
}
export function checkReturn(sheet: Sheet, via: EditRate) {
  const alternate = convertTimebase(sheet.parts, via);
  const restored = convertTimebase(JSON.parse(JSON.stringify(alternate.parts)), sheet.rate);
  if (
    restored.frames !== sheet.frames ||
    sheet.parts.some(
      (p, i) => p.start !== restored.parts[i].start || p.endExclusive !== restored.parts[i].endExclusive,
    )
  )
    throw Error('往返校验未通过，已阻止导出。');
  return alternate.frames;
}
