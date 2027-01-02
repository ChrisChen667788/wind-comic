import { it, expect, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { createProject } from '@/lib/repos/project-repo';
import { enqueuePipelineJob } from '@/lib/repos/pipeline-job-repo';
import { searchWorkbench } from '@/lib/repos/workbench-find';
import { POST } from '@/app/api/workbench/find/route';
import { matchQuery, shortcuts } from '@/lib/workbench-find';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
async function setup() {
  const owner = nanoid(),
    other = nanoid();
  for (const uid of [owner, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  actor.sub = owner;
  const { id } = await createProject({ userId: owner, title: '望月桥' });
  db.prepare('UPDATE projects SET episode_number=8 WHERE id=?').run(id);
  const member = () =>
    db
      .prepare(
        "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
      )
      .run(nanoid(), id, other, now());
  const job = await enqueuePipelineJob({
    type: 'create',
    userId: owner,
    projectId: id,
    payload: { idea: '不要展示的私密想法' },
  });
  const api = (q: string, offset = 0) =>
    POST(
      new Request('http://localhost/api/workbench/find', {
        method: 'POST',
        body: JSON.stringify({ q, offset }),
      }),
    );
  const search = async (q: string) => {
    const res = await api(q);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    return (await res.json()).items;
  };
  return { id, owner, other, member, job, api, search };
}
it('按主稿的内容及全角镜号查找，不展示台词和译文，排除翻译稿', async () => {
  const t = await setup();
  await createAsset({
    projectId: t.id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 4, dialogue: '向北三十步' }] },
  });
  await createAsset({
    projectId: t.id,
    type: 'script',
    name: 'script-en',
    data: { shots: [{ shotNumber: 12, dialogue: 'otherlanguage' }] },
  });
  const rows = await t.search('望月 镜头４ 向北');
  expect(rows).toHaveLength(1);
  expect(rows[0].context).toContain('第 8 集');
  expect(rows[0].href).toBe('/projects/' + t.id + '#series-shot-4');
  expect(JSON.stringify(rows)).not.toContain('向北');
  expect(await t.search('otherlanguage')).toEqual([]);
  expect(await t.search('镜头１２')).toEqual([]);
});
it('同名角色按项目、集、资产区分，撤权立即消失', async () => {
  const t = await setup();
  for (let i = 0; i < 2; i++)
    await createAsset({ projectId: t.id, type: 'character', name: '张老师', data: { prompt: '不要展示' } });
  const a = await t.search('张老师');
  expect(a).toHaveLength(2);
  expect(a[0].context).not.toEqual(a[1].context);
  expect(a[0].context).toContain('角色 1/2');
  for (const [locale, expected] of [
    ['en', 'Episode 8'],
    ['ru', 'Серия 8'],
    ['ja', '第8話'],
    ['zh-TW', '第 8 集'],
    ['ko', '8화'],
  ] as const) {
    const translated = await searchWorkbench(t.owner, '张老师', 0, locale);
    expect(translated.items[0].context).toContain(expected);
    expect(translated.items[0].label).toBe('张老师');
  }
  expect(a[0].href).toContain('#cast-');
  expect(JSON.stringify(a)).not.toContain('不要展示');
  actor.sub = t.other;
  expect(await t.search('望月桥')).toEqual([]);
  t.member();
  expect(await t.search('张老师')).toHaveLength(2);
  expect(await t.search('任务')).toEqual([]);
  db.prepare('DELETE FROM project_collaborators WHERE project_id=?').run(t.id);
  expect(await t.search('张老师')).toEqual([]);
});
it('任务仅返回本人仍有权限的队列记录，不泄漏提示词，也不发起重试', async () => {
  const t = await setup();
  const rows = await t.search('queued');
  expect(rows).toHaveLength(1);
  expect(rows[0].href).toBe('/dashboard/jobs#job-' + t.job.id);
  expect(JSON.stringify(rows)).not.toMatch(/私密|payload|lastError|attempts/);
  expect(await t.search('私密')).toEqual([]);
  expect(db.prepare('SELECT state,attempts FROM pipeline_jobs WHERE id=?').get(t.job.id)).toEqual({
    state: 'queued',
    attempts: 0,
  });
});
it('翻页仍隔离账号，空查询、过长、非法页码、未登录均拒绝', async () => {
  const t = await setup();
  for (let i = 0; i < 12; i++) await createProject({ userId: t.owner, title: '望月桥' });
  const first = await searchWorkbench(t.owner, '项目', 0),
    last = await searchWorkbench(t.owner, '项目', 12);
  expect(first.next).toBe(12);
  expect(last.next).toBeNull();
  expect(last.items).toHaveLength(1);
  expect(new Set([...first.items, ...last.items].map((i) => i.href)).size).toBe(13);
  expect((await t.api(' ')).status).toBe(400);
  expect((await t.api('a'.repeat(97))).status).toBe(400);
  expect((await t.api('项目', 1)).status).toBe(400);
  actor.sub = '';
  expect((await t.api('项目')).status).toBe(401);
});
it('常用操作只打开页面，键盘查询支持多词与大小写', () => {
  expect(matchQuery('SHOT ０２')('shot 02')).toBe(true);
  for (const [, dest] of shortcuts)
    expect(dest).toMatch(/^\/dashboard\/(projects|create|assets|characters|jobs)$/);
});
