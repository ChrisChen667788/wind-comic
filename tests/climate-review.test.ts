import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { describe, it, expect, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createProject, deleteProjectCascade } from '@/lib/repos/project-repo';
import { createAsset } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/climate-reviews/route';
import {
  climateChanges,
  currentCut,
  emptyObservation,
  type ClimateSummary,
  type ClimateReview,
} from '@/lib/climate-review';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
async function setup() {
  const owner = nanoid(),
    viewer = nanoid();
  actor.sub = owner;
  for (const uid of [owner, viewer])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  const { id } = await createProject({ userId: owner, title: '季节复核' });
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(nanoid(), id, viewer, now());
  const add = (n: number) =>
    createAsset({
      projectId: id,
      type: 'storyboard',
      shotNumber: n,
      name: '复核',
      mediaUrls: ['https://example.invalid/scene.png'],
    });
  for (const n of [5, 2, 8]) await add(n);
  const url = 'http://localhost/api/projects/' + id + '/climate-reviews',
    ctx = { params: Promise.resolve({ id }) };
  const read = () => GET(new Request(url), ctx);
  const latest = async () => {
    const res = await read();
    expect(res.status).toBe(200);
    return (await res.json()) as ClimateSummary;
  };
  const save = (body: unknown) => POST(new Request(url, { method: 'POST', body: JSON.stringify(body) }), ctx);
  const {
    boards: [left, right, next],
  } = await latest();
  left.values = { season: '冬', light: '晨光', weather: '雪', foliage: '积雪', wardrobe: '冬装' };
  right.values = { season: '夏', light: '白昼', weather: '晴', foliage: '浓绿', wardrobe: '短袖' };
  const note: ClimateReview = {
    left,
    right,
    remark: '回忆段落，特意跨季节。',
    decision: 'intent',
    revision: 0,
  };
  return { id, viewer, owner, read, latest, save, note, add, next };
}
describe('季节与光照衔接', () => {
  it('冬夏差异列出五项，艺术意图和后续调整均能回查', async () => {
    const t = await setup();
    const { left, right } = t.note;
    expect(climateChanges(left.values, right.values).changed).toEqual([
      '季节从冬切换至夏',
      '光照从晨光切换至白昼',
      '天气从雪切换至晴',
      '植被从积雪切换至浓绿',
      '服饰从冬装切换至短袖',
    ]);
    expect((await t.save(t.note)).status).toBe(200);
    expect((await t.save({ ...t.note, decision: 'fix', revision: 1, remark: '改为同季节' })).status).toBe(
      200,
    );
    const latest = await t.latest();
    expect(latest.history.map((h) => h.decision)).toEqual(['fix', 'intent']);
    expect(latest.history[1].remark).toBe(t.note.remark);
    expect(JSON.stringify(latest)).not.toMatch(/example.invalid/);
    expect(await deleteProjectCascade(t.id, t.owner)).toBe(true);
    expect(db.prepare('SELECT * FROM project_climate_reviews WHERE project_id=?').all(t.id)).toHaveLength(0);
  });
  it('共享一镜的下一处修改观察后，前一处旧结论需要复核', async () => {
    const t = await setup();
    expect((await t.save(t.note)).status).toBe(200);
    const data = await t.latest();
    expect(currentCut(data.history[0], data.boards[0], data.boards[1])).toBe(true);
    const left = data.boards[1];
    left.values.season = '秋';
    expect((await t.save({ ...t.note, left, right: t.next, decision: 'pending', revision: 1 })).status).toBe(
      200,
    );
    const latest = await t.latest();
    expect(currentCut(latest.history[1], latest.boards[0], latest.boards[1])).toBe(false);
    expect(latest.history[1].right.values.season).toBe('夏');
  });
  it('缺少观察或存在差异时不能确认衔接，未经观察不能指定艺术意图', async () => {
    const t = await setup();
    for (const delta of [
      { decision: 'matched' },
      { decision: 'constructor' },
      { remark: '   ' },
      { remark: 'https://example.invalid' },
      { left: { ...t.note.left, values: { ...t.note.left.values, season: '未来' } } },
      { left: { ...t.note.left, values: emptyObservation() } },
      { left: { ...t.note.left, values: emptyObservation() }, decision: 'matched' },
    ])
      expect((await t.save({ ...t.note, ...delta })).status).toBe(400);
    expect(
      (
        await t.save({
          ...t.note,
          left: { ...t.note.left, values: t.note.right.values },
          decision: 'matched',
        })
      ).status,
    ).toBe(200);
  });
  it('插镜和换版后不能以旧画面对新镜头写结论', async () => {
    const t = await setup();
    expect((await t.save({ ...t.note, right: t.next, decision: 'pending' })).status).toBe(409);
    db.prepare('UPDATE project_assets SET created_at=? WHERE project_id=?').run('2000-01-01', t.id);
    await t.add(2);
    expect((await t.save(t.note)).status).toBe(409);
    const {
      boards: [left, right],
    } = await t.latest();
    await t.add(4);
    expect((await t.save({ ...t.note, left, right, decision: 'pending' })).status).toBe(409);
  });
  it('原址换图后只清除被替换画面的观察，保留历史并拒绝旧结论', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'climate-cut-'));
    try {
      const file = join(dir, 'reference.png');
      writeFileSync(file, 'snow');
      const t = await setup();
      const urls = JSON.stringify([serveFilePathUrl(file)]);
      db.prepare('UPDATE project_assets SET media_urls=? WHERE project_id=? AND shot_number=2').run(urls, t.id);
      const first = await t.latest();
      const left = { ...first.boards[0], values: t.note.left.values };
      expect((await t.save({ ...t.note, left })).status).toBe(200);
      const saved = await t.latest();
      expect(currentCut(saved.history[0], saved.boards[0], saved.boards[1])).toBe(true);
      // Same URL, attachment, row, version and byte count.
      writeFileSync(file, 'rain');
      const changed = await t.latest();
      expect(changed.history).toEqual(saved.history);
      expect(changed.boards[0].values).toEqual(emptyObservation());
      expect(changed.boards[1]).toEqual(saved.boards[1]);
      expect(currentCut(changed.history[0], changed.boards[0], changed.boards[1])).toBe(false);
      expect((await t.save(saved.history[0])).status).toBe(409);
      expect(JSON.stringify(changed)).not.toContain(dir);
      expect((await t.latest()).revision).toBe(saved.revision);
      const reviewed = { ...saved.history[0], left: { ...changed.boards[0], values: left.values } };
      expect((await t.save(reviewed)).status).toBe(200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('本地文件丢失时不能确认，补回同一文件后才恢复该画面的意见', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'climate-lost-'));
    try {
      const file = join(dir, 'river.png');
      writeFileSync(file, 'river');
      const t = await setup();
      const urls = JSON.stringify(['https://example.invalid/a.png', serveFilePathUrl(file)]);
      db.prepare('UPDATE project_assets SET media_urls=? WHERE project_id=? AND shot_number=5').run(urls, t.id);
      const first = await t.latest();
      const right = { ...first.boards[1], values: t.note.right.values };
      expect((await t.save({ ...t.note, right })).status).toBe(200);
      rmSync(file);
      const missing = await t.latest();
      expect(missing.boards[1].unavailable).toBe(true);
      expect(missing.boards[1].values).toEqual(emptyObservation());
      const edited = { ...missing.boards[1], values: right.values, unavailable: false };
      expect((await t.save({ ...missing.history[0], right: edited })).status).toBe(409);
      writeFileSync(file, 'river');
      const back = await t.latest();
      expect(back.revision).toBe(1);
      expect(back.boards[1]).toEqual(right);
      expect(currentCut(back.history[0], back.boards[0], back.boards[1])).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('成员只读、项目隔离和并发保护', async () => {
    const t = await setup();
    const other = await setup();
    expect((await other.save(t.note)).status).toBe(409);
    actor.sub = t.viewer;
    expect((await t.latest()).editable).toBe(false);
    expect((await t.save(t.note)).status).toBe(403);
    actor.sub = nanoid();
    expect((await t.read()).status).toBe(403);
    actor.sub = t.owner;
    const saved = await Promise.all([t.save(t.note), t.save(t.note)]);
    expect(saved.map((x) => x.status).sort()).toEqual([200, 409]);
  });
});
