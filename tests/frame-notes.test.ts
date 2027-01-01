import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET, POST } from '@/app/api/projects/[id]/frame-notes/route';
import { createAsset, updateAsset } from '@/lib/repos/asset-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { validFrameRegion } from '@/lib/frame-note';
import { cutTiming, decodedPicture } from '@/lib/decoded-picture';
const actor = vi.hoisted(() => ({ sub: '', digest: 'a' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
vi.mock('@/lib/decoded-picture', async (importReal) => ({
  ...(await importReal<typeof import('@/lib/decoded-picture')>()),
  decodedPicture: vi.fn(async () => ({
    state: 'ready',
    image: 'data:image/jpeg;base64,' + actor.digest,
    digest: actor.digest,
    count: 3,
    timing: { ordinal: 1, pts: 92, base: '1/1000', seconds: 0.042 },
  })),
}));
const probe = {
  streams: [{ time_base: '1/1000' }],
  frames: [50, 92, 120, 190].map((best_effort_timestamp) => ({ best_effort_timestamp })),
};
it.each([
  [0, 0],
  [0.041, 0],
  [0.042, 1],
  [0.069, 1],
  [0.07, 2],
  [0.14, 3],
])('maps variable display time %s to source ordinal %s', (atSec, expected) => {
  expect(cutTiming(probe, { atSec })?.ordinal).toBe(expected);
});
it('keeps frame timestamps instead of assuming constant speed', () => {
  expect(cutTiming(probe, 2)).toEqual({ ordinal: 2, pts: 120, base: '1/1000', seconds: 0.07 });
  for (const i of [-1, 4, Infinity, 1.5]) expect(cutTiming(probe, i)).toBeNull();
  expect(cutTiming(probe, { atSec: NaN })).toBeNull();
});
it('accepts edge-aligned rectangles, but not empty or out-of-bounds areas', () => {
  expect(validFrameRegion({ x: 70, y: 10, w: 30, h: 90 })).toBe(true);
  for (const a of [null, { x: -1 }, { h: 0 }, { w: 100 }, { y: 5.2 }, { x: Infinity }, { y: 91 }])
    expect(validFrameRegion(a ? { x: 10, y: 10, w: 20, h: 20, ...a } : a)).toBe(false);
});
let owner: string, member: string, id: string, asset: string;
const ctx = () => ({ params: Promise.resolve({ id }) });
const read = (extra = '') => GET(new Request('http://localhost/?shot=4' + extra), ctx());
const send = (body: unknown) =>
  POST(new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) }), ctx());
async function prepare() {
  const { choices } = await (await read()).json();
  const { ref } = choices[0];
  const frame = await (await read('&ref=' + ref + '&at=0.042')).json();
  return {
    shot: 4,
    ref,
    revision: frame.revision,
    ordinal: frame.ordinal,
    area: { x: 10, y: 30, w: 60, h: 45 },
    request: '检查右侧招牌的反光',
  };
}
beforeEach(async () => {
  vi.clearAllMocks();
  owner = nanoid();
  member = nanoid();
  id = nanoid();
  actor.sub = member;
  actor.digest = 'old';
  for (const u of [owner, member])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','Studio','member',?)",
    ).run(u, u + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Test','active',?,?)",
  ).run(id, owner, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'commenter',?)",
  ).run(nanoid(), id, member, now());
  asset = (
    await createAsset({
      projectId: id,
      type: 'video',
      name: 'clip',
      shotNumber: 4,
      mediaUrls: ['/api/serve-file?key=placeholder'],
    })
  ).id;
});
afterEach(async () => {
  await deleteProjectCascade(id);
  db.prepare('DELETE FROM users WHERE id IN (?,?)').run(owner, member);
});
it('pins the decoded frame when a path is overwritten and refuses stale saves', async () => {
  const params = await prepare();
  const written = await send({
    ...params,
    image: 'client-image',
    frame: { seconds: 7 },
    area: { ...params.area, debug: 'ignore' },
  });
  expect(written.status).toBe(201);
  const n = await written.json();
  expect(n.area).toEqual(params.area);
  expect(n.frame.image).toBe('data:image/jpeg;base64,old');
  expect(n.frame.seconds).toBe(0.042);
  actor.digest = 'new';
  expect((await send(params)).status).toBe(409);
  const fresh = await prepare();
  expect(fresh.revision).not.toBe(params.revision);
  expect((await send(fresh)).status).toBe(201);
  await updateAsset(asset, { bumpVersion: true });
  expect((await send(fresh)).status).toBe(409);
  actor.sub = owner;
  const { notes } = await (await read()).json();
  expect(notes).toHaveLength(2);
  expect(notes).toContainEqual(n);
  expect(JSON.stringify(notes)).not.toMatch(/serve-file|client-image|ignore/);
  await deleteProjectCascade(id, owner);
  expect(db.prepare('SELECT id FROM project_frame_notes WHERE project_id=?').get(id)).toBeUndefined();
});
it('requires review rights on load and save, including after a role change', async () => {
  const params = await prepare();
  db.prepare("UPDATE project_collaborators SET role='viewer' WHERE project_id=?").run(id);
  expect((await read()).status).toBe(403);
  expect((await send(params)).status).toBe(403);
  actor.sub = nanoid();
  expect((await read()).status).toBe(403);
  actor.sub = '';
  expect((await send(params)).status).toBe(401);
  expect(decodedPicture).toHaveBeenCalledTimes(1);
});
it('requires a specific instruction and refuses a reference copied from another shot', async () => {
  const p = await prepare();
  for (const change of [
    { area: { ...p.area, w: 98 } },
    { request: '  ' },
    { ordinal: 0.5 },
    { request: 'x'.repeat(501) },
  ])
    expect((await send({ ...p, ...change })).status).toBe(400);
  expect((await send({ ...p, shot: 5 })).status).toBe(409);
  expect((await read('&ref=' + p.ref + '&frame=-1')).status).toBe(400);
  expect(decodedPicture).toHaveBeenCalledTimes(1);
});

import { GET as viewReview, PATCH as changeReview } from '@/app/api/projects/[id]/frame-reviews/route';
import { transitionReviewStatus } from '@/lib/review-status';

async function reviewFixture() {
  const note = (await (await send(await prepare())).json()).id;
  actor.sub = owner;
  db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
    id,
    member,
  );
  const view = async () => (await viewReview(new Request('http://localhost/?note=' + note), ctx())).json();
  const first = await view();
  const person = first.choices.find((x: { label: string }) => x.label.startsWith('编辑')).value;
  const act = (action: string, revision: number, extra = {}) =>
    changeReview(
      new Request('http://localhost/', {
        method: 'PATCH',
        body: JSON.stringify({ note, action, revision, ...extra }),
      }),
      ctx(),
    );
  const assign = () => act('return', 0, { assignee: person, reason: '消除反光' });
  return { view, person, act, assign };
}
it('keeps the original frame unresolved on rename, changes to other shots, self-approval or a stale decision', async () => {
  const { view, person, act, assign } = await reviewFixture();
  expect((await act('return', 0, { reason: '未指派' })).status).toBe(400);
  expect((await act('return', 0, { assignee: person, reason: ' ' })).status).toBe(400);
  actor.sub = member;
  expect((await assign()).status).toBe(403);
  actor.sub = owner;
  const first = await Promise.all([assign(), assign()]);
  expect(first.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await act('submit', 1)).status).toBe(403);
  actor.sub = member;
  await createAsset({
    projectId: id,
    type: 'video',
    name: 'different',
    shotNumber: 5,
    mediaUrls: ['/api/serve-file?key=next'],
  });
  expect((await act('submit', 1)).status).toBe(409);
  await updateAsset(asset, { mediaUrls: ['/api/serve-file?key=renamed'], bumpVersion: true });
  expect((await act('submit', 1)).status).toBe(409);
  actor.digest = 'fresh';
  expect((await act('submit', 1)).status).toBe(200);
  expect((await view()).candidate.image).toContain('fresh');
  expect((await act('approve', 2)).status).toBe(403);
  actor.sub = owner;
  actor.digest = 'later';
  expect((await act('approve', 2)).status).toBe(409);
  expect((await view()).state).toBe('submitted');
  expect((await act('return', 2, { assignee: person, reason: '调整背景' })).status).toBe(200);
  expect((await act('approve', 2)).status).toBe(409);
});
it('prevents whole project approval until another member verifies the submitted image', async () => {
  const { view, act, assign } = await reviewFixture();
  const approve = () => transitionReviewStatus({ projectId: id, actorUserId: owner, toStatus: 'approved' });
  expect(
    (await transitionReviewStatus({ projectId: id, actorUserId: member, toStatus: 'in_review' })).ok,
  ).toBe(true);
  expect((await assign()).status).toBe(200);
  expect((await approve()).error).toContain('镜头 4');
  actor.sub = member;
  actor.digest = 'fixed';
  expect((await act('submit', 1)).status).toBe(200);
  expect((await approve()).ok).toBe(false);
  actor.sub = owner;
  expect((await act('approve', 2)).status).toBe(200);
  expect((await view()).state).toBe('accepted');
  expect((await approve()).ok).toBe(true);
});
it('denies removed members and does not bind a different asset that reuses the same shot number', async () => {
  const { act, assign } = await reviewFixture();
  expect((await assign()).status).toBe(200);
  actor.sub = member;
  actor.digest = 'different';
  db.prepare('UPDATE project_assets SET shot_number=3 WHERE id=?').run(asset);
  await createAsset({
    projectId: id,
    type: 'video',
    name: 'substitute',
    shotNumber: 4,
    mediaUrls: ['/api/serve-file?key=other'],
  });
  expect((await act('submit', 1)).status).toBe(409);
  db.prepare('DELETE FROM project_collaborators WHERE project_id=?').run(id);
  expect((await act('submit', 1)).status).toBe(403);
});
