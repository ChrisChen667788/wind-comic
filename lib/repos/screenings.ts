import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { inventorySources } from '../project-inventory';
import { projectAttachment, projectRights } from './asset-rights';
import { listAssetsByType } from './asset-repo';
import { stateLabels } from '../asset-rights';
import { ScreeningError, screeningClip } from '../screening-clip';
import { screeningMark } from '../screening-mark';
import type { Screening, ScreeningInventory } from '../screening';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const time = () => new Date().toISOString();
const day = 86400000;
type Bound = { ref: string; fingerprint: string; shot: number; version: number; revision: number };
type Scope = { watermark?: string; episode: number | null; items: Bound[] };
type Row = {
  id: string;
  project_id: string;
  owner_user_id: string;
  expires_at: string;
  scope: string;
};
const stale = () => new ScreeningError('邀请不可用。请重新核对镜头版本、授权与有效期。');
// Serialize replacement of a preview and publication of a link for the same episode.
// SQLite takes the write lock on the first DELETE. PostgreSQL locks only the parent row.
async function lockEpisode(tx: DbExecutor, id: string, user: string, postgres: boolean) {
  const purge = async () =>
    tx.run('DELETE FROM project_screenings WHERE project_id=? AND expires_at<=?', [id, time()]);
  if (!postgres) await purge();
  const owner = await tx.get(
    'SELECT id FROM projects WHERE id=? AND user_id=?' + (postgres ? ' FOR UPDATE' : ''),
    [id, user],
  );
  if (!owner) throw stale();
  if (postgres) await purge();
}
async function episodes(id: string, user: string) {
  const rows = await getDbDriver().query<{ id: string; episode: number | null }>(
    `SELECT p.id,p.episode_number AS episode FROM projects p JOIN projects a ON p.user_id=a.user_id
 WHERE a.id=? AND a.user_id=? AND (p.id=a.id OR (a.series_id IS NOT NULL AND a.series_id<>'' AND p.series_id=a.series_id))
 ORDER BY p.episode_number,p.id`,
    [id, user],
  );
  if (!rows.some((x) => x.id === id)) throw stale();
  return rows;
}
async function optionsFor(project: string) {
  const rows = await listAssetsByType(project, 'video');
  const rights = new Map((await projectRights(project, 'public')).rows.map((r) => [r.ref, r]));
  return rows
    .flatMap((r) => {
      const shot = r.shot_number;
      if (!shot || shot < 1 || !Number.isSafeInteger(shot)) return [];
      const url = inventorySources(r)[0] || '';
      const { ref, fingerprint } = projectAttachment(project, r.id, 0, url, r.version);
      const right = rights.get(ref);
      const blocked = !url.startsWith('/api/serve-file?')
        ? '需本地 MP4'
        : !right
          ? '未登记授权'
          : right.fingerprint !== fingerprint
            ? '素材已替换'
            : right.state === 'ok'
              ? ''
              : stateLabels[right.state];
      return [
        {
          url,
          ref,
          fingerprint,
          revision: right?.revision ?? 0,
          expires: right?.expires,
          blocked,
          shot,
          version: r.version,
        },
      ];
    })
    .sort((a, b) => a.shot - b.shot || b.version - a.version || a.ref.localeCompare(b.ref));
}
export async function screeningInventory(id: string, user: string): Promise<ScreeningInventory> {
  const db = getDbDriver();
  const list = await episodes(id, user);
  const choices = (await optionsFor(id)).map(({ ref, shot, version, blocked, fingerprint }) => ({
    ref: hash(ref + fingerprint),
    shot,
    version,
    blocked,
  }));
  const rows = await db.query<Pick<Row, 'id' | 'expires_at' | 'scope'>>(
    'SELECT id,expires_at,scope FROM project_screenings WHERE project_id=? AND owner_user_id=? AND expires_at>? AND secret_digest IS NOT NULL ORDER BY created_at DESC',
    [id, user, time()],
  );
  return {
    episodes: list,
    choices,
    active: rows.map((r) => ({
      id: r.id,
      watermark: (JSON.parse(r.scope) as Scope).watermark,
      expires: r.expires_at,
      shots: (JSON.parse(r.scope) as Scope).items.map((i) => i.shot),
    })),
  };
}

async function check(row: Row) {
  const parsed: Scope = JSON.parse(row.scope);
  const ep = (await episodes(row.project_id, row.owner_user_id)).find((x) => x.id === row.project_id);
  if (!ep || ep.episode !== parsed.episode || row.expires_at <= time()) throw stale();
  const list = await optionsFor(row.project_id);
  for (const i of parsed.items) {
    if (
      !list.some(
        (c) =>
          c.ref === i.ref &&
          c.fingerprint === i.fingerprint &&
          c.revision === i.revision &&
          !c.blocked &&
          c.shot === i.shot &&
          c.version === i.version,
      )
    )
      throw stale();
  }
  return parsed;
}
function visible(scope: Scope, expires: string, previews: string[]): Screening {
  if (!scope.items.length || previews.length !== scope.items.length) throw stale();
  return {
    watermark: scope.watermark,
    episode: scope.episode,
    expires,
    clips: scope.items.map(({ shot, version }, i) => ({ shot, version, video: previews[i] })),
  };
}
export async function prepareScreening(
  id: string,
  user: string,
  refs: unknown,
  expiry: unknown,
  signal: AbortSignal,
) {
  if (
    !Array.isArray(refs) ||
    !refs.length ||
    refs.length > 6 ||
    refs.some((x) => typeof x !== 'string' || x.length !== 64)
  )
    throw new ScreeningError('每次选择 1 至 6 镜。');
  if (
    typeof expiry !== 'string' ||
    !Number.isFinite(Date.parse(expiry)) ||
    Date.parse(expiry) <= Date.now() ||
    Date.parse(expiry) > Date.now() + 7 * day
  )
    throw new ScreeningError('到期时间须在未来 7 天内。');
  const expires = new Date(expiry).toISOString();
  const episode = (await episodes(id, user)).find((e) => e.id === id)!.episode;
  const choices = (await optionsFor(id)).filter((c) => refs.includes(hash(c.ref + c.fingerprint)));
  if (
    choices.length !== refs.length ||
    new Set(choices.map((c) => c.shot)).size !== refs.length ||
    choices.some((c) => c.blocked)
  )
    throw stale();
  if (choices.some((c) => c.expires && c.expires < expires.slice(0, 10)))
    throw new ScreeningError('邀请不能超过素材的授权日期。');
  const draft = randomUUID();
  const watermark = screeningMark(id, draft);
  const scope: Scope = {
    watermark,
    episode,
    items: choices.map(({ ref, fingerprint, revision, shot, version }) => ({
      ref,
      fingerprint,
      revision,
      shot,
      version,
    })),
  };
  const previews: string[] = [];
  for (const c of choices) previews.push(await screeningClip(c.url, signal, watermark, expires));
  const created = time();
  const json = JSON.stringify(scope);
  await check({
    project_id: id,
    owner_user_id: user,
    id: draft,
    expires_at: expires,
    scope: json,
  });
  const db = getDbDriver();
  await db.transaction(async (tx) => {
    await lockEpisode(tx, id, user, db.dialect === 'postgres');
    if (expires <= time()) throw stale();
    await tx.run('DELETE FROM project_screenings WHERE project_id=? AND secret_digest IS NULL', [id]);
    await tx.run(
      'INSERT INTO project_screenings(id,project_id,owner_user_id,scope,previews,expires_at,created_at) VALUES(?,?,?,?,?,?,?)',
      [draft, id, user, json, JSON.stringify(previews), expires, created],
    );
  });
  return { draft, preview: visible(scope, expires, previews) };
}
export async function publishScreening(id: string, user: string, draft: string) {
  const db = getDbDriver();
  const row = await db.get<Row>(
    'SELECT id,project_id,owner_user_id,scope,expires_at FROM project_screenings WHERE id=? AND project_id=? AND owner_user_id=? AND secret_digest IS NULL',
    [draft, id, user],
  );
  if (!row) throw stale();
  const scope = await check(row);
  if (scope.watermark !== screeningMark(id, draft))
    throw new ScreeningError('预览需要更新，请重新生成带水印的副本。');
  const key = randomBytes(32).toString('hex');
  const active = await db.transaction(async (tx) => {
    await lockEpisode(tx, id, user, db.dialect === 'postgres');
    const count = await tx.get<{ n: number | string }>(
      'SELECT COUNT(*) AS n FROM project_screenings WHERE project_id=? AND secret_digest IS NOT NULL AND expires_at>?',
      [id, time()],
    );
    if (Number(count?.n) >= 4) throw new ScreeningError('每集最多同时开放 4 个邀请，请先撤销旧链接。');
    return tx.run(
      'UPDATE project_screenings SET secret_digest=? WHERE id=? AND project_id=? AND owner_user_id=? AND secret_digest IS NULL AND expires_at>?',
      [hash(key), draft, id, user, time()],
    );
  });
  if (active.changes !== 1) throw stale();
  return {
    url: '/screening#' + key,
    active: {
      watermark: scope.watermark,
      id: draft,
      expires: row.expires_at,
      shots: scope.items.map((x) => x.shot),
    },
  };
}
export async function revokeScreening(id: string, user: string, link: string) {
  const result = await getDbDriver().run(
    'DELETE FROM project_screenings WHERE id=? AND project_id=? AND owner_user_id=?',
    [link, id, user],
  );
  if (result.changes !== 1) throw stale();
}
export async function visitScreening(key: unknown) {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) throw stale();
  const db = getDbDriver();
  const row = await db.get<Row>(
    'SELECT id,project_id,owner_user_id,scope,expires_at FROM project_screenings WHERE secret_digest=? AND expires_at>?',
    [hash(key), time()],
  );
  if (!row) throw stale();
  const scope = await check(row);
  const payload = await db.get<{ previews: string }>(
    `SELECT s.previews FROM project_screenings s JOIN projects p ON p.id=s.project_id AND p.user_id=s.owner_user_id WHERE s.id=? AND s.secret_digest=? AND s.expires_at>?`,
    [row.id, hash(key), time()],
  );
  if (!payload) throw stale();
  return visible(scope, row.expires_at, JSON.parse(payload.previews));
}
