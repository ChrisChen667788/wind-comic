import { beforeEach, it, expect, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { applyTrackEdits } from '@/lib/timeline-tracks';
import { GET, POST } from '@/app/api/projects/[id]/film-confirmation/route';

const local = vi.hoisted(() => ({ sub: '', digest: '', next: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (local.sub ? { sub: local.sub } : null) }));
vi.mock('@/lib/decoded-picture', () => ({
  decodedPicture: async () => {
    const digest = local.digest;
    if (local.next) {
      local.digest = local.next;
      local.next = '';
    }
    return digest ? { state: 'ready', digest } : { state: 'missing' };
  },
}));
let id: string, producer: string, editor: string;
const ctx = () => ({ params: Promise.resolve({ id }) });
const read = () => GET(new Request('http://localhost/'), ctx());
const view = async () => (await read()).json();
const accept = (revision: string) =>
  POST(
    new Request('http://localhost/', {
      method: 'POST',
      body: JSON.stringify({ revision, film: 'forged', reviewer: 'wrong', confirmedAt: 'false' }),
    }),
    ctx(),
  );
beforeEach(async () => {
  id = nanoid();
  producer = nanoid();
  editor = nanoid();
  local.sub = producer;
  local.digest = 'a'.repeat(64);
  local.next = '';
  for (const who of [producer, editor])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','private','member',?)",
    ).run(who, who + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'test','active',?,?)",
  ).run(id, producer, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(nanoid(), id, editor, now());
  db.prepare(
    "INSERT INTO project_review_status(project_id,status,submitted_by_user_id,reviewed_by_user_id,reviewed_at,updated_at) VALUES(?,'approved',?,?,?,?)",
  ).run(id, editor, producer, now(), now());
  await createAsset({
    projectId: id,
    type: 'final_video',
    name: 'private',
    mediaUrls: ['/api/serve-file?key=local'],
  });
  await createAsset({
    projectId: id,
    type: 'script',
    name: 'master',
    data: { shots: [{ shotNumber: 1, duration: 2, dialogue: 'private original' }] },
  });
});
it('restricts signature to the current independent approver and stores only server-verified details', async () => {
  const candidate = await view();
  expect(candidate).toMatchObject({ state: 'pending', canConfirm: true, count: 1 });
  local.sub = editor;
  expect((await view()).canConfirm).toBe(false);
  expect((await accept(candidate.revision)).status).toBe(403);
  local.sub = producer;
  expect((await accept('')).status).toBe(400);
  const results = await Promise.all([accept(candidate.revision), accept(candidate.revision)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const signed = await view();
  expect(signed).toMatchObject({ state: 'valid', canConfirm: false, film: local.digest });
  expect(Date.parse(signed.confirmedAt)).toBeGreaterThan(0);
  expect(JSON.stringify(signed)).not.toMatch(/private|serve-file|forged|wrong/);
  expect(JSON.stringify(signed)).not.toContain(producer);
  const row = db.prepare('SELECT film_receipt FROM project_review_status WHERE project_id=?').get(id) as {
    film_receipt: string;
  };
  expect(JSON.parse(row.film_receipt).reviewer).toBe(producer);
  for (const user of ['', 'different']) {
    local.sub = user;
    expect((await read()).ok).toBe(false);
    expect((await accept(candidate.revision)).ok).toBe(false);
  }
});
it.each(['replace', 'timing', 'mute', 'text', 'round'])(
  'invalidates an earlier confirmation after %s',
  async (kind) => {
    const previous = await view();
    expect((await accept(previous.revision)).ok).toBe(true);
    if (kind === 'replace') local.digest = 'b'.repeat(64);
    else if (kind === 'round')
      db.prepare("UPDATE project_review_status SET reviewed_at='later' WHERE project_id=?").run(id);
    else
      await applyTrackEdits(id, [
        {
          trackType: 'subtitle',
          segmentKey: 'subtitle-shot-1',
          ...(kind === 'timing'
            ? { startOffsetSec: 0.25 }
            : kind === 'mute'
              ? { muted: true }
              : { customText: 'changed' }),
        },
      ]);
    const current = await view();
    expect(current.state).toBe('changed');
    expect(current.previous).toEqual({ film: previous.film, subtitles: previous.subtitles });
    expect((await accept(previous.revision)).status).toBe(409);
    expect((await accept(current.revision)).ok).toBe(true);
    expect((await view()).state).toBe('valid');
  },
);
it('will not report success on a change during the write, a missing file or withdrawn approval', async () => {
  const initial = await view();
  local.next = 'b'.repeat(64);
  expect((await accept(initial.revision)).status).toBe(409);
  expect((await view()).state).toBe('changed');
  local.digest = '';
  expect((await view()).state).toBe('unavailable');
  db.prepare("UPDATE project_review_status SET status='draft' WHERE project_id=?").run(id);
  expect((await accept(initial.revision)).status).toBe(409);
});
