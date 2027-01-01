import { createHash, randomUUID } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { TrimFailure } from '../clip-trim-media';
import type { TrimInfo } from '../clip-trim';
import { speedSchedule, type SpeedSnapshot } from '../clip-speed';
import { createAsset } from './asset-repo';

const kind = 'clip-speed-plan';
const identity = (project: string, ref: string) =>
  createHash('sha256')
    .update(JSON.stringify([kind, project, ref]))
    .digest('hex');
const mediaKey = (ref: string, stamp: string) =>
  createHash('sha256')
    .update(JSON.stringify([ref, stamp]))
    .digest('hex');
type Row = { data: string };
async function read(id: string, ref: string, tx: DbExecutor, lock = '') {
  const row = await tx.get<Row>(
    'SELECT data FROM project_assets WHERE id=? AND project_id=? AND type=?' + lock,
    [identity(id, ref), id, kind],
  );
  if (!row) return null;
  try {
    const v = JSON.parse(row.data);
    if (typeof v?.revision === 'string' && v.revision && typeof v.source === 'string') return v;
  } catch {}
  throw new TrimFailure('已保存的变速设置无法读取，请先核对记录。', 409);
}
export async function speedSnapshot(id: string, ref: string, stamp: string): Promise<SpeedSnapshot> {
  const record = await read(id, ref, getDbDriver());
  if (!record) return { plan: null, revision: '', changed: false };
  const { revision } = record;
  if (record.source !== mediaKey(ref, stamp)) return { revision, plan: null, changed: true };
  const schedule = speedSchedule(record.plan, record.info ?? {});
  if (!schedule) throw new TrimFailure('原变速设置无效，请重新核对。', 409);
  return { plan: schedule.plan, revision, changed: false };
}
export async function storeSpeed(
  id: string,
  user: string,
  ref: string,
  info: TrimInfo,
  previous: unknown,
  input: unknown,
): Promise<SpeedSnapshot> {
  const result = speedSchedule(input, info);
  if (!result) throw new TrimFailure('速度点有误，单段至少四帧，变速后最长两分钟。', 400);
  const { frames, rate, sound, stamp } = info;
  const driver = getDbDriver();
  return driver.transaction(async (tx) => {
    const lock = driver.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const project = await tx.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?' + lock, [id]);
    if (
      !project ||
      (project.user_id !== user &&
        !(await tx.get(
          "SELECT 1 FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'" + lock,
          [id, user],
        )))
    )
      throw new TrimFailure('编辑权限已变化。', 403);
    const existing = await read(id, ref, tx, lock);
    if ((existing?.revision ?? '') !== previous)
      throw new TrimFailure('变速设置已由其他人修改，请刷新后核对。', 409);
    const data = {
      source: mediaKey(ref, stamp),
      info: { frames, rate, sound },
      plan: result.plan,
      revision: randomUUID(),
    };
    const key = identity(id, ref);
    if (existing) {
      const updated = await tx.run(
        'UPDATE project_assets SET data=?,updated_at=?,version=version+1 WHERE project_id=? AND id=? AND type=?',
        [JSON.stringify(data), new Date().toISOString(), id, key, kind],
      );
      if (updated.changes !== 1) throw new TrimFailure('速度设置保存冲突。', 409);
    } else {
      await createAsset({ id: key, projectId: id, type: kind, name: '镜内变速', data }, tx);
    }
    return { plan: data.plan, revision: data.revision, changed: false };
  });
}
