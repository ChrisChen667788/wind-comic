import { snapshot, type ScriptText, type ReviewLine } from './language-editions';

export type AddressTerm = {
  speaker: string;
  listener: string;
  aliases: string[];
  scene: number | null;
  relationship: string;
  address: string;
};
export type AddressLine = {
  key: string;
  shot: number;
  scene: number | null;
  speaker: string;
  source: string;
};
export type AddressBook = { revision: string; entries: AddressTerm[]; lines: AddressLine[] };
type SpokenShot = ScriptText['shots'][number] & {
  characters?: unknown;
  character?: unknown;
  speaker?: unknown;
  scriptSource?: { scene?: number };
};
const short = (value: unknown, limit = 60): value is string =>
  typeof value === 'string' &&
  value.length <= limit &&
  value.trim().length > 0 &&
  !/[\u0000-\u001f\u007f]/.test(value);
const clean = (s: string) => s.trim().normalize('NFC');
const sceneNumber = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
export function dialogueSpeaker(s: Pick<SpokenShot, 'characters' | 'character' | 'speaker'>) {
  const cast = Array.isArray(s.characters) ? s.characters : [];
  // In an ensemble shot the visual order is not evidence of who is speaking.
  const speaker = short(s.speaker)
    ? s.speaker
    : short(s.character)
      ? s.character
      : cast.length === 1
        ? cast[0]
        : null;
  return short(speaker) ? clean(speaker) : '';
}
export function addressLines(script: ScriptText): AddressLine[] {
  const { ids } = snapshot(script);
  return script.shots.flatMap((s: SpokenShot, i) => {
    if (!s.dialogue?.trim()) return [];
    const scene = s.scriptSource?.scene;
    return [
      {
        key: ids[i] + '/dialogue',
        shot: s.shotNumber,
        source: s.dialogue,
        scene: sceneNumber(scene) ? scene : null,
        speaker: dialogueSpeaker(s),
      },
    ];
  });
}
export function parseTerms(raw: unknown): AddressTerm[] | null {
  if (!Array.isArray(raw) || raw.length > 100) return null;
  const seen = new Set<string>(),
    entries: AddressTerm[] = [];
  for (const e of raw) {
    if (
      !short(e?.speaker) ||
      !short(e.listener) ||
      !short(e.address, 100) ||
      typeof e.relationship !== 'string' ||
      (e.relationship !== '' && !short(e.relationship, 100)) ||
      (!sceneNumber(e.scene) && e.scene !== null) ||
      !Array.isArray(e.aliases) ||
      e.aliases.length > 8 ||
      !e.aliases.every((a: unknown) => short(a))
    )
      return null;
    const speaker = clean(e.speaker),
      listener = clean(e.listener);
    const aliases = Array.from(new Set<string>(e.aliases.map(clean))).filter((a) => a !== listener);
    if (speaker === listener || aliases.includes(speaker)) return null;
    for (const alias of [listener, ...aliases]) {
      const id = JSON.stringify([speaker, e.scene, alias]);
      if (seen.has(id)) return null;
      seen.add(id);
    }
    entries.push({
      speaker,
      listener,
      aliases,
      scene: e.scene,
      relationship: clean(e.relationship),
      address: clean(e.address),
    });
  }
  return entries;
}
// Return review suggestions only. No global replacements and no change to an approved translation.
export function reviewTerms(lines: AddressLine[], entries: AddressTerm[], translation: ReviewLine[] = []) {
  const targets = new Map(translation.map((line) => [line.key, line]));
  return lines.flatMap((line) => {
    if (!line.speaker) return [];
    const active = new Map<string, AddressTerm>();
    for (const e of entries) {
      if (e.speaker !== line.speaker || (e.scene !== null && line.scene !== e.scene)) continue;
      if (e.scene !== null || !active.has(e.listener)) active.set(e.listener, e);
    }
    const source = clean(line.source);
    const target = targets.get(line.key);
    const usable = target && !target.issue && target.source === line.source ? target.target : '';
    return [...active.values()].flatMap((entry) => {
      if (![entry.listener, ...entry.aliases].some((alias) => source.includes(alias))) return [];
      return [{ line, entry, target: usable, matched: !!usable && clean(usable).includes(entry.address) }];
    });
  });
}
