export type Excerpt = { key: string; number: number; source: 'description' | 'title'; text: string };
export type RecapView = {
  episodes: { project: string; number: number }[];
  project: string;
  number: number;
  revision: string;
  excerpts: Excerpt[];
  chosen: string[] | null;
  stale: boolean;
  automatic: string;
};

export function assembleRecap(excerpts: Excerpt[], chosen: unknown): string | null {
  if (!Array.isArray(chosen) || chosen.length > 100) return null;
  const keep = new Set(chosen);
  if (keep.size !== chosen.length) return null;
  const lines: string[] = [];
  // Render in story source order, ignoring order in the submitted selection.
  for (const e of excerpts) {
    if (keep.delete(e.key)) lines.push('第' + e.number + '集:' + e.text);
  }
  const full = lines.join('\n');
  return keep.size || full.length > 1600 ? null : full;
}
