import type { Locale } from '../i18n';
import { dashboardLabels } from '../dashboard-labels';
import { getDbDriver } from '../db-driver';
import { projectSeat } from '../project-share';
import { pickScriptAsset } from '../script-asset';
import { matchQuery, type SearchPage, type SearchHit } from '../workbench-find';
import { shotNumbers, workHref } from '../work-positions';
import { listPipelineJobs } from './pipeline-job-repo';
type Project = { id: string; title: string; episode_number: number | null; script_data: string | null };
type Entry = { id: string; project_id: string; name: string; type: string; data: string | null };
const parse = (raw: string | null) => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
const label = (name: string, defaultText: string) => {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    /(?:https?:|data:|file:|[\\/@]|bearer\s|\btoken=)/i.test(name)
  )
    return defaultText;
  return name
    .replace(/[\u0000-\u001F]/g, ' ')
    .trim()
    .slice(0, 72);
};
const jobLabels = { running: '进行中', failed: '失败', queued: '排队中', done: '已完成' };
export async function searchWorkbench(
  user: string,
  q: string,
  offset: number,
  locale: Locale = 'zh-CN',
): Promise<SearchPage> {
  const t = dashboardLabels(locale);
  const context = (p: Project) =>
    [
      label(p.title, t('未命名项目')),
      p.episode_number == null ? '' : t('第 {0} 集', String(p.episode_number)),
    ]
      .filter(Boolean)
      .join(' · ');

  const db = getDbDriver(),
    match = matchQuery(q);
  const items: SearchHit[] = [];
  const size = 12;
  const projects = await db.query<Project>(
    `SELECT p.id,p.title,p.episode_number,p.script_data FROM projects p
  WHERE p.status<>'archived' AND (p.user_id=? OR EXISTS(SELECT 1 FROM project_collaborators c
  WHERE c.project_id=p.id AND c.user_id=? AND c.role IN ('viewer','editor','commenter')))
  ORDER BY p.updated_at DESC,p.id LIMIT ? OFFSET ?`,
    [user, user, size + 1, offset],
  );
  const page = projects.slice(0, size);
  let limited = false;
  // Match the queue page's owner and current-access filters. No payload, error text or prompts in responses.
  if (offset === 0) {
    const jobs = await listPipelineJobs({ userId: user, currentAccessOnly: true, limit: 50 });
    const ids = [...new Set(jobs.map((j) => j.projectId))];
    if (ids.length) {
      const rows = await db.query<Project>(
        `SELECT id,title,episode_number FROM projects WHERE status<>'archived' AND id IN (${ids.map(() => '?').join(',')})`,
        ids,
      );
      const map = new Map(rows.map((p) => [p.id, p]));
      for (const job of jobs) {
        const p = map.get(job.projectId);
        if (!p || !Object.hasOwn(jobLabels, job.state)) continue;
        const title = t('任务') + ' · ' + t(jobLabels[job.state]) + ' · ' + job.id;
        if (!match(title, context(p), 'task job', job.state)) continue;
        const seat = await projectSeat(p.id, user);
        if (seat !== 'owner' && seat !== 'editor') continue;
        items.push({
          kind: 'task',
          label: title,
          context: context(p),
          href: '/dashboard/jobs#job-' + encodeURIComponent(job.id),
        });
      }
    }
  }
  const entries = page.length
    ? await db.query<Entry>(
        `SELECT id,project_id,type,name,CASE WHEN type='script' THEN data ELSE NULL END AS data
 FROM project_assets WHERE type IN ('script','character') AND project_id IN (${page.map(() => '?').join(',')}) ORDER BY project_id,shot_number,id`,
        page.map((v) => v.id),
      )
    : [];
  for (const p of page) {
    const list = entries.filter((e) => e.project_id === p.id);
    const project =
      context(p) +
      (page.some((row) => row.id !== p.id && context(row) === context(p)) ? ' · ' + p.id.slice(-6) : '');
    const hits: SearchHit[] = [];
    if (match(project, '项目 project', t('我的项目')))
      hits.push({
        kind: 'project',
        label: label(p.title, t('未命名项目')),
        context: project + ' · ' + p.id.slice(-6),
        href: workHref(p.id, null),
      });
    const cast = list.filter((e) => e.type === 'character');
    const counts = new Map<string, number>(),
      seen = new Map<string, number>();
    for (const c of cast) {
      const name = label(c.name, t('角色'));
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const c of cast) {
      const name = label(c.name, t('角色'));
      const order = (seen.get(name) ?? 0) + 1;
      seen.set(name, order);
      if (match(name, t('角色'), '角色 character', project))
        hits.push({
          kind: 'character',
          label: name,
          context:
            project + ' · ' + t('角色') + (counts.get(name)! > 1 ? ' ' + order + '/' + counts.get(name) : ''),
          href: workHref(p.id, null) + '#cast-' + encodeURIComponent(c.id),
        });
    }
    const primary = pickScriptAsset(list.filter((a) => a.type === 'script')).row;
    const main = parse(primary?.data ?? null)?.shots;
    const shots = Array.isArray(main) && main.length ? main : parse(p.script_data)?.shots;
    const numbers = shotNumbers(shots);
    for (const [i, n] of numbers.entries()) {
      const s = shots[i];
      const title = t('镜头') + ' ' + n;
      // The main script is searchable, never echo a dialogue line or private scene description.
      if (
        match(
          title,
          '镜头' + n,
          project,
          'shot',
          s?.sceneDescription,
          s?.dialogue,
          s?.action,
          s?.narration,
          s?.title,
        )
      )
        hits.push({ kind: 'shot', label: title, context: project, href: workHref(p.id, n) });
      if (hits.length > 40) break;
    }
    if (hits.length && (await projectSeat(p.id, user))) {
      limited ||= hits.length > 40;
      items.push(...hits.slice(0, 40));
    }
  }
  return { items, next: projects.length > size ? offset + size : null, limited };
}
