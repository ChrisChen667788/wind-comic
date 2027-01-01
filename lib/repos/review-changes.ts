import { getDbDriver } from '../db-driver';
import { projectTextFilter } from '../project-handoff';
import { reviewTime, type ChangeEntry } from '../review-changes';

export class ChangeLimit extends Error {}
const max = 5000;
type Note = {
  shot_number: number;
  review_state: 'open' | 'returned' | 'submitted';
  seconds: string;
  ordinal: string;
  version: string;
  request_text: string;
  reason: string | null;
  assignee: string | null;
};
type Thread = { target_type: string; target_id: string; content: string };
export async function listReviewChanges(project: string, discussions: boolean) {
  const db = getDbDriver();
  // Extract only the review fields. Large frame images and candidate snapshots stay in storage.
  const json = (field: string, key: string) =>
    db.dialect === 'postgres'
      ? field + "::jsonb #>> '{" + key.replace('.', ',') + "}'"
      : 'json_extract(' + field + ", '$." + key + "')";
  const notes = await db.query<Note>(
    `SELECT shot_number,review_state,
  ${json('snapshot', 'frame.seconds')} AS seconds,${json('snapshot', 'frame.ordinal')} AS ordinal,
  ${json('snapshot', 'frame.version')} AS version,${json('snapshot', 'request')} AS request_text,
  ${json('review_data', 'reason')} AS reason,${json('review_data', 'assignee')} AS assignee
  FROM project_frame_notes WHERE project_id=? AND review_state IN ('open','returned','submitted')
  ORDER BY created_at,id LIMIT 5001`,
    [project],
  );
  if (notes.length > max) throw new ChangeLimit();
  const staff = await db.query<{ user_id: string; seat: string }>(
    `SELECT user_id,'owner' AS seat FROM projects WHERE id=?
  UNION ALL SELECT user_id,'editor' AS seat FROM project_collaborators WHERE project_id=? AND role='editor'`,
    [project, project],
  );
  const safe = projectTextFilter(() => {});
  const text = (raw: string | null) => {
    if (!raw) return '';
    const cleaned = safe(raw, 2000)
      .normalize('NFKC')
      .replace(/[\p{Cf}\p{Cc}]/gu, ' ')
      .trim();
    if (
      !cleaned ||
      /@|(?:\+?\d[ .()-]*){7,}|(?:微信|账号|邮箱|手机号|电话|联系我|wechat|wxid|telegram|discord|user[_ ]?id)/iu.test(
        cleaned,
      ) ||
      staff.some((m) => m.user_id.length >= 5 && cleaned.includes(m.user_id))
    )
      return '〔隐藏可能含私人信息的内容〕';
    return cleaned;
  };
  const rows: ChangeEntry[] = notes.map((n) => {
    const role = staff.find((m) => m.user_id === n.assignee)?.seat;
    const ms = Math.round(Number(n.seconds) * 1000);
    if (
      n.seconds == null ||
      !Number.isSafeInteger(ms) ||
      ms < 0 ||
      n.ordinal == null ||
      !Number.isSafeInteger(Number(n.ordinal))
    )
      throw new Error('Invalid frame');
    return {
      shot: n.shot_number,
      time: reviewTime(ms),
      frame: Number(n.ordinal),
      version: Number(n.version),
      source: '逐帧批注',
      stage: n.review_state,
      role: !n.assignee
        ? 'unassigned'
        : role === 'owner'
          ? 'owner'
          : role === 'editor'
            ? 'editor'
            : 'departed',
      request: text(n.request_text),
      reason: text(n.reason),
    };
  });
  if (discussions) {
    const comments = await db.query<Thread>(
      `SELECT target_type,target_id,content FROM comments
   WHERE project_id=? AND deleted_at IS NULL AND target_type IN ('shot','storyboard','project')
   ORDER BY created_at,id LIMIT 5001`,
      [project],
    );
    if (comments.length > max) throw new ChangeLimit();
    for (const thread of comments) {
      const isProject = thread.target_type === 'project';
      const suffix = thread.target_id.slice(project.length + 1);
      if (
        isProject
          ? thread.target_id !== project
          : !thread.target_id.startsWith(project + ':') || !/^\d{1,9}$/.test(suffix) || Number(suffix) < 1
      )
        continue;
      rows.push({
        shot: isProject ? null : Number(suffix),
        frame: null,
        version: null,
        time: '',
        stage: 'discussion',
        role: 'unassigned',
        source: isProject ? '项目评论' : thread.target_type === 'shot' ? '镜头评论' : '分镜评论',
        request: text(thread.content),
        reason: '',
      });
    }
  }
  if (rows.length > max) throw new ChangeLimit();
  return rows.sort(
    (a, b) =>
      (a.shot ?? Infinity) - (b.shot ?? Infinity) ||
      ((a.time || '~') < (b.time || '~') ? -1 : (a.time || '~') > (b.time || '~') ? 1 : 0),
  );
}
