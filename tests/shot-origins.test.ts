import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { createProject, deleteProjectCascade } from '@/lib/repos/project-repo';
import { markPlaceholder } from '@/lib/placeholder-provenance';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { GET, PATCH } from '@/app/api/projects/[id]/shot-origins/route';
import { type ShotOrigins } from '@/lib/shot-origins';
import { setShotOrigin, OriginConflict } from '@/lib/repos/shot-origins';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.unstubAllGlobals();
});
async function fixture() {
  const owner = nanoid(),
    viewer = nanoid(),
    stranger = nanoid(),
    series = nanoid();
  actor.sub = owner;
  for (const uid of [owner, viewer, stranger])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  const root = mkdtempSync(join(tmpdir(), 'shot-origins-'));
  dirs.push(root);
  function file(name: string, value: string) {
    const p = join(root, name);
    writeFileSync(p, value);
    return serveFilePathUrl(p);
  }
  const a = file('a.png', 'original'),
    b = file('b.mp4', 'restored'),
    copy = file('copy.png', 'original');
  async function episode(user = owner, group = series) {
    const { id } = await createProject({ userId: user, title: '非公开集名' });
    db.prepare('UPDATE projects SET series_id=? WHERE id=?').run(group, id);
    const ctx = { params: Promise.resolve({ id }) };
    const url = 'http://localhost/api/projects/' + id + '/shot-origins';
    const get = () => GET(new Request(url), ctx);
    const read = async () => {
      const res = await get();
      expect(res.status).toBe(200);
      return (await res.json()) as ShotOrigins;
    };
    const mark = (body: unknown) =>
      PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify(body) }), ctx);
    const add = (n: number, urls: string[], type = 'video') =>
      createAsset({ projectId: id, shotNumber: n, type, name: '非公开源文件', mediaUrls: urls });
    return { id, read, get, mark, add };
  }
  const first = await episode();
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(nanoid(), first.id, viewer, now());
  return { ...first, owner, viewer, stranger, a, b, copy, file, episode, root };
}
describe('镜头来源', () => {
  it('混剪逐附件分类，调序和另一个镜头重用同一内容时仍可追溯', async () => {
    const t = await fixture();
    await t.add(4, [t.a, t.b]);
    await t.add(1, [t.copy], 'storyboard');
    const [still, live, past] = (await t.read()).entries;
    expect(still.source).toBeTruthy();
    expect(still.source).toBe(live.source);
    expect(live.source).not.toBe(past.source);
    expect((await t.mark({ ...live, origin: 'live' })).status).toBe(200);
    expect((await t.mark({ ...past, origin: 'restored' })).status).toBe(200);
    db.prepare("UPDATE project_assets SET shot_number=8 WHERE project_id=? AND type='storyboard'").run(t.id);
    expect((await t.read()).entries.map((x) => [x.shot, x.slot, x.origin])).toEqual([
      [4, 1, 'live'],
      [4, 2, 'restored'],
      [8, 1, 'live'],
    ]);
    expect((await t.mark({ ...still, origin: 'imagined' })).status).toBe(409);
    expect(await deleteProjectCascade(t.id, t.owner)).toBeTruthy();
    expect(db.prepare('SELECT * FROM project_shot_origins WHERE project_id=?').all(t.id)).toHaveLength(0);
  });
  it('同路径换片恢复待核，旧请求不能把分类写到新片', async () => {
    const t = await fixture();
    await t.add(1, [t.a]);
    const [first] = (await t.read()).entries;
    expect((await t.mark({ ...first, origin: 'live' })).status).toBe(200);
    const [before] = (await t.read()).entries;
    t.file('a.png', 'another file');
    expect((await t.mark({ ...before, origin: 'imagined' })).status).toBe(409);
    expect((await t.read()).entries[0]).toMatchObject({ origin: 'pending', revision: 0 });
  });
  it('跨集只给同一主人的同系列提供建议，冲突不自动采纳，协作者看不到其他集', async () => {
    const t = await fixture();
    await t.add(5, [t.a]);
    for (const origin of ['live', 'restored']) {
      const other = await t.episode();
      await other.add(3, [t.copy]);
      const [x] = (await other.read()).entries;
      expect((await other.mark({ ...x, origin })).status).toBe(200);
      expect((await t.mark({ ...x, origin })).status).toBe(409);
    }
    const [here] = (await t.read()).entries;
    expect(here).toMatchObject({ origin: 'pending', related: ['live', 'restored'] });
    expect((await t.mark({ ...here, origin: 'imagined' })).status).toBe(200);
    const off = await t.episode(t.owner, nanoid());
    await off.add(5, [t.a]);
    expect((await off.read()).entries[0].related).toEqual([]);
    actor.sub = t.viewer;
    expect((await t.read()).entries[0]).toMatchObject({ origin: 'imagined', related: [] });
    actor.sub = t.stranger;
    const privateProject = await t.episode(t.stranger);
    await privateProject.add(5, [t.a]);
    expect((await privateProject.read()).entries[0].related).toEqual([]);
  });
  it('外链和空文件不盲判，不联网，输出不含私有内容', async () => {
    const t = await fixture();
    await t.add(2, ['https://example.invalid/video.mp4', t.file('empty.mp4', ''), t.a]);
    vi.stubGlobal('fetch', vi.fn());
    const res = await t.get();
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    const payload = await res.text();
    expect(payload).not.toMatch(/example.invalid|serve-file|非公开|a\.png/);
    const { entries } = JSON.parse(payload);
    expect(entries.slice(0, 2).map((x: any) => x.source)).toEqual([null, null]);
    expect((await t.mark({ ...entries[0], source: entries[2].source, origin: 'live' })).status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('过期写入被拒绝，可复核为待核，严格限制编辑和项目边界', async () => {
    const t = await fixture();
    await t.add(3, [t.b]);
    const [row] = (await t.read()).entries;
    for (const invalid of [
      { origin: '__proto__' },
      { origin: 'constructor' },
      { revision: -1 },
      { revision: 0.1 },
      { source: null },
      { ref: 1 },
    ]) {
      expect((await t.mark({ ...row, ...invalid })).status).toBe(400);
    }
    actor.sub = t.stranger;
    expect((await t.get()).status).not.toBe(200);
    actor.sub = t.viewer;
    expect((await t.read()).editable).toBe(false);
    expect((await t.mark(row)).status).toBe(403);
    await expect(setShotOrigin(t.id, t.viewer, row)).rejects.toBeInstanceOf(OriginConflict);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
      t.id,
      t.viewer,
    );
    const results = await Promise.all(['imagined', 'restored'].map((origin) => t.mark({ ...row, origin })));
    expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
    const [marked] = (await t.read()).entries;
    expect((await t.mark({ ...marked, origin: 'pending' })).status).toBe(200);
    expect((await t.read()).entries[0]).toMatchObject({ origin: 'pending', revision: 2 });
  });
  it('只核对当前分镜，更换为占位画面不能带回旧镜的实拍分类', async () => {
    const t = await fixture();
    await t.add(8, [t.a], 'storyboard');
    const [old] = (await t.read()).entries;
    expect((await t.mark({ ...old, origin: 'live' })).status).toBe(200);
    db.prepare('UPDATE project_assets SET created_at=? WHERE project_id=?').run('2001-01-01', t.id);
    await t.add(8, [t.b], 'storyboard');
    const rows = (await t.read()).entries;
    expect(rows).toHaveLength(1);
    expect(rows[0].origin).toBe('pending');
    expect((await t.mark({ ...old, revision: 1, origin: 'imagined' })).status).toBe(409);
    db.prepare('UPDATE project_assets SET data=? WHERE project_id=? AND created_at<>?').run(
      JSON.stringify(markPlaceholder({})),
      t.id,
      '2001-01-01',
    );
    expect((await t.read()).entries).toHaveLength(0);
  });
});
