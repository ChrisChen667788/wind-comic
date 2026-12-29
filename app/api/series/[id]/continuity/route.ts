import { getUserFromRequest } from '@/app/api/auth/lib';
import { reviewedRecap } from '@/lib/recap-sources';
import { getDbDriver } from '@/lib/db-driver';
import { listSeriesEpisodesFull } from '@/lib/repos/series-repo';
import { identityOf } from '@/lib/repos/timeline-identity';
import { pickScriptAsset } from '@/lib/script-asset';
import { parseCalendar, storyDay, lookOn, identifier } from '@/lib/series-looks';
import type { EpisodeReferences } from '@/lib/series-continuity';
import type { ScriptShot } from '@/types/agents';

const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
type Asset = {
  id: string;
  project_id: string;
  type: string;
  name: string;
  data: string;
  persistent_url: string | null;
  media_urls: string | null;
};
type SeriesShot = ScriptShot & { location?: string; sceneName?: string };
function sceneOf(shot: SeriesShot) {
  if (identifier(shot.location)) return shot.location;
  if (identifier(shot.sceneName)) return shot.sceneName;
  // sourceScript puts the heading in sceneDescription. Other writers use that field for prose.
  const source = shot.scriptSource;
  if (!source?.document || source.edited || !source.scene || source.sceneId !== 'scene-' + source.scene)
    return '';
  const title = shot.sceneDescription;
  return identifier(title) && title !== '场景 ' + source.scene ? title : '';
}
function lockedNames(raw: string | null) {
  try {
    const rows = JSON.parse(raw || '[]');
    return Array.isArray(rows)
      ? rows.filter((c) => identifier(c?.name) && c.imageUrl).map((c) => String(c.name))
      : [];
  } catch {
    return [];
  }
}
function hasPicture(a: Asset) {
  if (a.persistent_url) return true;
  try {
    return !!JSON.parse(a.media_urls || '[]')?.[0];
  } catch {
    return false;
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req)?.sub;
  if (!user) return reply({ error: '请先登录。' }, 401);
  const { id } = await params;
  const episodes = await listSeriesEpisodesFull(id, user);
  if (!episodes.length) return reply({ error: '找不到此系列。' }, 404);
  const db = getDbDriver();
  const stored = await db.get<{ data: string }>(
    'SELECT data FROM series_looks WHERE user_id=? AND series_id=?',
    [user, id],
  );
  const assets = await db.query<Asset>(
    `SELECT a.id,a.project_id,a.type,a.name,CASE WHEN a.type='script' THEN a.data ELSE '' END AS data,a.persistent_url,a.media_urls
    FROM project_assets a JOIN projects p ON p.id=a.project_id
    WHERE p.user_id=? AND p.series_id=? AND a.type IN ('script','character','scene') ORDER BY a.updated_at DESC,a.id`,
    [user, id],
  );
  let calendar;
  try {
    calendar = parseCalendar(stored?.data);
  } catch {
    return reply({ error: '造型记录暂时无法核对，请先检查日历。' }, 409);
  }
  const { looks, times } = calendar;
  const byProject = new Map<string, Asset[]>();
  for (const a of assets) {
    const list = byProject.get(a.project_id) ?? [];
    list.push(a);
    byProject.set(a.project_id, list);
  }
  const rows = episodes.map((ep, position) => {
    const project = ep.id;
    const items = byProject.get(project) ?? [];
    const actors = items.filter((a) => a.type === 'character' && identifier(a.name));
    const script = pickScriptAsset(items.filter((a) => a.type === 'script')).row;
    const row: EpisodeReferences = {
      project,
      position,
      stale: ep.recap_review != null && reviewedRecap(episodes, ep) === null,
      number: ep.episode_number ?? 0,
      day: storyDay(times, project, ''),
      reviewed: ep.recap_review != null,
      people: [...new Set([...actors.map((a) => a.name), ...lockedNames(ep.locked_characters)])],
      scenes: items.filter((a) => a.type === 'scene' && identifier(a.name)).map((a) => a.name),
      pictures: actors.filter(hasPicture).map((a) => a.id),
      shots: [],
      unreadable: false,
    };
    if (script) {
      try {
        const shots: SeriesShot[] = JSON.parse(script.data).shots;
        const seen = new Set<number>();
        row.shots = shots.map((s) => {
          const number = s.shotNumber;
          if (!Number.isSafeInteger(number) || number < 1 || seen.has(number)) throw Error();
          seen.add(number);
          const people = Array.isArray(s.characters)
            ? s.characters.filter((name) => identifier(name) && name !== '旁白')
            : [];
          const day = storyDay(times, project, identityOf(script, s));
          return {
            number,
            people,
            location: sceneOf(s),
            lookSources: people.flatMap((name) => {
              const wanted = lookOn(looks, name, day);
              return wanted ? [{ name, asset: wanted.asset }] : [];
            }),
          };
        });
      } catch {
        row.unreadable = true;
      }
    }
    return row;
  });
  return reply({ rows });
}
