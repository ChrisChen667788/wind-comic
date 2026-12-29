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
export type Outfit = {
  project: string;
  character: string;
  asset: string;
  version: number;
  note: string;
  shots: string[];
};
export type Calendar = { times: StoryTime[]; looks: Look[]; outfits?: Outfit[] };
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
  shots: { id: string; number: number; names: string[]; scene?: number }[];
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
    (c.outfits !== undefined &&
      (!Array.isArray(c.outfits) ||
        c.outfits.length > 512 ||
        !c.outfits.every(
          (o) =>
            identifier(o?.project) &&
            identifier(o.character) &&
            identifier(o.asset) &&
            identifier(o.note) &&
            o.note.length <= 100 &&
            Number.isSafeInteger(o.version) &&
            o.version > 0 &&
            Array.isArray(o.shots) &&
            o.shots.length > 0 &&
            o.shots.length <= 512 &&
            o.shots.every(identifier),
        ))) ||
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
  if (b.action === 'wear' || b.action === 'unwear') {
    if (!identifier(character)) return;
    const entries = view.outfits ?? [];
    if (b.action === 'unwear') {
      const next = entries.filter(
        (x) => !(x.project === project && x.character === character && x.shots[0] === b.first),
      );
      if (next.length === entries.length) return;
      return { times, looks, outfits: next };
    }
    const ref = view.sources.find(
      (a) => a.id === b.asset && a.version === b.version && a.character === character,
    );
    if (
      !ref ||
      !identifier(b.note) ||
      b.note.length > 100 ||
      !Array.isArray(b.shots) ||
      !b.shots.length ||
      b.shots.length > 512
    )
      return;
    const shots = costumeRange(view.shots, character, b.start, b.end);
    if (!shots.length || JSON.stringify(b.shots) !== JSON.stringify(shots) || entries.length >= 512) return;
    if (
      entries.some(
        (x) => x.project === project && x.character === character && x.shots.some((id) => shots.includes(id)),
      )
    )
      return;
    if (entries.reduce((n, x) => n + x.shots.length, 0) + shots.length > 4096) return;
    return {
      times,
      looks,
      outfits: [...entries, { project, character, asset: ref.id, version: ref.version, note: b.note, shots }],
    };
  }
  if (b.action === 'time' || b.action === 'unset') {
    if (typeof shot !== 'string' || (b.action === 'time' && shot && !view.shots.some((s) => s.id === shot)))
      return;
    const next = times.filter((t) => t.project !== project || t.shot !== shot);
    if (b.action === 'time') {
      if (!validDay(day) || next.length >= 4096) return;
      next.push({ project, shot, day });
    } else if (next.length === times.length) return;
    return { times: next, looks, outfits: view.outfits ?? [] };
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
  return { times, outfits: view.outfits ?? [], looks: next.sort((a, b) => a.day - b.day) };
}

// Freeze selected shot identities when saving. Do not shift an outfit onto a new shot after reordering.
export function costumeGroups(shots: CalendarView['shots']) {
  const groups: { id: string; label: string; shots: typeof shots }[] = [];
  let previous: number | undefined;
  for (const shot of shots) {
    if (shot.scene === undefined || shot.scene !== previous)
      groups.push({
        id: shot.id,
        label:
          shot.scene === undefined
            ? '镜 ' + shot.number
            : '场 ' + shot.scene + ' · 镜 ' + shot.number + ' 起',
        shots: [],
      });
    groups[groups.length - 1].shots.push(shot);
    previous = shot.scene;
  }
  return groups;
}
export function costumeRange(shots: CalendarView['shots'], character: string, start: unknown, end: unknown) {
  const groups = costumeGroups(shots),
    lo = groups.findIndex((g) => g.id === start),
    hi = groups.findIndex((g) => g.id === end);
  if (lo < 0 || hi < lo) return [];
  return groups
    .slice(lo, hi + 1)
    .flatMap((g) => g.shots.filter((s) => s.names.includes(character)).map((s) => s.id));
}
export function activeOutfit(
  outfits: Outfit[] | undefined,
  project: string,
  shot: string,
  character: string,
  sources: ReadonlyMap<string, LookSource>,
) {
  const outfit = outfits?.find(
    (o) => o.project === project && o.character === character && o.shots.includes(shot),
  );
  if (!outfit) return;
  const source = sources.get(outfit.asset);
  if (source?.character === character && source.version === outfit.version) return outfit;
}
