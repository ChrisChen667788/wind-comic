import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET, POST, PATCH, DELETE } from '@/app/api/projects/[id]/screenings/route';
import { POST as view } from '@/app/api/screening/route';
import { createAsset, updateAsset } from '@/lib/repos/asset-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { screeningClip } from '@/lib/screening-clip';

const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
vi.mock('@/lib/screening-clip', () => ({
  ScreeningError: class extends Error {},
  screeningClip: vi.fn(async (url: string) => (url.endsWith('green') ? 'green-preview' : 'red-preview')),
}));
let id: string, owner: string, other: string, next: string, alien: string, asset: string;
const ctx = () => ({ params: Promise.resolve({ id }) });
const req = (body?: unknown) =>
  new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) });
const list = async () => (await GET(req(), ctx())).json();
const prepare = async (refs: string[], expires = new Date(Date.now() + 60000).toISOString()) =>
  POST(req({ refs, expires }), ctx());
const publish = (draft: string) => PATCH(req({ id: draft }), ctx());
const open = (key: string) => view(req({ key }));
async function draft() {
  const refs = (await list()).choices
    .filter((x: { version: number }) => x.version === 2)
    .map((x: { ref: string }) => x.ref);
  const r = await prepare(refs);
  expect(r.status).toBe(200);
  return r.json();
}
async function invite() {
  const p = await draft();
  const r = await publish(p.draft);
  expect(r.status).toBe(200);
  const data = await r.json();
  return { key: data.url.split('#')[1], link: p.draft, preview: p.preview };
}
beforeEach(async () => {
  vi.clearAllMocks();
  id = nanoid();
  next = nanoid();
  alien = nanoid();
  owner = nanoid();
  other = nanoid();
  actor.sub = owner;
  for (const u of [owner, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','Sample','member',?)",
    ).run(u, u + '@example.invalid', now());
  for (const [p, u, n] of [
    [id, owner, 1],
    [next, owner, 2],
    [alien, other, 3],
  ])
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,series_id,episode_number,created_at,updated_at) VALUES(?,?,'not-public','active',?,?,?,?)",
    ).run(p, u, id, n, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(nanoid(), id, other, now());
  for (const [shot, version] of [
    [1, 1],
    [1, 2],
    [2, 1],
  ]) {
    const row = await createAsset({
      projectId: id,
      type: 'video',
      name: 'not-public',
      shotNumber: shot,
      version,
      mediaUrls: ['/api/serve-file?key=' + (version === 2 ? 'green' : 'red')],
    });
    if (version === 2) asset = row.id;
  }
  for (const r of (await projectRights(id, 'public')).rows)
    expect(await setRights(id, { ...r, source: 'Studio', scope: 'public', expires: '' })).toBe(200);
});
afterEach(async () => {
  for (const p of [id, next, alien]) await deleteProjectCascade(p);
  db.prepare('DELETE FROM users WHERE id IN (?,?)').run(owner, other);
});
it('limits episodes by owner and keeps project editors outside every invitation control', async () => {
  const a = await list();
  expect(a.episodes.map((e: { id: string }) => e.id)).toEqual([id, next]);
  expect(JSON.stringify(a)).not.toMatch(/serve-file|not-public|green/);
  actor.sub = other;
  for (const handler of [GET, POST, PATCH, DELETE])
    expect((await handler(req({ id }), ctx())).status).toBe(403);
  actor.sub = '';
  expect((await GET(req(), ctx())).status).toBe(401);
  expect(screeningClip).not.toHaveBeenCalled();
});
it('rejects one shot twice, unknown versions, oversized scopes and invalid expiry before transcoding', async () => {
  const [a, b] = (await list()).choices;
  for (const refs of [[], [a.ref, a.ref], [a.ref, b.ref], ['x'.repeat(64)], Array(7).fill(a.ref)])
    expect((await prepare(refs)).status).toBe(409);
  for (const until of ['bad', now(), new Date(Date.now() + 8 * 86400000).toISOString()])
    expect((await prepare([a.ref], until)).status).toBe(409);
  expect(screeningClip).not.toHaveBeenCalled();
});
it('publishes exactly the prepared proxy once, stores no raw key and revokes it independently', async () => {
  const p = await draft();
  expect((await list()).active).toHaveLength(0);
  expect((await open(p.draft)).status).toBe(404);
  const r = await Promise.all([publish(p.draft), publish(p.draft)]);
  expect(r.map((t) => t.status).sort()).toEqual([200, 409]);
  const key = (await r.find((t) => t.ok)!.json()).url.split('#')[1];
  expect(key).toHaveLength(64);
  expect(
    JSON.stringify(db.prepare('SELECT * FROM project_screenings WHERE project_id=?').all(id)),
  ).not.toContain(key);
  const response = await open(key);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  const received = await response.json();
  expect(received).toEqual(p.preview);
  expect(received.clips).toEqual([{ shot: 1, version: 2, video: 'green-preview' }]);
  expect(JSON.stringify(received)).not.toMatch(/serve-file|red-preview|not-public|project_id|fingerprint/);
  expect(screeningClip).toHaveBeenCalledTimes(1);
  expect((await DELETE(req({ id: p.draft }), { params: Promise.resolve({ id: next }) })).status).toBe(409);
  expect((await open(key)).status).toBe(200);
  expect((await DELETE(req({ id: p.draft }), ctx())).status).toBe(200);
  expect((await open(key)).status).toBe(404);
});
it('invalidates superseded drafts and prevents substituting a later revision', async () => {
  const first = await draft(),
    second = await draft();
  expect((await publish(first.draft)).status).toBe(409);
  await updateAsset(asset, { bumpVersion: true });
  expect((await publish(second.draft)).status).toBe(409);
});
it.each(['source', 'rights', 'expiry', 'owner', 'project'])(
  'closes already published access on change to %s',
  async (mode) => {
    const { key } = await invite();
    if (mode === 'source') await updateAsset(asset, { mediaUrls: ['/api/serve-file?key=red'] });
    if (mode === 'rights')
      db.prepare("UPDATE project_asset_rights SET usage_scope='internal' WHERE project_id=?").run(id);
    if (mode === 'expiry')
      db.prepare('UPDATE project_screenings SET expires_at=? WHERE project_id=?').run(now(), id);
    if (mode === 'owner') db.prepare('UPDATE projects SET user_id=? WHERE id=?').run(other, id);
    if (mode === 'project') {
      await deleteProjectCascade(id, owner);
      expect(db.prepare('SELECT id FROM project_screenings WHERE project_id=?').get(id)).toBeUndefined();
    }
    expect((await open(key)).status).toBe(404);
  },
);

it('will not process an internal-only clip or one that expires before the invitation', async () => {
  const ref = (await list()).choices[0].ref;
  db.prepare("UPDATE project_asset_rights SET usage_scope='internal' WHERE project_id=?").run(id);
  expect((await prepare([ref])).status).toBe(409);
  db.prepare("UPDATE project_asset_rights SET usage_scope='public',expires=? WHERE project_id=?").run(
    now().slice(0, 10),
    id,
  );
  expect((await prepare([ref], new Date(Date.now() + 2 * 86400000).toISOString())).status).toBe(409);
  expect(screeningClip).not.toHaveBeenCalled();
});
it('caps concurrent invitations per episode, then reuses space after a revocation', async () => {
  const first = await invite();
  for (let i = 0; i < 3; i++) await invite();
  const next = await draft();
  expect((await publish(next.draft)).status).toBe(409);
  expect((await list()).active).toHaveLength(4);
  expect((await DELETE(req({ id: first.link }), ctx())).status).toBe(200);
  expect((await publish(next.draft)).status).toBe(200);
  expect((await open(first.key)).status).toBe(404);
});

it('binds the visible project label and exact expiry to the output and the producer inventory', async () => {
  const p = await draft();
  const code = p.preview.watermark;
  expect(code).toMatch(/^WC-[0-9]{8}\/[0-9]{4}$/);
  expect(screeningClip).toHaveBeenCalledWith(
    expect.stringContaining('serve-file'),
    expect.any(AbortSignal),
    code,
    p.preview.expires,
  );
  const reply = await (await publish(p.draft)).json();
  const active = (await list()).active[0];
  expect(active.watermark).toBe(code);
  expect(reply.active).toEqual(active);
  const body = await (await open(reply.url.split('#')[1])).json();
  expect(Object.keys(body).sort()).toEqual(['clips', 'episode', 'expires', 'watermark']);
  expect(body.watermark).toBe(code);
  expect(body.expires).toBe(active.expires);
  expect(JSON.stringify(body)).not.toMatch(
    /serve-file|not-public|fingerprint|budget|cost|@example|secret|owner|project_id/,
  );
});
it('keeps published legacy previews recognizable and refuses to publish unmarked drafts', async () => {
  const prev = await invite();
  const p = await draft();
  for (const link of [prev.link, p.draft]) {
    const r = db.prepare('SELECT scope FROM project_screenings WHERE id=?').get(link) as { scope: string };
    const scope = JSON.parse(r.scope);
    delete scope.watermark;
    db.prepare('UPDATE project_screenings SET scope=? WHERE id=?').run(JSON.stringify(scope), link);
  }
  expect((await publish(p.draft)).status).toBe(409);
  const response = await open(prev.key);
  expect(response.status).toBe(200);
  expect((await response.json()).watermark).toBeUndefined();
  expect((await list()).active[0].watermark).toBeUndefined();
});
