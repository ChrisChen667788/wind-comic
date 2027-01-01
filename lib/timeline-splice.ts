import { names, type Lane, type Sheet } from './edit-timebase';
export type Part = {
  track: Lane;
  number: number;
  start: number;
  end: number;
  offset: number;
  muted: boolean;
};
export type Cut = { length: number; parts: Part[] };
export type TrimPlan = { mode: 'insert' | 'overwrite'; shot: number; at: number; locked: Lane[] };
export const tracks = Object.keys(names) as Lane[];
const order = (a: Part, b: Part) => tracks.indexOf(a.track) - tracks.indexOf(b.track) || a.start - b.start;
export function originalCut(sheet: Sheet): Cut {
  if (sheet.parts.some((p) => p.endExclusive === p.start))
    throw Error('存在转换后消失的片段，请先核对时基。');
  return {
    length: sheet.frames,
    parts: sheet.parts
      .map((p) => ({
        track: p.lane,
        number: p.number,
        start: p.start,
        end: p.endExclusive,
        offset: 0,
        muted: p.muted,
      }))
      .sort(order),
  };
}
// Split in record space. A right-hand remainder must retain its own source offset.
function portion(p: Part, start: number, end: number, shift = 0): Part {
  return { ...p, offset: p.offset + start - p.start, start: start + shift, end: end + shift };
}
export function planSplice(original: Cut, current: Cut, action: TrimPlan) {
  const { mode, shot, at, locked } = action;
  const source = original.parts.find((p) => p.track === 'picture' && p.number === shot);
  if (
    !source ||
    !Number.isSafeInteger(at) ||
    at < 0 ||
    at > current.length ||
    !['insert', 'overwrite'].includes(mode)
  )
    throw Error('请选择原镜头和有效的放置帧。');
  if (locked.includes('picture')) throw Error('画面轨道已锁定，请先解锁再试排。');
  const duration = source.end - source.start;
  const stop = at + duration;
  const insert = mode === 'insert';
  if (!insert && stop > current.length) throw Error('覆盖范围超出片尾，请提前放置或改用插入。');
  const parts: Part[] = [];
  const stats = tracks.map((track) => {
    const fixed = locked.includes(track);
    const record = { track, fixed, shifted: 0, split: 0, removed: 0, added: 0 };
    for (const p of current.parts) {
      if (p.track !== track) continue;
      if (fixed || p.end <= at) {
        parts.push(p);
        continue;
      }
      if (insert) {
        if (p.start < at) {
          record.split++;
          parts.push(portion(p, p.start, at), portion(p, at, p.end, duration));
        } else parts.push(portion(p, p.start, p.end, duration));
        record.shifted++;
      } else if (p.start >= stop) parts.push(p);
      else {
        if (p.start >= at && p.end <= stop) record.removed++;
        else record.split++;
        if (p.start < at) parts.push(portion(p, p.start, at));
        if (p.end > stop) parts.push(portion(p, stop, p.end));
      }
    }
    // Copy just the source interval, including overlapping sounds, not the entire source track.
    if (!fixed)
      for (const p of original.parts) {
        if (p.track !== track) continue;
        const left = Math.max(source.start, p.start),
          right = Math.min(source.end, p.end);
        if (right > left) {
          parts.push(portion(p, left, right, at - source.start));
          record.added++;
        }
      }
    return record;
  });
  parts.sort(order);
  const length = insert ? current.length + duration : current.length;
  if (!Number.isSafeInteger(length) || parts.some((p) => !Number.isSafeInteger(p.end)))
    throw Error('试排范围太长。');
  return { cut: { length, parts }, stats, stop };
}
export function editList(sheet: Sheet, cut: Cut) {
  return {
    format: 'wind-comic/splice/1',
    rate: sheet.rate,
    frames: cut.length,
    end: 'exclusive',
    parts: cut.parts.map(({ track, number, start, end, offset, muted }) => ({
      track,
      number,
      start,
      end,
      sourceIn: offset,
      sourceOut: offset + end - start,
      muted,
    })),
  };
}
