import { applyRecast } from './recast';
import { getDbDriver } from '../db-driver';
import { pickScriptAsset } from '../script-asset';
import {
  identifier,
  parseCalendar,
  storyDay,
  lookOn,
  activeOutfit,
  type CalendarView,
  type ShotLooks,
} from '../series-looks';
import { identityOf } from './timeline-identity';
import { listAssetsByType } from './asset-repo';
import { listSeriesEpisodes } from './series-repo';
import type { ScriptShot } from '@/types/agents';

type Stored = { revision: number; data: string };
type Source = {
  id: string;
  name: string;
  episode_number: number;
  version: number;
  persistent_url: string | null;
  media_urls: string | null;
};
async function sourcesFor(user: string, series: string) {
  const rows = await getDbDriver().query<Source>(
    `SELECT a.id,a.name,p.episode_number,a.version,a.persistent_url,a.media_urls
     FROM project_assets a JOIN projects p ON p.id=a.project_id
     WHERE p.user_id=? AND p.series_id=? AND a.type='character'
     ORDER BY p.episode_number,a.name,a.created_at,a.id`,
    [user, series],
  );
  return rows.flatMap((a) => {
    if (!identifier(a.name)) return [];
    let url = a.persistent_url;
    if (!url) {
      try {
        url = JSON.parse(a.media_urls || '[]')?.[0];
      } catch {
        return [];
      }
    }
    if (typeof url !== 'string' || !/^(?:https:\/\/|\/api\/serve-file\?key=)/i.test(url)) return [];
    return [{ id: a.id, character: a.name, version: a.version, episode: a.episode_number, url }];
  });
}

async function shotList(project: string) {
  const scripts = await listAssetsByType(project, 'script');
  const row = pickScriptAsset([...scripts].sort((a, b) => b.updated_at.localeCompare(a.updated_at))).row;
  if (!row) return [];
  const shots: ScriptShot[] = JSON.parse(row.data || '{}')?.shots;
  if (!Array.isArray(shots)) return [];
  const seen = new Set<string>(),
    numbers = new Set<number>();
  return shots.map((s) => {
    const id = identityOf(row, s);
    if (
      !identifier(id) ||
      seen.has(id) ||
      !Number.isSafeInteger(s.shotNumber) ||
      s.shotNumber < 1 ||
      numbers.has(s.shotNumber)
    )
      throw Error('Ambiguous shot');
    seen.add(id);
    numbers.add(s.shotNumber);
    return {
      id,
      number: s.shotNumber,
      ...(Number.isSafeInteger(s.scriptSource?.scene) && Number(s.scriptSource?.scene) > 0
        ? { scene: s.scriptSource?.scene }
        : {}),
      names: Array.isArray(s.characters) ? s.characters.filter(identifier) : [],
    };
  });
}

export async function calendarView(
  user: string,
  series: string,
  selected?: string,
): Promise<CalendarView | undefined> {
  const eps = await listSeriesEpisodes(series, user);
  const episodes = eps.flatMap((e) => (e.episode_number ? [{ id: e.id, number: e.episode_number }] : []));
  const project = selected ?? episodes[0]?.id;
  if (!project || !episodes.some((e) => e.id === project)) return;
  const row = await getDbDriver().get<Stored>(
    'SELECT revision,data FROM series_looks WHERE user_id=? AND series_id=?',
    [user, series],
  );
  const data = parseCalendar(row?.data);
  const sources = (await sourcesFor(user, series)).map(({ url, ...source }) => ({
    ...source,
    // Never cause a browser to load a remote or signed provider URL when opening the calendar.
    ...(/^\/api\/serve-file\?key=[a-f0-9]{16,64}$/.test(url) ? { preview: url } : {}),
  }));
  return {
    ...data,
    revision: row?.revision ?? 0,
    project,
    episodes,
    sources,
    shots: await shotList(project),
  };
}

export type LookPicker = (
  shotNumber: number,
  names?: readonly string[],
  shotId?: string,
) => ShotLooks | undefined;

/** Load one immutable snapshot per pass. Only use current assets owned by this series' owner. */
export async function loadStoryLooks(project?: string): Promise<LookPicker> {
  const base = await loadSeriesCalendar(project);
  return project ? applyRecast(project, base) : base;
}

async function loadSeriesCalendar(project?: string): Promise<LookPicker> {
  const none: LookPicker = () => undefined;
  if (!project) return none;
  try {
    const row = await getDbDriver().get<{ user_id: string; series_id: string; data: string }>(
      `SELECT p.user_id,p.series_id,l.data FROM projects p JOIN series_looks l
       ON l.user_id=p.user_id AND l.series_id=p.series_id WHERE p.id=?`,
      [project],
    );
    if (!row) return none;
    const { times, looks, outfits } = parseCalendar(row.data);
    const hasCostumes = outfits?.some((o) => o.project === project);
    if (!hasCostumes && (!looks.length || !times.some((t) => t.project === project))) return none;
    const available = new Map((await sourcesFor(row.user_id, row.series_id)).map((a) => [a.id, a]));
    const keys =
      hasCostumes || times.some((t) => t.project === project && t.shot)
        ? new Map((await shotList(project)).map((s) => [s.number, s.id]))
        : undefined;
    return (number, names, id) => {
      const shot = id || keys?.get(number) || '';
      const day = storyDay(times, project, shot);
      if (!names?.length) return;
      const picked = new Map<string, { imageUrl: string; note: string }>();
      for (const name of names) {
        const look = activeOutfit(outfits, project, shot, name, available) ?? lookOn(looks, name, day);
        if (!look) continue;
        const asset = available.get(look.asset);
        if (asset?.character === name) picked.set(name, { imageUrl: asset.url, note: look.note });
      }
      return picked.size ? picked : undefined;
    };
  } catch {
    console.warn('[series] 无法载入造型日历，本次使用原角色参考。');
    return none;
  }
}
