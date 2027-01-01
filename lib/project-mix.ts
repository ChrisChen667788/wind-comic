// Automation is expressed on the project clock. It never edits a source recording.
export type MixSettings = {
  dropDb: number;
  attackMs: number;
  holdMs: number;
  releaseMs: number;
  fadeMs: number;
};
export const mixDefaults: MixSettings = {
  dropDb: 10,
  attackMs: 100,
  holdMs: 200,
  releaseMs: 450,
  fadeMs: 400,
};
export const mixBounds: Record<keyof MixSettings, [string, number, number]> = {
  dropDb: ['对白时压低 (dB)', 0, 30],
  attackMs: ['提前压低 (ms)', 0, 1000],
  holdMs: ['句尾保持 (ms)', 0, 2000],
  releaseMs: ['恢复时长 (ms)', 0, 3000],
  fadeMs: ['开头淡入 (ms)', 0, 5000],
};
export const mixKeys = Object.keys(mixBounds) as (keyof MixSettings)[];
export function readMixSettings(value: unknown): MixSettings | null {
  const obj = value as MixSettings;
  if (
    !obj ||
    !mixKeys.every(
      (k) => Number.isSafeInteger(obj[k]) && obj[k] >= mixBounds[k][1] && obj[k] <= mixBounds[k][2],
    )
  )
    return null;
  return Object.fromEntries(mixKeys.map((k) => [k, obj[k]])) as MixSettings;
}
export type MixCue = { start: number; end: number };
export type MixBed = { ref: string; name: string; start: number; issue: string };
export type MixReport = {
  revision: string;
  edit: boolean;
  tracks: MixBed[];
  cues: MixCue[];
  problems: string[];
  saved: MixSettings | null;
  canUndo: boolean;
  selected: string;
  stale: boolean;
};
export function envelope(cues: MixCue[], s: MixSettings) {
  const sorted = cues
    .map((c) => {
      if (!Number.isSafeInteger(c.start) || !Number.isSafeInteger(c.end) || c.start < 0 || c.end <= c.start)
        throw Error('对白时段无效。');
      return { start: c.start, end: c.end + s.holdMs };
    })
    .sort((a, b) => a.start - b.start);
  const groups: MixCue[] = [];
  for (const c of sorted) {
    const prev = groups.at(-1);
    if (prev && c.start - s.attackMs <= prev.end + s.releaseMs) prev.end = Math.max(c.end, prev.end);
    else groups.push(c);
  }
  return groups;
}
// Linear amplitude ramps, including zero-length transitions. Envelopes merge before
// interpolation so two nearby lines cannot briefly expose the bed at full gain.
export function gainAt(time: number, bedStart: number, groups: MixCue[], s: MixSettings) {
  if (time < bedStart) return 0;
  const fade = s.fadeMs ? Math.min(1, (time - bedStart) / s.fadeMs) : 1;
  const low = 10 ** (-s.dropDb / 20);
  for (const g of groups) {
    if (time < g.start - s.attackMs) break;
    if (time < g.start) return fade * (low + ((1 - low) * (g.start - time)) / s.attackMs);
    if (time < g.end) return fade * low;
    if (time < g.end + s.releaseMs) return fade * (low + ((1 - low) * (time - g.end)) / s.releaseMs);
  }
  return fade;
}
export const mixRate = 48000;
export function applyBed(pcm: Int16Array, bedStart: number, cues: MixCue[], settings: MixSettings) {
  const groups = envelope(cues, settings),
    result = new Int16Array(pcm.length);
  if (pcm.length % 2) throw Error('配乐声道不完整。');
  let index = 0;
  const active: MixCue[] = [];
  for (let frame = 0; frame < pcm.length / 2; frame++) {
    const time = bedStart + frame / 48;
    while (index < groups.length && time >= groups[index].end + settings.releaseMs) index++;
    if (index < groups.length) active[0] = groups[index];
    else if (active.length) active.length = 0;
    const gain = gainAt(time, bedStart, active, settings);
    result[frame * 2] = Math.round(pcm[frame * 2] * gain);
    result[frame * 2 + 1] = Math.round(pcm[frame * 2 + 1] * gain);
  }
  return result;
}
