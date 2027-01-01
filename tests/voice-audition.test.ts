import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/voice-audition/route';
import { saveReadings } from '@/lib/repos/pronunciation';
import { setProjectLanguage } from '@/lib/repos/project-repo';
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
    return new Request('http://localhost/api/projects/' + id + '/voice-audition?shot=1', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
const line = '乐山，下车。';
async function dialog(id: string) {
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1, characters: ['阿雨'], dialogue: line }] },
  });
}
const mocks = vi.hoisted(() => ({
  paid: vi.fn(),
  speak: vi.fn(),
  store: vi.fn(),
}));
vi.mock('@/lib/paid-endpoint-guard', () => ({ guardPaidEndpoint: mocks.paid }));
vi.mock('@/lib/tts-providers/builtins', () => ({}));
vi.mock('@/lib/tts-providers/registry', () => ({
  selectProviders: () => [{ id: 'fixture' }],
  dispatchTTSGenerate: mocks.speak,
}));
vi.mock('@/lib/asset-storage', () => ({ persistAsset: mocks.store }));
beforeEach(() => {
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.resetAllMocks();
  mocks.paid.mockResolvedValue({ ok: true });
  mocks.speak.mockResolvedValue({
    result: { provider: 'fixture', duration: 1.5, audioUrl: 'data:audio/mpeg;base64,AA==' },
  });
  mocks.store.mockResolvedValue({ key: 'a'.repeat(32) });
});
afterEach(() => vi.unstubAllEnvs());
async function sample() {
  const x = setup();
  await dialog(x.id);
  const read = async () => (await GET(x.request(x.owner), x.ctx)).json();
  const original = await read();
  const initial = {
    shot: 1,
    emotion: '中性',
    authorized: true,
    voice: 'young_female_cn',
    revision: original.line.revision,
  };
  const send = (params: object = {}, user = x.owner) =>
    POST(x.request(user, { ...initial, ...params }), x.ctx);
  return { ...x, read, send, original, initial };
}
it('rechecks project and catalog permission, authorization, quote and budget before dispatch', async () => {
  const x = await sample();
  expect((await GET(x.request(x.stranger), x.ctx)).status).toBeGreaterThanOrEqual(403);
  for (const user of [x.editor, x.reader, x.stranger])
    expect((await x.send({}, user)).status).toBeGreaterThanOrEqual(403);
  expect((await x.send({ voice: 'unverified' })).status).toBe(400);
  expect((await x.send({ authorized: false })).status).toBe(400);
  expect((await x.send({ emotion: '惊讶' })).status).toBe(409);
  mocks.paid.mockResolvedValueOnce({
    ok: false,
    response: Response.json({ message: '超额' }, { status: 402 }),
  });
  expect((await x.send()).status).toBe(402);
  expect(mocks.paid).toHaveBeenCalledTimes(1);
  expect(mocks.paid.mock.calls[0][1].pendingCostCny).toBeGreaterThan(0);
  expect(mocks.speak).not.toHaveBeenCalled();
  expect((await x.read()).current).toHaveLength(0);
});
it('uses the trusted reading, preserves current recordings and rejects old quote after dictionary changes', async () => {
  const x = await sample();
  await createAsset({
    projectId: x.id,
    type: 'shot-audio',
    name: '当前',
    data: { text: line },
    shotNumber: 1,
  });
  const before = await listAssetsByType(x.id, 'shot-audio');
  expect((await x.send({ text: '客户端替换', language: 'en-US' })).status).toBe(201);
  expect(mocks.speak.mock.calls[0][0]).toMatchObject({ text: line, language: 'zh-CN', emotion: '中性' });
  expect((await x.send()).status).toBe(200);
  expect(mocks.paid).toHaveBeenCalledTimes(1);
  expect(mocks.speak).toHaveBeenCalledTimes(1);
  expect((await x.send({ voice: 'young_male_cn' })).status).toBe(201);
  expect((await x.read()).current).toHaveLength(2);
  await saveReadings(
    x.id,
    x.owner,
    [{ word: '乐山', reading: '勒山', region: '示例', example: '' }],
    'empty',
  );
  const changed = await x.read();
  expect(changed.current).toHaveLength(0);
  expect(changed.history.map((r: { reason: string }) => r.reason)).toEqual(['读法变化', '读法变化']);
  expect((await x.send()).status).toBe(409);
  expect((await x.send({ revision: changed.line.revision })).status).toBe(201);
  expect(mocks.speak.mock.calls[2][0].text).toBe('勒山，下车。');
  expect(await listAssetsByType(x.id, 'shot-audio')).toEqual(before);
  expect(await listAssetsByType(x.id, 'voice-overrides')).toEqual([]);
  expect(
    (db.prepare('SELECT COUNT(*) AS n FROM cost_log WHERE project_id=?').get(x.id) as { n: number }).n,
  ).toBe(3);
});
it('coalesces simultaneous submissions while keeping the same material independent in two projects', async () => {
  const a = await sample(),
    b = await sample();
  const replies = await Promise.all([a.send(), a.send(), a.send()]);
  expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
  expect(replies.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
  expect(mocks.speak).toHaveBeenCalledTimes(1);
  expect((await a.read()).current).toHaveLength(1);
  expect((await b.read()).current).toHaveLength(0);
  expect((await b.send({ revision: a.initial.revision })).status).toBe(409);
  expect((await b.send()).status).toBe(201);
  expect(mocks.speak).toHaveBeenCalledTimes(2);
});
it('does not auto-resubmit after storage failure; retries require the latest status', async () => {
  const a = await sample();
  mocks.store.mockResolvedValueOnce(null);
  expect((await a.send()).status).toBe(502);
  const row = (await a.read()).current[0];
  expect(row).toMatchObject({ audioUrl: null, state: 'failed' });
  expect((await a.send()).status).toBe(409);
  expect(mocks.speak).toHaveBeenCalledTimes(1);
  expect((await a.send({ retryAt: row.recordedAt })).status).toBe(201);
  expect((await a.read()).current[0].state).toBe('ready');
  expect(mocks.speak).toHaveBeenCalledTimes(2);
});
it('never mistakes a demo or a different language for a playable current real sample', async () => {
  const a = setup();
  await createAsset({
    projectId: a.id,
    name: '剧本',
    type: 'script',
    data: { shots: [{ shotNumber: 1, dialogue: 'Welcome home.' }] },
  });
  const read = async () => (await GET(a.request(a.owner), a.ctx)).json();
  await setProjectLanguage(a.id, 'en');
  const en = await read();
  expect(en.line.language).toBe('en-US');
  expect(
    (
      await POST(
        a.request(a.owner, {
          shot: 1,
          authorized: true,
          voice: 'young_male_cn',
          revision: en.line.revision,
          emotion: '中性',
        }),
        a.ctx,
      )
    ).status,
  ).toBe(201);
  await setProjectLanguage(a.id, 'fr');
  const fr = await read();
  expect(fr.line.language).not.toBe('en-US');
  expect(fr.history[0].reason).toBe('语言变化');
  vi.stubEnv('MOCK_ENGINES', '1');
  const demo = await read();
  expect(demo.line.estimatedCny).toBe(0);
  expect(demo.history[0].reason).toBe('模式变化');
  expect(demo.current).toHaveLength(0);
});
