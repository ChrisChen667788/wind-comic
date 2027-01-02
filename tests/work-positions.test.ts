import { it, expect, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { createProject, deleteProjectCascade } from '@/lib/repos/project-repo';
import { GET, PUT } from '@/app/api/workbench/continue/route';
import { recentPositions, rememberPosition } from '@/lib/repos/work-positions';
import { workProgress, workHref, shotNumbers, nextAction } from '@/lib/work-positions';
import type { BoardCheck } from '@/lib/board-lock';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
const url = 'http://localhost/api/workbench/continue';
async function setup() {
  const owner = nanoid(),
    viewer = nanoid();
  actor.sub = owner;
  for (const uid of [owner, viewer])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  const { id } = await createProject({ userId: owner, title: '春天' });
  db.prepare('UPDATE projects SET episode_number=7 WHERE id=?').run(id);
  const join = () =>
    db
      .prepare(
        "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
      )
      .run(nanoid(), id, viewer, now());
  join();
  const asset = await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 8, dialogue: '私有台词' }, { shotNumber: 2 }] },
  });
  await createAsset({
    projectId: id,
    type: 'script',
    name: 'script-en',
    data: { shots: [{ shotNumber: 9 }] },
  });
  const save = (shot: number, account = actor.sub) =>
    PUT(new Request(url, { method: 'PUT', body: JSON.stringify({ account, project: id, shot }) }));
  const read = async () => {
    const res = await GET(new Request(url));
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(res.status).toBe(200);
    return (await res.json()).items;
  };
  return { owner, viewer, id, join, save, read, asset };
}
it('重新登录返回原剧集镜头，账号独立，不改项目时间，不带台词或参与者身份', async () => {
  const t = await setup();
  const stamp = () => db.prepare('SELECT updated_at,status FROM projects WHERE id=?').get(t.id);
  const before = stamp();
  expect(await t.read()).toEqual([]);
  expect((await t.save(2)).status).toBe(200);
  actor.sub = t.viewer;
  expect(await t.read()).toEqual([]);
  expect((await t.save(8, t.owner)).status).toBe(403);
  expect((await t.save(8)).status).toBe(200);
  expect((await t.read())[0]).toMatchObject({ shot: 8, editable: false });
  actor.sub = '';
  expect((await GET(new Request(url))).status).toBe(401);
  expect((await t.save(2)).status).toBe(401);
  actor.sub = t.owner;
  const cards = await t.read();
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({
    episode: 7,
    shot: 2,
    total: 2,
    next: 2,
    remaining: 2,
    action: 'board',
    editable: true,
  });
  expect(JSON.stringify(cards)).not.toContain('私有台词');
  expect(JSON.stringify(cards)).not.toContain(t.owner);
  expect(stamp()).toEqual(before);
});
it('拒绝错镜、翻译稿、无权账号和已撤销成员，重新入组不继承位置', async () => {
  const t = await setup();
  expect((await t.save(-1)).status).toBe(400);
  expect((await t.save(9)).status).toBe(409);
  actor.sub = t.viewer;
  expect((await t.save(8)).status).toBe(200);
  db.prepare('DELETE FROM project_collaborators WHERE project_id=?').run(t.id);
  expect((await t.save(8)).status).toBe(403);
  expect(await t.read()).toEqual([]);
  t.join();
  expect(await t.read()).toEqual([]);
  expect((await t.save(2)).status).toBe(200);
  expect(await deleteProjectCascade(t.id, t.owner)).toBe(true);
  expect(db.prepare('SELECT * FROM project_work_positions WHERE project_id=?').all(t.id)).toHaveLength(0);
});
it('旧镜头删除后按主稿顺序找到待完成镜头，归档后隐藏', async () => {
  const t = await setup();
  expect((await t.save(2)).status).toBe(200);
  db.prepare("UPDATE project_assets SET data=? WHERE project_id=? AND name='剧本'").run(
    JSON.stringify({ shots: [{ shotNumber: 11 }, { shotNumber: 5 }] }),
    t.id,
  );
  expect((await t.read())[0]).toMatchObject({ shot: 11, removed: true, next: 11, total: 2 });
  db.prepare("UPDATE projects SET status='archived' WHERE id=?").run(t.id);
  expect(await t.read()).toEqual([]);
  expect((await t.save(11)).status).toBe(409);
});
it('最近三个项目按个人访问排序，同名项目与镜号不合并', async () => {
  const t = await setup();
  for (let i = 0; i < 4; i++) {
    const { id } = await createProject({ userId: t.owner, title: '同名片' });
    db.prepare('UPDATE projects SET episode_number=?,script_data=? WHERE id=?').run(
      i + 1,
      JSON.stringify({ shots: [{ shotNumber: 3 }] }),
      id,
    );
    expect(await rememberPosition(t.owner, id, 3)).toBe(true);
    db.prepare('UPDATE project_work_positions SET visited_at=? WHERE project_id=?').run(
      '2020-01-0' + (i + 1),
      id,
    );
  }
  expect((await recentPositions(t.owner)).map((v) => v.episode)).toEqual([4, 3, 2]);
});
it('只把当前锁定且有通过审核的可用视频计算为完成', () => {
  const row: BoardCheck = {
    number: 3,
    version: 1,
    board: 'a',
    state: 'locked',
    revision: 'rev',
    videos: [{ id: 'video', reviewed: true }],
  };
  expect(nextAction(row)).toBe('done');
  expect(nextAction({ ...row, state: 'changed' })).toBe('check');
  expect(nextAction({ ...row, state: 'open' })).toBe('lock');
  expect(nextAction({ ...row, videos: [{ id: 'v', reviewed: true, blocked: 'placeholder' }] })).toBe('video');
  expect(nextAction({ ...row, videos: [{ id: 'v', reviewed: false }] })).toBe('review');
  expect(workProgress([3, 4], [row], 3)).toMatchObject({ shot: 3, remaining: 1, next: 4, action: 'board' });
  expect(shotNumbers([{ shotNumber: 2 }, { shotNumber: 2 }])).toEqual([]);
  expect(workHref('a/b', 3)).toBe('/projects/a%2Fb#series-shot-3');
});
