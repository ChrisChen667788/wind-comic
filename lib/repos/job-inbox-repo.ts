import { jobRecovery, recoveryLabel } from '../job-recovery';
import { getDbDriver } from '../db-driver';
import type { InboxChange, InboxHandler, InboxItem } from '../job-inbox';

// The same owner and current-state checks apply to list and update. Acknowledging a
// message never settles an upstream task or requeues the pipeline.
const source = `
 SELECT 'job/'||j.id AS item_id,p.id AS project_id,p.title,p.episode_number,
   j.type,j.step,j.updated_at,CAST(j.attempts AS TEXT)||'/'||j.updated_at AS event_version,
   CASE WHEN j.type='voice-retake' THEN j.payload ELSE '' END AS batch,
   NULL AS shot_number,j.last_error AS error_text
 FROM projects p JOIN pipeline_jobs j ON j.project_id=p.id AND j.user_id=p.user_id
 WHERE p.user_id=? AND j.state='failed'
 UNION ALL
 SELECT 'video/'||v.id,p.id,p.title,p.episode_number,'receipt','video',v.updated_at,
   v.status||'/'||v.updated_at,'',v.shot_number,''
 FROM projects p JOIN project_video_submissions v ON v.project_id=p.id
 WHERE p.user_id=? AND (v.status='uncertain' OR (v.status IN ('accepted','sending') AND v.updated_at<?))`;
const params = (owner: string) => [owner, owner, new Date(Date.now() - 30 * 60_000).toISOString()];
const stages = new Map(
  Object.entries({
    director: '导演分析',
    styleBible: '风格设定',
    writer: '剧本',
    design: '角色与场景',
    storyboardPlan: '分镜规划',
    storyboardRender: '分镜渲染',
    video: '镜头视频',
    editor: '剪辑合成',
    review: '制片审核',
    finalize: '收尾',
  }),
);
type Row = {
  item_id: string;
  project_id: string;
  title: string;
  episode_number: number | null;
  type: string;
  step: string;
  event_version: string;
  updated_at: string;
  batch: string;
  shot_number: number | null;
  error_text: string | null;
  is_read: number | null;
  handler: string | null;
  revision: number | null;
};
function shotList(row: Row) {
  if (row.shot_number && row.shot_number > 0) return [row.shot_number];
  if (!row.batch) return [];
  try {
    const shots = JSON.parse(row.batch).shots;
    if (Array.isArray(shots))
      return Array.from(
        new Set<number>(
          shots
            .slice(0, 30)
            .map((s) => s?.shotNumber)
            .filter((n) => Number.isSafeInteger(n) && n > 0),
        ),
      );
  } catch {
    /* Older whole-project tasks may not carry a shot list. */
  }
  return [];
}
export async function listInbox(owner: string, offset = 0) {
  const db = getDbDriver();
  const rows = await db.query<Row>(
    `SELECT s.*,i.is_read,i.handler,i.revision FROM (${source}) s
 LEFT JOIN project_job_inbox i ON i.user_id=? AND i.project_id=s.project_id AND i.item_id=s.item_id AND i.event_version=s.event_version
 ORDER BY s.updated_at DESC,s.item_id LIMIT 101 OFFSET ?`,
    [...params(owner), owner, offset],
  );
  const ids = [...new Set(rows.slice(0, 100).map((r) => r.project_id))];
  const editors = ids.length
    ? await db.query<{ project_id: string; id: string; name: string; user_id: string }>(
        `
 SELECT c.project_id,c.id,u.name,c.user_id FROM project_collaborators c
 JOIN projects p ON p.id=c.project_id JOIN users u ON u.id=c.user_id
 WHERE p.user_id=? AND c.role='editor' AND c.project_id IN (${ids.map(() => '?').join(',')})
 ORDER BY c.joined_at,c.id`,
        [owner, ...ids],
      )
    : [];
  // Membership keys are project-specific. Use page-local labels to group one
  // editor across projects without returning account identifiers or addresses.
  const people = new Map<string, string>();
  const byProject = new Map<string, InboxHandler[]>();
  for (const editor of editors) {
    if (!people.has(editor.user_id)) people.set(editor.user_id, 'editor-' + (people.size + 1));
    const choices = byProject.get(editor.project_id) ?? [];
    const name = editor.name?.trim();
    choices.push({
      id: editor.id,
      group: people.get(editor.user_id)!,
      name: name && !name.includes('@') ? name.slice(0, 48) : '编辑 ' + (choices.length + 1),
    });
    byProject.set(editor.project_id, choices);
  }
  const items: InboxItem[] = rows.slice(0, 100).map((r) => {
    const choices: InboxHandler[] = [
      { id: 'self', name: '我', group: 'self' },
      ...(byProject.get(r.project_id) ?? []),
    ];
    const review = r.item_id.startsWith('video/');
    return {
      id: r.item_id,
      ...(!review && { reason: recoveryLabel[jobRecovery(r.error_text ?? '', r.updated_at).kind] }),
      projectId: r.project_id,
      title: r.title,
      episode: r.episode_number,
      shots: shotList(r),
      kind: review ? 'review' : 'failed',
      stage: review
        ? '视频回执'
        : r.type === 'voice-retake'
          ? '配音重录'
          : r.type === 'pull-sheet'
            ? '拉片'
            : stages.get(r.step) || '整片制作',
      updated: r.updated_at,
      version: r.event_version,
      read: r.is_read === 1,
      handler: choices.find((c) => c.id === r.handler)?.id || '',
      revision: r.revision ?? 0,
      choices,
    };
  });
  return { items, more: rows.length > 100 };
}

export async function saveInbox(owner: string, v: InboxChange) {
  // The revision check also protects the first insert from two stale browser tabs.
  const result = await getDbDriver().run(
    `INSERT INTO project_job_inbox
 (user_id,project_id,item_id,event_version,is_read,handler,revision)
 SELECT ?,s.project_id,s.item_id,s.event_version,?,?,1 FROM (${source}) s
 WHERE s.project_id=? AND s.item_id=? AND s.event_version=?
 AND (? IN ('','self') OR EXISTS (SELECT 1 FROM project_collaborators c
   WHERE c.project_id=s.project_id AND c.role='editor' AND c.id=?))
 AND (?=0 OR EXISTS (SELECT 1 FROM project_job_inbox prior WHERE prior.user_id=? AND prior.project_id=s.project_id AND prior.item_id=s.item_id AND prior.event_version=s.event_version AND prior.revision=?))
 ON CONFLICT(user_id,project_id,item_id,event_version) DO UPDATE SET is_read=excluded.is_read,handler=excluded.handler,revision=project_job_inbox.revision+1
 WHERE project_job_inbox.revision=?`,
    [
      owner,
      v.read ? 1 : 0,
      v.handler,
      ...params(owner),
      v.projectId,
      v.id,
      v.version,
      v.handler,
      v.handler,
      v.revision,
      owner,
      v.revision,
      v.revision,
    ],
  );
  return result.changes === 1;
}
