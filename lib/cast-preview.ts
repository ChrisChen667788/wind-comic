import {
  SINGLE_SHOT_SUBJECT_LIMIT as max,
  loadProjectCast,
  subjectsForShot,
  type Cast,
} from './character-refs';
import { toEngineRef } from './engine-refs';
import { toEngineImage } from './first-frame';
import { miniMaxSubjectLimit } from './ref-capability';
import { visualCast } from './screen-pair';
import { loadStoryLooks } from './repos/series-look-repo';
import type { ScriptShot } from '@/types/agents';

type Reason = 'missing' | 'unreadable' | 'limit' | 'frame';
export type CastRoute = {
  limit: number;
  sent: string[];
  omitted: { name: string; reason: Reason }[];
};
export type CastPreview = Record<'board' | 'seedance4k' | 'minimax' | 'frame', CastRoute>;

// Report the input of each adapter. The eventual provider and a text fallback can change during generation.
// Do not return URLs, image bytes, credentials or app-specific provider identifiers.
export async function previewCast(
  names: string[],
  cast: Cast,
  env: Record<string, string | undefined> = process.env,
): Promise<CastPreview> {
  const all = subjectsForShot(names, cast, Infinity);
  const selected = all.slice(0, max);
  const available = new Set<string>(),
    mini = new Set<string>();
  for (const item of selected) {
    if (await toEngineRef(item.imageUrl, true)) available.add(item.name);
    if (toEngineImage(item.imageUrl)) mini.add(item.name);
  }
  const known = new Set(all.map((s) => s.name));
  const order = [...new Set([...names, ...known])];
  function route(limit: number, readable: Set<string>): CastRoute {
    const sent = selected
      .filter((s) => readable.has(s.name))
      .slice(0, limit)
      .map((s) => s.name);
    const omitted = order
      .filter((n) => !sent.includes(n))
      .map((name) => {
        const reason: Reason = !limit
          ? 'frame'
          : !known.has(name)
            ? 'missing'
            : !selected.some((s) => s.name === name)
              ? 'limit'
              : !readable.has(name)
                ? 'unreadable'
                : 'limit';
        return { name, reason };
      });
    return { limit, sent, omitted };
  }
  return {
    board: route(max, available),
    seedance4k: route(max, available),
    minimax: route(Math.min(max, miniMaxSubjectLimit(env)), mini),
    frame: route(0, available),
  };
}
export async function projectCastPreview(project: string, shot: ScriptShot) {
  const names = visualCast(shot);
  const { cast } = await loadProjectCast(project);
  const looks = (await loadStoryLooks(project))(shot.shotNumber, names, shot.shotId);
  return previewCast(names, looks ? { ...cast, looks } : cast);
}
