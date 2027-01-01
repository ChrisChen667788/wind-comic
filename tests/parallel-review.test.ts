import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET, PATCH } from '@/app/api/projects/[id]/parallel-review/route';
import { transitionReviewStatus } from '@/lib/review-status';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { missingTracks, type ReviewTracks, type Track } from '@/lib/review-tracks';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
let owner: string, member: string, id: string;
const ctx = () => ({ params: Promise.resolve({ id }) });
const read = () => GET(new Request('http://localhost/'), ctx());
const current = async () => (await (await read()).json()) as ReviewTracks;
const patch = (b: unknown) =>
  PATCH(new Request('http://localhost/', { method: 'PATCH', body: JSON.stringify(b) }), ctx());
const submit = () => transitionReviewStatus({ projectId: id, actorUserId: member, toStatus: 'in_review' });
const approve = () => transitionReviewStatus({ projectId: id, actorUserId: owner, toStatus: 'approved' });
const enable = async () => patch({ action: 'enable', submittedAt: (await current()).submittedAt });
const decide = (data: ReviewTracks, track: Track, status = 'approved', note = '') =>
  patch({
    action: 'decide',
    track,
    status,
    note,
    submittedAt: data.submittedAt,
    revision: data.decisions[track].revision,
    round: data.round,
  });
beforeEach(async () => {
  owner = nanoid();
  member = nanoid();
  id = nanoid();
  actor.sub = owner;
  for (const user of [owner, member])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','Test','member',?)",
    ).run(user, user + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Test','active',?,?)",
  ).run(id, owner, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(nanoid(), id, member, now());
  expect((await submit()).ok).toBe(true);
});
afterEach(async () => {
  await deleteProjectCascade(id);
  db.prepare('DELETE FROM users WHERE id IN (?,?)').run(owner, member);
});
it('preserves old approval behaviour until the producer opts in', async () => {
  expect((await current()).round).toBeNull();
  expect((await approve()).ok).toBe(true);
  expect((await read()).status).toBe(409);
});
it('retains simultaneous decisions on distinct tracks, and blocks approval for a sound revision', async () => {
  expect((await enable()).status).toBe(200);
  const first = await current();
  expect(missingTracks(first)).toEqual(['美术', '声音', '导演']);
  const results = await Promise.all([
    decide(first, 'art'),
    decide(first, 'sound', 'changes', '降低环境音'),
    decide(first, 'direction'),
  ]);
  expect(results.map((x) => x.status)).toEqual([200, 200, 200]);
  const next = await current();
  expect(missingTracks(next)).toEqual(['声音']);
  expect(next.decisions.sound.note).toBe('降低环境音');
  expect((await approve()).error).toContain('声音');
  expect((await decide(next, 'sound')).status).toBe(200);
  expect((await approve()).ok).toBe(true);
  expect((await decide(next, 'art')).status).toBe(409);
});
it('prevents conflicting updates to one track, leaving a fresh decision to the other tab', async () => {
  await enable();
  const v = await current();
  const replies = await Promise.all([decide(v, 'art'), decide(v, 'art', 'changes', '背景')]);
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await current()).decisions.art.revision).toBe(1);
});
it('never inherits approvals from a prior submission', async () => {
  await enable();
  const before = await current();
  await decide(before, 'sound');
  expect(
    (
      await transitionReviewStatus({
        projectId: id,
        actorUserId: owner,
        toStatus: 'changes_requested',
        note: '调整构图',
      })
    ).ok,
  ).toBe(true);
  expect((await submit()).ok).toBe(true);
  const next = await current();
  expect(next.round).not.toBe(before.round);
  expect(missingTracks(next)).toHaveLength(3);
  expect((await decide(before, 'art')).status).toBe(409);
});
it('denies the submitter, read-only customers and invalid decisions', async () => {
  actor.sub = member;
  expect((await enable()).status).toBe(403);
  actor.sub = owner;
  await enable();
  const view = await current();
  expect((await decide(view, 'sound', 'changes', ' ')).status).toBe(400);
  expect((await decide(view, 'art', 'unknown')).status).toBe(400);
  actor.sub = member;
  expect((await decide(view, 'sound')).status).toBe(403);
  db.prepare("UPDATE project_collaborators SET role='viewer' WHERE project_id=?").run(id);
  expect((await read()).status).toBe(403);
  expect((await decide(view, 'direction')).status).toBe(403);
  actor.sub = '';
  expect((await read()).status).toBe(401);
});

it('never accepts a late sound revision and final approval together', async () => {
  const { changeTrack } = await import('@/lib/repos/review-track-repo');
  const transition = (toStatus: 'draft' | 'approved') =>
    transitionReviewStatus({ projectId: id, actorUserId: owner, toStatus });
  await enable();
  // Let the two local requests reach SQLite in different orders. No timers or network requests.
  for (let ticks = 0; ticks < 18; ticks++) {
    if (ticks) {
      expect((await transition('draft')).ok).toBe(true);
      expect((await submit()).ok).toBe(true);
    }
    const before = await current();
    for (const track of ['art', 'sound', 'direction'] as const) {
      expect((await decide(before, track)).status).toBe(200);
    }
    const snapshot = await current();
    const lateChange = async () => {
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      return changeTrack(id, owner, {
        action: 'decide', track: 'sound', status: 'changes', note: '调整环境音',
        round: snapshot.round, submittedAt: snapshot.submittedAt,
        revision: snapshot.decisions.sound.revision,
      });
    };
    const [final, changed] = await Promise.all([transition('approved'), lateChange()]);
    expect([final.ok, changed]).toEqual(final.ok ? [true, 409] : [false, 200]);
    const row = db.prepare('SELECT status, track_sound FROM project_review_status WHERE project_id=?').get(id) as {
      status: string; track_sound: string;
    };
    expect([row.status, JSON.parse(row.track_sound).status]).toEqual(
      final.ok ? ['approved', 'approved'] : ['in_review', 'changes'],
    );
  }
});
