import { getDbDriver, type DbExecutor } from '../db-driver';
import { currentJobAccess } from './pipeline-job-repo';
import type { NotificationRow } from './notification-repo';

const preview = {
  done: '任务已完成，前往项目查看成果',
  failed: '任务异常，前往任务队列查看处理建议',
  review: '视频订单待核对，请先检查服务商回执和账单',
};
export type NoticeKind = keyof typeof preview;
export function validNoticeKind(kind: unknown): kind is NoticeKind {
  return typeof kind === 'string' && Object.hasOwn(preview, kind);
}
export async function setJobNotice(owner: string, kind: NoticeKind, enabled: boolean) {
  const db = getDbDriver();
  if (enabled)
    await db.run(
      `INSERT INTO job_notice_preferences (user_id,kind,enabled_at) VALUES (?,?,?)
 ON CONFLICT(user_id,kind) DO NOTHING`,
      [owner, kind, new Date().toISOString()],
    );
  else await db.run('DELETE FROM job_notice_preferences WHERE user_id=? AND kind=?', [owner, kind]);
}

// Project the current terminal attempt rather than writing a second copy of a project
// into a notification log. A retry, permission loss or opt-out must hide it on the next read.
const category = `CASE WHEN state='done' THEN 'done'
 WHEN step='video-review' OR (type='create' AND EXISTS (
   SELECT 1 FROM project_video_submissions v WHERE v.project_id=pipeline_jobs.project_id
   AND v.status IN ('sending','accepted','uncertain')
 )) THEN 'review' ELSE 'failed' END`;
const scope = `user_id=? AND state IN ('done','failed') ${currentJobAccess}
 AND EXISTS (SELECT 1 FROM job_notice_preferences pref
 WHERE pref.user_id=pipeline_jobs.user_id AND pref.kind=${category}
 AND pipeline_jobs.updated_at>=pref.enabled_at)`;
const key = `'job:'||id||':'||CAST(attempts AS TEXT)||':'||(${category})||':'||updated_at`;
export async function jobNotices(owner: string, unreadOnly: boolean, limit: number) {
  const db = getDbDriver();
  const preferences = await db.query<{ kind: NoticeKind }>(
    'SELECT kind FROM job_notice_preferences WHERE user_id=? ORDER BY kind',
    [owner],
  );
  const enabled = preferences.map((p) => p.kind).filter(validNoticeKind);
  if (!enabled.length) return { enabled, rows: [] as NotificationRow[], unread: 0 };
  const rows = await db.query<{
    key_id: string;
    category: NoticeKind;
    project_id: string;
    notice_read_at: string | null;
    updated_at: string;
    unread: number;
  }>(
    `SELECT ${key} AS key_id,${category} AS category,project_id,notice_read_at,updated_at,
   SUM(CASE WHEN notice_read_at IS NULL THEN 1 ELSE 0 END) OVER () AS unread
 FROM pipeline_jobs WHERE ${scope} ${unreadOnly ? 'AND notice_read_at IS NULL' : ''}
 ORDER BY updated_at DESC,id DESC LIMIT ?`,
    [owner, limit],
  );
  return {
    enabled,
    unread: Number(rows[0]?.unread ?? 0),
    rows: rows.map((row): NotificationRow => ({
      id: row.key_id,
      type: 'job_' + row.category,
      project_id: row.project_id,
      recipient_user_id: owner,
      source_user_id: '',
      source_user_name: '制作队列',
      preview: preview[row.category],
      comment_id: null,
      read_at: row.notice_read_at,
      created_at: row.updated_at,
    })),
  };
}
export async function readJobNotice(owner: string, id?: string, db: DbExecutor = getDbDriver()) {
  const write = await db.run(
    `UPDATE pipeline_jobs SET notice_read_at=?
 WHERE ${scope} AND notice_read_at IS NULL ${id === undefined ? '' : 'AND ' + key + '=?'}`,
    [new Date().toISOString(), owner, ...(id === undefined ? [] : [id])],
  );
  return write.changes;
}
