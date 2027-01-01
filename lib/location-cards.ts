import { validExpiry, type RightsRow } from './asset-rights';

export const seasons = ['春', '夏', '秋', '冬', '旱季', '雨季', '不限'] as const;
export type LocationPhoto = Pick<RightsRow, 'ref' | 'fingerprint' | 'revision'>;
export type LocationSpec = {
  name: string;
  area: string;
  aliases: string[];
  pronunciation: string;
  season: (typeof seasons)[number];
  date: string;
  photo: LocationPhoto;
};
export type LocationCard = LocationSpec & { id: string; revision: number; digest: string };
export type LocationOption = LocationPhoto &
  Pick<RightsRow, 'name' | 'slot' | 'scope' | 'expires' | 'source' | 'state'>;
export type LocationList = {
  editable: boolean;
  photos: LocationOption[];
  cards: LocationCard[];
};
export function locationText(v: unknown, max = 64) {
  if (typeof v !== 'string') return '';
  const s = v.normalize('NFKC').trim().replace(/ +/g, ' ');
  return s.length <= max &&
    /^[\p{L}\p{M}\p{N} ()·'’ˈˌ.-]+$/u.test(s) &&
    !/(?:sk-|ghp_|ms-|github_pat_)[\w-]{8,}|[a-z\d_-]{32,}|\d{8,}|[a-z\d-]+\.[a-z]{2,}\b/i.test(s)
    ? s
    : '';
}
export function locationSpec(input: unknown): LocationSpec | null {
  const v = input as LocationSpec;
  const name = locationText(v?.name),
    area = locationText(v?.area);
  const pronunciation = locationText(v?.pronunciation, 100);
  const p = v?.photo;
  const hex = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
  if (
    !name ||
    !area ||
    !pronunciation ||
    !Array.isArray(v.aliases) ||
    v.aliases.length > 10 ||
    !seasons.includes(v.season) ||
    !v.date ||
    !validExpiry(v.date) ||
    !hex(p?.ref) ||
    !hex(p?.fingerprint) ||
    !Number.isSafeInteger(p.revision) ||
    p.revision < 1
  )
    return null;
  const aliases = v.aliases.map((a) => locationText(a));
  if (
    aliases.some((a) => !a) ||
    new Set([name, ...aliases].map((a) => a.toLowerCase())).size !== aliases.length + 1
  )
    return null;
  return {
    name,
    area,
    pronunciation,
    aliases,
    date: v.date,
    season: v.season,
    photo: { ref: p.ref, revision: p.revision, fingerprint: p.fingerprint },
  };
}
export function findLocations(cards: LocationCard[], query: string) {
  const normalize = (v: string) => v.normalize('NFKC').toLowerCase();
  const words = normalize(query).trim().split(/\s+/);
  return cards.filter((c) => {
    const text = normalize([c.area, c.name, ...c.aliases, c.pronunciation, c.date, c.season].join(' '));
    return words.every((w) => text.includes(w));
  });
}
export function samePhoto(p: LocationPhoto, r?: LocationOption) {
  return (
    !!r && r.ref === p.ref && r.fingerprint === p.fingerprint && r.revision === p.revision && r.state === 'ok'
  );
}
