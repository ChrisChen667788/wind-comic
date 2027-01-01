import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/dialogue-mix/route';
import { envelope, applyBed, gainAt, mixDefaults, readMixSettings } from '@/lib/project-mix';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { stereoWave } from '@/lib/mix-preview';

function setup() {
  const id = randomUUID(),
    owner = randomUUID(),
    editor = randomUUID(),
    reader = randomUUID(),
    stranger = randomUUID();
  for (const user of [owner, editor, reader, stranger]) {
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','speaker','member',?)",
    ).run(user, user + '@example.invalid', now());
  }
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,script_language) VALUES(?,?,'试音','active',?,?,'zh')",
  ).run(id, owner, now(), now());
  for (const [user, role] of [
    [editor, 'editor'],
    [reader, 'viewer'],
  ]) {
    db.prepare(
      'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
    ).run(randomUUID(), id, user, role, now());
  }
  const ctx = { params: Promise.resolve({ id }) };
  const request = (user: string, body?: unknown) => {
    const token = signToken(
      db.prepare('SELECT * FROM users WHERE id=?').get(user) as Parameters<typeof signToken>[0],
    );
    return new Request('http://localhost/api/projects/' + id + '/dialogue-mix', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
const cues = [
  { start: 400, end: 780 },
  { start: 900, end: 1250 },
  { start: 2200, end: 2400 },
];
it('keeps the gap quiet, fades in, recovers once, and leaves the source and cues unchanged', () => {
  const settings = { ...mixDefaults, dropDb: 20, fadeMs: 200 };
  const snapshot = structuredClone(cues);
  const groups = envelope([cues[2], cues[0], cues[1]], settings);
  expect(groups).toEqual([
    { start: 400, end: 1450 },
    { start: 2200, end: 2600 },
  ]);
  const at = (ms: number) => gainAt(ms, 0, groups, settings);
  expect(at(0)).toBe(0);
  expect(at(100)).toBeCloseTo(0.5);
  expect(at(300)).toBe(1);
  expect(at(350)).toBeCloseTo(0.55);
  for (let ms = 400; ms <= 1450; ms++) expect(at(ms)).toBeCloseTo(0.1);
  expect(at(1675)).toBeCloseTo(0.55);
  expect(at(1900)).toBe(1);
  const source = Int16Array.from({ length: 96000 * 2 }, (_, i) => (i % 2 ? -5000 : 10000));
  const out = applyBed(source, 0, cues, settings);
  expect(out[96 * 820]).toBe(1000);
  expect(out[96 * 820 + 1]).toBe(-500);
  expect(source[96 * 820]).toBe(10000);
  expect(cues).toEqual(snapshot);
  const wav = Buffer.from(stereoWave(out));
  expect(wav.readUInt16LE(22)).toBe(2);
  expect(wav.readUInt32LE(24)).toBe(48000);
  expect(wav.readUInt32LE(40)).toBe(384000);
});
it('accounts for an offset bed without delaying dialogue or dividing by zero', () => {
  const hard = { dropDb: 20, fadeMs: 0, attackMs: 0, releaseMs: 0, holdMs: 0 };
  const out = applyBed(new Int16Array(96 * 1000).fill(1000), 800, cues, hard);
  expect(out[0]).toBe(1000);
  expect(out[96 * 100]).toBe(100);
  expect(out[96 * 450]).toBe(1000);
  expect(readMixSettings(hard)).toEqual(hard);
  for (const bad of [
    null,
    {},
    { ...hard, dropDb: 31 },
    { ...hard, fadeMs: -2 },
    { ...hard, holdMs: '1' },
    { ...hard, attackMs: NaN },
  ]) {
    expect(readMixSettings(bad)).toBeNull();
  }
  expect(() => envelope([{ start: 10, end: 10 }], hard)).toThrow();
});
it('merges overlaps and nested lines without swallowing the next full recovery', () => {
  const nested = [
    { start: 300, end: 700 },
    { start: 350, end: 400 },
    { start: 600, end: 950 },
    { start: 2400, end: 2600 },
  ];
  expect(envelope(nested, mixDefaults)).toEqual([
    { start: 300, end: 1150 },
    { start: 2400, end: 2800 },
  ]);
  expect(gainAt(100, 300, [], mixDefaults)).toBe(0);
});
it('guards both tracks, concurrent edits, rollback, source changes, and read-only collaborators', async () => {
  const { id, owner, editor, reader, stranger, ctx, request } = setup();
  const read = async () => await (await GET(request(owner), ctx)).json();
  const send = (body: unknown, who = editor) => POST(request(who, body), ctx);
  expect((await GET(request(stranger), ctx)).status).toBe(403);
  expect((await send({}, reader)).status).toBe(403);
  expect((await (await GET(request(reader), ctx)).json()).edit).toBe(false);
  const mediaUrls = ['/api/serve-file?key=local.wav'];
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1, duration: 1, dialogue: '听。' }] },
  });
  await createAsset({ projectId: id, type: 'music', name: '现场', data: {}, mediaUrls });
  await createAsset({
    projectId: id,
    type: 'shot-audio',
    name: '对白',
    shotNumber: 1,
    data: { text: '听。', durationSec: 0.95, manual: { offsetMs: 120 } },
    mediaUrls,
  });
  const raw = await read();
  const ref = raw.tracks[0].ref;
  expect(raw.tracks[0].issue).toBeTruthy();
  expect(raw.problems.length).toBeGreaterThan(0);
  const save = { action: 'save', ref, revision: raw.revision, settings: mixDefaults };
  expect((await send(save)).status).toBe(422);
  const authorize = async (expires = '') => {
    for (const row of (await projectRights(id, 'internal')).rows)
      expect(await setRights(id, { ...row, source: '原创', scope: 'internal', expires })).toBe(200);
  };
  await authorize();
  expect((await send(save)).status).toBe(409);
  const first = await read();
  expect(first.problems).toEqual([]);
  expect(first.cues).toEqual([{ start: 120, end: 950 }]);
  expect(JSON.stringify(first)).not.toContain('serve-file');
  expect((await send({ ...save, ref: 'bad', revision: first.revision })).status).toBe(422);
  const attempts = await Promise.all([
    send({ ...save, revision: first.revision }),
    send({ ...save, revision: first.revision, settings: { ...mixDefaults, dropDb: 20 } }),
  ]);
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  const prev = await read();
  const changed = await (
    await send({ ...save, revision: prev.revision, settings: { ...mixDefaults, dropDb: 12 } })
  ).json();
  expect(changed.saved.dropDb).toBe(12);
  const undone = await (await send({ action: 'undo', revision: changed.revision })).json();
  expect(undone.saved).toEqual(prev.saved);
  expect(undone.canUndo).toBe(false);
  await authorize('2000-01-01');
  expect((await read()).stale).toBe(true);
  expect((await send({ ...save, action: 'bed', revision: undone.revision })).status).toBe(409);
  expect((await listAssetsByType(id, 'music')).length).toBe(1);
  expect((await listAssetsByType(id, 'mix-automation')).length).toBe(1);
});
it('does not use remote audio, assume a duration or silently skip a missing voice', async () => {
  const { id, owner, ctx, request } = setup();
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 5, duration: 2, dialogue: '你好' }] },
  });
  await createAsset({
    projectId: id,
    type: 'sfx',
    name: '风声',
    shotNumber: 5,
    data: {},
    mediaUrls: ['https://example.invalid/track.wav'],
  });
  for (const row of (await projectRights(id, 'internal')).rows)
    await setRights(id, { ...row, source: '原创', scope: 'internal', expires: '' });
  const report = await (await GET(request(owner), ctx)).json();
  expect(report.problems.join('')).toContain('缺少配音');
  expect(report.tracks[0].issue).toContain('本机');
  expect(JSON.stringify(report)).not.toContain('example.invalid');
});
