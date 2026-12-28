import { createHash } from 'node:crypto';
import { assembleRecap, type Excerpt } from './recap-review';
import type { EpisodeFullRow } from './repos/series-repo';

type Episode = Pick<EpisodeFullRow, 'id' | 'episode_number' | 'description' | 'title' | 'recap_review'>;
const fingerprint = (s: unknown) => createHash('sha256').update(JSON.stringify(s)).digest('hex');
const clean = (s: string | null) => s?.replace(/\s+/gu, ' ').trim() || '';

/** Keep provenance with every excerpt. No newly written or future text is accepted in the review. */
export function recapSources(all: Episode[], target: Episode) {
  const n = target.episode_number;
  const previous = all
    .filter(
      (e) => e.id !== target.id && e.episode_number && e.episode_number > 0 && n && e.episode_number < n,
    )
    .sort((a, b) => a.episode_number! - b.episode_number! || a.id.localeCompare(b.id));
  const excerpts: Excerpt[] = [];
  for (const e of previous) {
    const description = clean(e.description);
    const source = description ? 'description' : 'title';
    const number = e.episode_number!;
    const text = description || clean(e.title);
    let pos = 0;
    for (const part of text.split(/(?<=[。！？!?；;])|(?<=\.)\s+/u)) {
      const chars = Array.from(part.trim());
      for (let i = 0; i < chars.length; i += 200) {
        const snippet = chars
          .slice(i, i + 200)
          .join('')
          .trim();
        if (!snippet) continue;
        const key = fingerprint([e.id, number, source, pos++, snippet]);
        excerpts.push({ key, number, source, text: snippet });
      }
    }
  }
  const digest = fingerprint([target.id, n, excerpts.map((e) => e.key)]);
  const revision = fingerprint([digest, target.recap_review ?? null]);
  let chosen: string[] | null = null,
    stale = false;
  if (target.recap_review != null) {
    try {
      const record = JSON.parse(target.recap_review);
      if (record?.digest === digest && assembleRecap(excerpts, record?.chosen) !== null)
        chosen = record.chosen;
      else stale = true;
    } catch {
      stale = true;
    }
  }
  return { excerpts, digest, revision, chosen, stale };
}

/** Return null for a stale sign-off. A deliberately empty selection must stay empty. */
export function reviewedRecap(all: Episode[], target: Episode): string | null {
  const { excerpts, chosen, stale } = recapSources(all, target);
  return stale ? null : assembleRecap(excerpts, chosen);
}
