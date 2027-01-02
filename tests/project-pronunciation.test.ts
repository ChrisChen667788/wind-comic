import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { POST as synthesize } from '@/app/api/projects/[id]/shot-audio/route';
import { synthesizeRetake } from '@/lib/voice-retake';

const speech = vi.hoisted(() =>
  vi.fn(async (_input: { text: string }) => ({
    result: { audioUrl: 'data:audio/mpeg;base64,AA==', provider: 'offline', duration: 2 },
  })),
);
vi.mock('@/lib/tts-providers/registry', () => ({ dispatchTTSGenerate: speech }));
vi.mock('@/lib/tts-providers/builtins', () => ({}));
vi.mock('@/lib/asset-storage', () => ({
  persistAsset: async () => ({ url: '/api/serve-file?key=example' }),
}));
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
    return new Request('http://localhost/api/projects/' + id + '/pronunciation', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
const term = { word: '乐山', reading: '勒山', region: '甲地', example: '到乐山了。' };
const line = '乐山，下车。';
async function dialog(id: string) {
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1, characters: ['阿雨'], dialogue: line }] },
  });
}
it('passes the project reading to full dialogue and retakes and retains source text on disk', async () => {
  const { id, ctx, request, owner } = setup();
  await dialog(id);
  await createAsset({ projectId: id, type: 'pronunciation', name: '发音词典', data: { entries: [term] } });
  speech.mockClear();
  const result = await synthesize(request(owner, {}), ctx);
  expect((await result.json()).synthesized).toBe(1);
  const take = await synthesizeRetake({ projectId: id, shotNumber: 1, userId: owner });
  expect(take.ok).toBe(true);
  expect(speech.mock.calls.map(([arg]) => arg.text)).toEqual(['勒山，下车。', '勒山，下车。']);
  for (const type of ['shot-audio', 'shot-audio-take']) {
    const [a] = await listAssetsByType(id, type);
    expect(JSON.parse(a.data).text).toBe(line);
  }
});

import { GET, POST } from '@/app/api/projects/[id]/pronunciation/route';
import { parseReadings, readingFor } from '@/lib/pronunciation';
import { projectReader } from '@/lib/repos/pronunciation';
import { buildNarrationTrack } from '@/lib/narration-track';
import { synthesizeNarrationTrack } from '@/lib/narration-synth';

it('applies the longest literal once and protects larger Latin words and punctuation', () => {
  const entries = parseReadings([
    { ...term, word: '乐', reading: '悦' },
    term,
    { ...term, word: '勒山', reading: '不可递归' },
    { ...term, word: 'AI', reading: '诶艾' },
    { ...term, word: 'A+B', reading: '甲乙' },
  ])!;
  expect(readingFor(entries)('乐山乐。AI和TRAIN，A+B。')).toBe('勒山悦。诶艾和TRAIN，甲乙。');
  expect(readingFor([])('原字·Original!')).toBe('原字·Original!');
  for (const bad of [
    null,
    [term, term],
    [{ ...term, word: ' ' }],
    [{ ...term, reading: '<break/>' }],
    [{ ...term, reading: '[laugh]' }],
    [{ ...term, region: 42 }],
    [{ ...term, word: 'x'.repeat(49) }],
    Array(101).fill(term),
  ]) {
    expect(parseReadings(bad)).toBeNull();
  }
});
it('keeps project versions separate, lets customers compare the lines and blocks stale concurrent writes', async () => {
  const a = setup(),
    b = setup();
  await dialog(a.id);
  await dialog(b.id);
  const get = (x: typeof a, user = x.owner) => GET(x.request(user), x.ctx);
  const post = (x: typeof a, user: string, entries: unknown, revision?: string) =>
    POST(x.request(user, { entries, revision }), x.ctx);
  const empty = await (await get(a)).json();
  expect(empty).toMatchObject({ edit: true, entries: [], lines: [{ shotNumber: 1, text: line }] });
  expect((await get(a, a.stranger)).status).toBeGreaterThanOrEqual(403);
  expect((await post(a, a.reader, [term], empty.revision)).status).toBe(403);
  expect((await post(a, a.owner, [term])).status).toBe(400);
  expect((await post(a, a.editor, [term, term], empty.revision)).status).toBe(400);
  const next = { ...term, reading: '悦山', region: '乙地' };
  const race = await Promise.all([
    post(a, a.editor, [term], empty.revision),
    post(a, a.owner, [term], empty.revision),
  ]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  const customer = await get(a, a.reader);
  expect(customer.headers.get('cache-control')).toContain('no-store');
  const saved = await customer.json();
  expect(saved).toMatchObject({ edit: false, entries: [term] });
  expect((await post(b, b.owner, [next], empty.revision)).status).toBe(200);
  expect((await projectReader(a.id))(line)).toBe('勒山，下车。');
  expect((await projectReader(b.id))(line)).toBe('悦山，下车。');
  expect((await post(a, a.owner, [], saved.revision)).status).toBe(200);
  expect((await post(a, a.editor, [term], empty.revision)).status).toBe(409);
  expect((await projectReader(a.id))(line)).toBe(line);
  expect((await listAssetsByType(a.id, 'pronunciation')).length).toBe(1);
});
it('does not erase recordings or dispatch speech with a damaged dictionary', async () => {
  const { id, owner, ctx, request } = setup();
  await dialog(id);
  const old = await createAsset({
    projectId: id,
    type: 'shot-audio',
    name: '已录',
    data: { text: line },
    shotNumber: 1,
  });
  await createAsset({ projectId: id, type: 'pronunciation', name: '发音词典', data: { entries: [{}] } });
  speech.mockClear();
  expect((await GET(request(owner), ctx)).status).toBe(503);
  expect((await synthesize(request(owner, {}), ctx)).status).toBe(503);
  expect((await listAssetsByType(id, 'shot-audio'))[0].id).toBe(old.id);
  expect(speech).not.toHaveBeenCalled();
});
it('retains narration subtitle cues and language while sending only the revised copy', async () => {
  const { id } = setup();
  await createAsset({ projectId: id, type: 'pronunciation', name: '发音词典', data: { entries: [term] } });
  const track = buildNarrationTrack({ text: line, mode: 'narrator' });
  speech.mockClear();
  const audio = await synthesizeNarrationTrack(track, { projectId: id, projectLanguage: 'zh' });
  expect(speech.mock.calls[0][0]).toMatchObject({ text: '勒山，下车。', language: 'zh-CN' });
  expect(JSON.stringify(speech.mock.calls)).not.toMatch(/甲地|到乐山/);
  expect(audio.subtitle[0].text).toBe(line);
  expect(audio.segments[0].text).toBe(line);
});

it('keeps a confirmed local reading through polishing and dictionary edits until an explicit unlock', async () => {
  const { PATCH, POST, GET } = await import('@/app/api/projects/[id]/pronunciation/route');
  const { owner, editor, reader, ctx, request, id } = setup();
  const patch = (decision: unknown, revision: string, user = editor) =>
    PATCH(request(user, { decision, revision }), ctx);
  const edit = (entries: unknown, revision: string) => POST(request(owner, { entries, revision }), ctx);
  const original = await (await edit([term], 'empty')).json();
  const decision = { word: term.word, action: 'confirm', category: '地名', startMs: 10, endMs: 460 };
  expect((await patch(decision, original.revision, reader)).status).toBe(403);
  for (const wrong of [
    { category: '其他' },
    { word: 'unknown' },
    { startMs: -1 },
    { endMs: 5 },
    { endMs: 120001 },
    { startMs: 1.5 },
    { endMs: '460' },
  ]) {
    expect((await patch({ ...decision, ...wrong }, original.revision)).status).toBe(400);
  }
  const saved = await (
    await patch({ ...decision, privateFile: 'recording.wav', audio: 'private bytes' }, original.revision)
  ).json();
  expect(saved.approved).toEqual([{ word: term.word, category: '地名', startMs: 10, endMs: 460 }]);
  expect((await patch(decision, original.revision)).status).toBe(409);
  expect((await edit([], saved.revision)).status).toBe(409);
  expect((await edit([{ ...term, reading: '别的音' }], saved.revision)).status).toBe(409);
  const changed = await (
    await edit(
      [
        { ...term, example: '舟行乐山。' },
        { ...term, word: '其他', reading: '其他' },
      ],
      saved.revision,
    )
  ).json();
  expect(changed.approved).toEqual(saved.approved);
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1, narration: '再次来到乐山。' }] },
  });
  const { projectReader } = await import('@/lib/repos/pronunciation');
  expect((await projectReader(id))('再次来到乐山。')).toBe('再次来到勒山。');
  const current = await (await GET(request(reader), ctx)).json();
  expect(current.approved).toEqual(saved.approved);
  const rows = await listAssetsByType(id, 'pronunciation');
  expect(JSON.stringify(rows)).not.toMatch(/recording.wav|private bytes/);
  const unlocked = await (await patch({ word: term.word, action: 'unlock' }, changed.revision)).json();
  expect(unlocked.approved).toEqual([]);
  expect((await edit([], unlocked.revision)).status).toBe(200);
});
it('supports a local heritage term and dialect, rejecting simultaneous approval of the same version', async () => {
  const { PATCH, POST } = await import('@/app/api/projects/[id]/pronunciation/route');
  const { owner, ctx, request } = setup();
  const original = await (await POST(request(owner, { entries: [term], revision: 'empty' }), ctx)).json();
  const checks = await Promise.all(
    ['非遗名称', '方言段落'].map((category) =>
      PATCH(
        request(owner, {
          decision: { action: 'confirm', category, word: term.word, startMs: 0, endMs: 4000 },
          revision: original.revision,
        }),
        ctx,
      ),
    ),
  );
  expect(checks.map((x) => x.status).sort()).toEqual([200, 409]);
});
