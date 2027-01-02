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

import { GET as preview, POST as download } from '@/app/api/projects/[id]/documentary-archive/route';
import { type PublicDossier, timecode } from '@/lib/documentary-archive';
import { archiveHtml } from '@/lib/repos/documentary-archive';
import { filmingPermits, setPermit } from '@/lib/repos/filming-permits';
async function external() {
  const t = await council();
  const url = 'http://localhost/api/projects/' + t.id + '/documentary-archive';
  const show = () => preview(new Request(url), t.ctx);
  const inspect = async () => {
    const response = await show();
    expect(response.status).toBe(200);
    return (await response.json()) as { report: PublicDossier; stamp: string };
  };
  const save = (stamp: string) =>
    download(new Request(url, { method: 'POST', body: JSON.stringify({ stamp }) }), t.ctx);
  return { ...t, inspect, show, save };
}
it('按镜头时间导出匿名来源、审核和展示说明，退回不泄露审核人或原始意见', async () => {
  const t = await external();
  const seat = t.data.people[0].seat;
  expect((await t.act(await t.one('fact'), 'assign', seat)).status).toBe(200);
  expect((await t.act(await t.one('fact'), 'return', '', '联络小陈核对西侧入口')).status).toBe(200);
  const { report, stamp } = await t.inspect();
  expect(report.attention).toBe(3);
  expect(report.rows.every((r) => r.start === 0 && r.end === 3000)).toBe(true);
  const res = await t.save(stamp);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(res.headers.get('content-disposition')).toContain('attachment;');
  const html = await res.text();
  for (const token of ['历史复原', '旁白史料', '退回记录 r2', '字幕轨', '00:00:03.000', '暂不展示'])
    expect(html).toContain(token);
  for (const secret of [
    t.id,
    t.owner,
    t.item.name,
    seat,
    stamp,
    t.path,
    '联络小陈',
    '青石镇',
    '古桥',
    '这座桥',
    'example.invalid',
    'serve-file',
    '<script',
    'http:',
    'https:',
  ]) {
    expect(html).not.toContain(secret);
    expect(JSON.stringify(report)).not.toContain(secret);
  }
});
it('非制片人不能查看或下载，已预览的令牌也不能用', async () => {
  const t = await external();
  const { stamp } = await t.inspect();
  expect((await t.save('')).status).toBe(400);
  for (const who of [t.viewer, ...t.reviewers]) {
    actor.sub = who;
    expect((await t.show()).status).toBe(403);
    expect((await t.save(stamp)).status).toBe(403);
  }
});
it('复核后再导出，时间修改或审核修改均拦截，未定位来源保留', async () => {
  const t = await external();
  const { stamp } = await t.inspect();
  expect((await t.act(await t.one('caption'), 'assign', t.data.people[0].seat)).status).toBe(200);
  expect((await t.save(stamp)).status).toBe(409);
  const before = await t.inspect();
  t.update({
    shots: [
      { shotNumber: 9, duration: 2.125 },
      { shotNumber: 1, duration: 3.75, dialogue: '一' },
    ],
  });
  expect((await t.save(before.stamp)).status).toBe(409);
  const { report } = await t.inspect();
  expect(report.rows[0]).toMatchObject({ shot: 9, start: 0, end: 2125, check: true, source: '无对应画面' });
  expect(report.rows.find((r) => r.source.includes('分镜'))).toMatchObject({
    shot: 1,
    start: 2125,
    end: 5875,
  });
  t.update({ shots: [{ shotNumber: 9 }] });
  expect((await t.inspect()).report.rows.find((r) => r.source.includes('分镜'))).toMatchObject({
    start: null,
    end: null,
    check: true,
  });
  t.update({ shots: [{ shotNumber: 9, duration: -1 }] });
  expect((await t.show()).status).toBe(409);
});
it('同一文件不同附件不能借用许可，批准后仍须核对用途与拍摄许可', async () => {
  const t = await external();
  const visual = () => t.one('visual');
  expect((await t.act(await visual(), 'assign', t.data.people[0].seat)).status).toBe(200);
  expect((await t.act(await visual(), 'pass')).status).toBe(200);
  const entry = async () => (await t.inspect()).report.rows.find((r) => r.source.includes('分镜'))!;
  expect((await entry()).check).toBe(true);
  const photo = async () => (await filmingPermits(t.id, 'public', false)).rows.find((r) => r.shot === 1)!;
  expect(
    await setRights(t.id, { ...(await photo()), source: '私有资料编号', scope: 'public', expires: '' }),
  ).toBe(200);
  const { stamp } = await t.inspect();
  await setPermit(t.id, t.owner, {
    ...(await photo()),
    status: 'allowed',
    record: '小陈现场登记',
    expires: '',
  });
  expect((await t.save(stamp)).status).toBe(409);
  expect(await entry()).toMatchObject({ check: false, display: expect.stringContaining('标注「历史复原」') });
  await setPermit(t.id, t.owner, {
    ...(await photo()),
    status: 'denied',
    record: '小陈现场登记',
    expires: '',
  });
  expect(await entry()).toMatchObject({ check: true, display: expect.stringContaining('禁止拍摄') });
  const html = await (await t.save((await t.inspect()).stamp)).text();
  expect(html).not.toMatch(/小陈|私有资料编号/);
});
it('离线档案不加载外部资源，时间码不在 24 小时后回绕', () => {
  expect(timecode(90061001)).toBe('25:01:01.001');
  const html = archiveHtml({
    date: '2026-01-01',
    attention: 1,
    rows: [
      {
        shot: 4,
        start: null,
        end: null,
        source: '<img onerror=alert(1)>',
        review: '<script>',
        display: '&',
        check: true,
      },
    ],
  });
  expect(html).not.toMatch(/<img|<script/);
  expect(html).toContain('&lt;img');
  expect(html).toContain("default-src 'none'");
});
