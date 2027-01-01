import { nanoid } from 'nanoid';
import { getDbDriver } from '../db-driver';
import { publicVideoLabels } from '../shot-video-capabilities';
import { type AffectedProject, type Engine, isEngine, videoEngineNames, type VideoMigration } from '../video-migration';

type State = { active: VideoMigration | null; revision: string };
function decode(raw: string | null): State {
  if (raw === null) return { active: null, revision: '' };
  const value = JSON.parse(raw);
  if (!/^[a-zA-Z0-9_-]{16}$/.test(value?.revision ?? '')) throw Error('项目引擎设置损坏');
  const { revision, active } = value;
  if (active === null) return { revision, active };
  if (!isEngine(active?.from) || !isEngine(active?.to) || active.from === active.to)
    throw Error('项目引擎设置损坏');
  return { revision, active: { from: active.from, to: active.to } };
}
export async function projectVideoMigration(id?: string | null) {
  if (!id || process.env.MOCK_ENGINES === '1') return null;
  const row = await getDbDriver().get<{ video_migration: string | null }>(
    'SELECT video_migration FROM projects WHERE id=?',
    [id],
  );
  return row ? decode(row.video_migration).active : null;
}

export async function migrationImpact(user: string, from: Engine): Promise<AffectedProject[]> {
  const engines = videoEngineNames[from].map((name) => 'video-' + name);
  const label = publicVideoLabels([{ id: from }])[0];
  const rows = await getDbDriver().query<{
    id: string;
    title: string;
    video_migration: string | null;
    receipts: number | string;
    usage_rows: number | string;
  }>(
    `SELECT p.id,p.title,p.video_migration,
    (SELECT COUNT(*) FROM project_video_submissions r WHERE r.project_id=p.id AND r.provider=?) AS receipts,
    (SELECT COUNT(*) FROM cost_log c WHERE c.project_id=p.id AND lower(c.engine) IN (${engines.map(() => '?').join(',')})) AS usage_rows
    FROM projects p WHERE p.user_id=? ORDER BY p.updated_at DESC,p.id`,
    [label, ...engines, user],
  );
  return rows
    .map(({ id, title, video_migration, receipts, usage_rows }) => ({
      id,
      title,
      ...decode(video_migration),
      receipts: Number(receipts),
      usage: Number(usage_rows),
    }))
    .filter((p) => p.receipts > 0 || p.usage > 0 || p.active?.from === from);
}

// Require the same owner, evidence and reviewed configuration even across a switch and rollback.
export async function setVideoMigration(
  user: string,
  project: string,
  revision: string,
  from: Engine,
  to: Engine | null,
) {
  const db = getDbDriver();
  const impact = (await migrationImpact(user, from)).find((row) => row.id === project);
  if (!impact || impact.revision !== revision) return false;
  if (to === null ? impact.active?.from !== from : impact.active !== null || to === from) return false;
  const before = await db.get<{ video_migration: string | null }>(
    'SELECT video_migration FROM projects WHERE id=? AND user_id=?',
    [project, user],
  );
  if (!before || decode(before.video_migration).revision !== revision) return false;
  const updated = JSON.stringify({ revision: nanoid(16), active: to === null ? null : { from, to } });
  const res = await db.run(
    `UPDATE projects SET video_migration=? WHERE id=? AND user_id=? AND ${before.video_migration === null ? 'video_migration IS NULL' : 'video_migration=?'}`,
    [updated, project, user, ...(before.video_migration === null ? [] : [before.video_migration])],
  );
  return res.changes === 1;
}
