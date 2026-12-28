/** A day belongs to the story, not to the episode's release order. */
export interface StoryTime {
  project: string;
  shot: string; // empty for the episode default
  day: number;
}
export interface Look {
  character: string;
  asset: string;
  day: number;
  note: string;
}
export type Calendar = { times: StoryTime[]; looks: Look[] };
export type LookSource = {
  id: string;
  character: string;
  episode: number;
  version: number;
  preview?: string;
};
export type CalendarView = Calendar & {
  revision: number;
  episodes: { id: string; number: number }[];
  sources: LookSource[];
  project: string;
  shots: { id: string; number: number; names: string[] }[];
};
export type ShotLooks = ReadonlyMap<string, { imageUrl: string; note: string }>;

export function storyDay(times: StoryTime[], project: string, shot: string) {
  const rows = times.filter((t) => t.project === project);
  return rows.find((t) => t.shot === shot)?.day ?? rows.find((t) => !t.shot)?.day;
}

export function lookOn(looks: Look[], name: string, day?: number) {
  if (day === undefined) return;
  let latest: Look | undefined;
  for (const l of looks) {
    if (l.character === name && l.day <= day && (!latest || l.day > latest.day)) latest = l;
  }
  return latest;
}

export const validDay = (n: unknown): n is number =>
  Number.isSafeInteger(n) && Number(n) >= 1 && Number(n) <= 99999;
export const identifier = (s: unknown): s is string =>
  typeof s === 'string' && s.length > 0 && s.length <= 200 && s === s.trim();
export function parseCalendar(raw?: string): Calendar {
  if (raw === undefined) return { times: [], looks: [] };
  const c = JSON.parse(raw) as Calendar;
  if (
    !Array.isArray(c?.times) ||
    !Array.isArray(c.looks) ||
    !c.times.every(
      (t) => identifier(t?.project) && (t.shot === '' || identifier(t.shot)) && validDay(t.day),
    ) ||
    !c.looks.every(
      (l) =>
        identifier(l?.character) &&
        identifier(l.asset) &&
        identifier(l.note) &&
        l.note.length <= 100 &&
        validDay(l.day),
    )
  )
    throw Error('Invalid calendar');
  return c;
}

export function updateCalendar(view: CalendarView, input: unknown): Calendar | undefined {
  if (!input || typeof input !== 'object') return;
  const b = input as Record<string, unknown>;
  const { times, looks, project } = view;
  const { day, shot, character } = b;
  if (b.action === 'time' || b.action === 'unset') {
    if (typeof shot !== 'string' || (b.action === 'time' && shot && !view.shots.some((s) => s.id === shot)))
      return;
    const next = times.filter((t) => t.project !== project || t.shot !== shot);
    if (b.action === 'time') {
      if (!validDay(day) || next.length >= 4096) return;
      next.push({ project, shot, day });
    } else if (next.length === times.length) return;
    return { times: next, looks };
  }
  if (!validDay(day) || !identifier(character)) return;
  const next = looks.filter((l) => l.character !== character || l.day !== day);
  if (b.action === 'remove') {
    if (next.length === looks.length) return;
  } else if (b.action === 'look') {
    const source = view.sources.find((s) => s.id === b.asset && s.character === character);
    if (!source || !identifier(b.note) || b.note.length > 100 || next.length >= 512) return;
    next.push({ day, character, asset: source.id, note: b.note });
  } else return;
  return { times, looks: next.sort((a, b) => a.day - b.day) };
}
