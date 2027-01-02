import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { createProject, deleteProjectCascade } from '@/lib/repos/project-repo';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { GET, PATCH } from '@/app/api/projects/[id]/locations/route';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});
async function fixture() {
  const owner = nanoid(),
    viewer = nanoid();
  actor.sub = owner;
  for (const uid of [owner, viewer])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  const { id } = await createProject({ userId: owner, title: '清晨山村' });
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(nanoid(), id, viewer, now());
  const root = mkdtempSync(join(tmpdir(), 'locations-'));
  dirs.push(root);
  const path = join(root, 'original.jpg');
  await sharp({ create: { width: 72, height: 36, channels: 3, background: '#338899' } })
    .withExif({ IFD0: { Artist: 'Private photographer' } })
    .jpeg()
    .toFile(path);
  await createAsset({
    projectId: id,
    type: 'scene',
    name: '桥头',
    mediaUrls: [serveFilePathUrl(path), 'https://example.invalid/scene.jpg'],
  });
  const [photo] = (await projectRights(id, 'public')).rows.filter((r) => r.slot === 1);
  const grant = (expires = '') => setRights(id, { ...photo, source: '馆藏编号一', scope: 'public', expires });
  expect(await grant()).toBe(200);
  const ctx = { params: Promise.resolve({ id }) },
    url = 'http://localhost/api/projects/' + id + '/locations';
  const read = (query = '') => GET(new Request(url + query), ctx);
  const save = (body: unknown) =>
    PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify(body) }), ctx);
  const list = await (await read()).json();
  const item = {
    name: '望月桥',
    aliases: ['月桥'],
    area: '青石镇',
    date: '2024-02-29',
    season: '春',
    pronunciation: 'wàng yuè qiáo',
    revision: 0,
    photo: list.photos[0],
  };
  return { item, read, save, list, path, owner, viewer, id };
}
import { GET as readSources, PATCH as saveSource } from '@/app/api/projects/[id]/historical-sources/route';
import { shotOrigins, setShotOrigin } from '@/lib/repos/shot-origins';
import { type EvidenceIndex } from '@/lib/historical-sources';
async function story() {
  const t = await fixture();
  expect((await t.save(t.item)).status).toBe(200);
  const url = 'http://localhost/api/projects/' + t.id + '/historical-sources';
  const ctx = { params: Promise.resolve({ id: t.id }) };
  const get = () => readSources(new Request(url), ctx);
  const read = async () => {
    const res = await get();
    expect(res.status).toBe(200);
    return (await res.json()) as EvidenceIndex;
  };
  const patch = (body: unknown) =>
    saveSource(new Request(url, { method: 'PATCH', body: JSON.stringify(body) }), ctx);
  const script = (narration: string) => ({
    shots: [
      { shotNumber: 1, narration },
      { shotNumber: 2, narration: '沿河向南' },
    ],
  });
  await createAsset({ projectId: t.id, type: 'script', name: '剧本', data: script('古桥建于明代') });
  await createAsset({ projectId: t.id, type: 'script', name: 'script-en', data: script('Translation') });
  await createAsset({
    projectId: t.id,
    type: 'storyboard',
    name: '古桥',
    shotNumber: 1,
    mediaUrls: [serveFilePathUrl(t.path)],
  });
  const origins = () => shotOrigins(t.id, t.owner, true);
  expect((await read()).targets.map((x) => x.kind)).toEqual(['line', 'line']);
  const [board] = (await origins()).entries;
  await setShotOrigin(t.id, t.owner, { ...board, origin: 'restored' });
  const { targets, places } = await read();
  expect(targets).toHaveLength(3);
  const line = targets.find((x) => x.kind === 'line' && x.shot === 1)!;
  const picture = targets.find((x) => x.kind === 'reconstruction')!;
  expect(line.label).toContain('古桥建于明代');
  const ref = {
    location: places[0].location,
    placeRevision: places[0].revision,
    era: '明代',
    source: '《青石镇地方志》',
    locator: '卷五 第八页',
    verified: false,
    target: line.binding,
    revision: 0,
  };
  const update = (value: unknown) =>
    db
      .prepare("UPDATE project_assets SET data=? WHERE project_id=? AND name='剧本'")
      .run(JSON.stringify(value), t.id);
  return { ...t, script, get, patch, read, origins, picture, line, ref, update };
}
import { GET as board, PATCH as decide } from '@/app/api/projects/[id]/documentary-review/route';
import type { ReviewBoard, ReviewRow } from '@/lib/documentary-review';
async function council() {
  const t = await story();
  const ctx = { params: Promise.resolve({ id: t.id }) },
    url = 'http://localhost/api/projects/' + t.id + '/documentary-review';
  t.update({ shots: [{ shotNumber: 1, narration: '古桥建于明代', dialogue: '来看这座桥。', duration: 3 }] });
  expect((await t.patch({ ...t.ref, verified: true })).status).toBe(200);
  const reviewers = [];
  for (const name of ['顾问', '后期', '景区']) {
    const uid = nanoid();
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'',?,'member',?)",
    ).run(uid, uid + '@example.invalid', name, now());
    db.prepare(
      "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'commenter',?)",
    ).run(nanoid(), t.id, uid, now());
    reviewers.push(uid);
  }
  const get = () => board(new Request(url), ctx);
  const read = async () => {
    const result = await get();
    expect(result.status).toBe(200);
    return (await result.json()) as ReviewBoard;
  };
  const act = (row: ReviewRow, action: string, seat = '', note = '') =>
    decide(new Request(url, { method: 'PATCH', body: JSON.stringify({ ...row, action, seat, note }) }), ctx);
  const data = await read();
  const one = async (type: string) => (await read()).rows.find((r) => r.type === type)!;
  return { ...t, ctx, read, act, data, one, reviewers, get };
}
it('三种分工单独指派与退回，不允许制片人代审，旧意见保留', async () => {
  const t = await council();
  expect(t.data.rows.map((r) => r.type).sort()).toEqual(['caption', 'fact', 'visual']);
  expect(JSON.stringify(t.data)).not.toMatch(/example.invalid|serve-file|original.jpg/);
  for (const [i, type] of ['fact', 'caption', 'visual'].entries()) {
    const row = await t.one(type);
    expect(row.ready).toBe(true);
    const seat = t.data.people.find((p) => p.label.startsWith(['顾问', '后期', '景区'][i]))!.seat;
    expect((await t.act(row, 'assign', seat)).status).toBe(200);
    const assigned = await t.one(type);
    expect((await t.act(assigned, 'pass')).status).toBe(403);
    actor.sub = t.reviewers[i];
    expect((await t.one(type)).mine).toBe(true);
    expect((await t.act(assigned, 'assign', seat)).status).toBe(403);
    expect((await t.act(assigned, 'return')).status).toBe(400);
    expect(
      (await t.act(assigned, i === 1 ? 'return' : 'pass', '', i === 1 ? '桥名有误' : '资料一致')).status,
    ).toBe(200);
    actor.sub = t.owner;
  }
  const final = await t.read();
  expect(final.rows.filter((x) => x.state === 'pass')).toHaveLength(2);
  expect(final.returns).toHaveLength(1);
  expect(final.returns[0]).toMatchObject({ shot: 1, type: 'caption', note: '桥名有误' });
  t.update({ shots: [{ shotNumber: 1, narration: '古桥建于明代', dialogue: '改字幕', duration: 3 }] });
  const latest = await t.one('caption');
  expect(latest.state).toBe('stale');
  expect((await t.one('fact')).state).toBe('pass');
  expect((await t.act(latest, 'assign', t.data.people[0].seat)).status).toBe(200);
  expect((await t.read()).returns[0].note).toBe('桥名有误');
});
it('撤销成员再加入不继承席位，未核实来源和旧版意见不通过', async () => {
  const t = await council();
  const seat = t.data.people.find((p) => p.label.startsWith('顾问'))!.seat;
  const fact = await t.one('fact');
  expect((await t.act(fact, 'assign', seat)).status).toBe(200);
  const prior = await t.one('fact');
  const uid = t.reviewers[0];
  db.prepare('DELETE FROM project_collaborators WHERE project_id=? AND user_id=?').run(t.id, uid);
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'commenter',?)",
  ).run(nanoid(), t.id, uid, now());
  actor.sub = uid;
  expect((await t.one('fact')).state).toBe('stale');
  expect((await t.act(prior, 'pass')).status).toBe(403);
  actor.sub = t.owner;
  t.update(t.script('桥梁年代待核'));
  expect((await t.one('fact')).state).toBe('missing');
  expect((await t.act(prior, 'assign', t.data.people[0].seat)).status).toBe(409);
  actor.sub = t.viewer;
  expect((await t.get()).status).toBe(403);
});
it('跨项目、并发写保护，删除后清除责任记录', async () => {
  const t = await council(),
    other = await council();
  const row = t.data.rows[0];
  expect((await other.act(row, 'assign', other.data.people[0].seat)).status).toBe(409);
  actor.sub = t.owner;
  const assign = () => t.act(row, 'assign', t.data.people[0].seat);
  expect((await Promise.all([assign(), assign()])).map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await deleteProjectCascade(t.id, t.owner)).toBe(true);
  expect(db.prepare('SELECT * FROM project_documentary_reviews WHERE project_id=?').all(t.id)).toHaveLength(
    0,
  );
});
