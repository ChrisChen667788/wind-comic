import { nameKey } from './name-key';
import { getDbDriver } from './db-driver';

export type CharacterMatch = {
  id: string;
  name: string;
  reasons: string[];
  source: 'library' | 'locked';
};
export function aliasesOf(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter((x) => x && x.length <= 80 && nameKey(x)),
    ),
  ).slice(0, 12);
}
function listJson(raw: string | null) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
// Match only a stored media reference. Never download candidate images, use a
// filename as identity, or discard a URL's query parameters.
function storedKey(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 4096) return '';
  const url = raw.trim();
  if (/^\/api\/serve-file\?key=[a-f0-9]{32}$/.test(url)) return url;
  if (!/^https?:\/\//i.test(url)) return '';
  try {
    const u = new URL(url);
    return u.username || u.password ? '' : u.href;
  } catch {
    return '';
  }
}
type Candidate = {
  id: string;
  name: string;
  aliases: string | null;
  images: string;
  source: CharacterMatch['source'];
};
export async function findCharacterMatches(user: string, name: string, aliases: string[], images: unknown[]) {
  const primary = nameKey(name);
  const names = new Set([primary, ...aliases.map(nameKey)].filter(Boolean));
  const media = new Set(images.map(storedKey).filter(Boolean));
  if (!names.size && !media.size) return [];
  const db = getDbDriver();
  const library = await db.query<Candidate>(
    "SELECT id,name,aliases,image_urls AS images,'library' AS source FROM character_library WHERE user_id=? AND COALESCE(stale,0)=0 ORDER BY updated_at DESC,id",
    [user],
  );
  const locked = await db.query<{ id: string; name: string; image_url: string }>(
    "SELECT p.id,l.character_name AS name,l.image_url FROM project_locked_characters l JOIN projects p ON p.id=l.project_id WHERE p.user_id=? AND l.image_url<>'' ORDER BY p.updated_at DESC,p.id,l.id",
    [user],
  );
  const hits: Array<CharacterMatch & { score: number }> = [];
  const seen = new Set<string>();
  for (const c of [
    ...library,
    ...locked.map((r) => ({
      id: r.id,
      name: r.name,
      aliases: null,
      images: JSON.stringify([r.image_url]),
      source: 'locked' as const,
    })),
  ]) {
    const key = nameKey(c.name);
    if (!key) continue;
    const exact = primary === key;
    const alias =
      (!exact && names.has(key)) || aliasesOf(listJson(c.aliases)).some((a) => names.has(nameKey(a)));
    const refs = listJson(c.images).map(storedKey).filter(Boolean);
    const shared = refs.some((image) => media.has(image));
    if (!shared && !exact && !alias) continue;
    const identity = JSON.stringify([key, ...refs.slice().sort()]);
    if (c.source === 'locked' && seen.has(identity)) continue;
    seen.add(identity);
    const reasons = [
      ...(exact ? ['同名'] : []),
      ...(alias ? ['别名相符'] : []),
      ...(shared ? ['参考图地址相同'] : []),
    ];
    hits.push({
      source: c.source,
      id: c.id,
      name: c.name,
      reasons,
      score: Number(shared) * 8 + Number(exact) * 4 + Number(alias) * 2 + Number(c.source === 'library'),
    });
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ id, name, reasons, source }) => ({ id, name, reasons, source }));
}
