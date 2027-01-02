import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset, listAssetsByType, updateAssetBySelector } from '@/lib/repos/asset-repo';
import { GET, PATCH, POST } from '@/app/api/projects/[id]/localize/route';
import {
  applyLines,
  compareLines,
  snapshot,
  translationNeighbor,
  type History,
} from '@/lib/language-editions';
import { saveEdition } from '@/lib/repos/editions';
const llm = vi.hoisted(() => vi.fn());
vi.mock('@/lib/llm-client', () => ({ callLLMWithFallback: llm }));
const story = {
  title: '来信',
  shots: [
    {
      shotId: 'a',
      shotNumber: 1,
      dialogue: '先别走。',
      narration: '天就要亮了。',
      visualPrompt: 'portrait',
      characters: ['甲'],
    },
    { shotId: 'b', shotNumber: 2, dialogue: '我留下。', characters: ['乙'] },
  ],
};
const english = {
  title: 'The Letter',
  shots: [
    {
      shotId: 'a',
      shotNumber: 1,
      dialogue: 'Please wait for me.',
      narration: 'The sun is coming up.',
      visualPrompt: 'should not be imported',
    },
    { shotId: 'b', shotNumber: 2, dialogue: 'I will stay here.' },
  ],
};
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
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,script_language) VALUES(?,?,'译制','active',?,?,'zh')",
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
    return new Request('http://localhost/api/projects/' + id + '/localize', {
      method: body === undefined ? 'GET' : (body as { action?: string }).action ? 'PATCH' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
async function project() {
  const s = setup();
  await createAsset({ projectId: s.id, type: 'script', name: 'script', data: story });
  const read = async () => (await (await GET(s.request(s.owner), s.ctx)).json()) as History;
  const save = (lang = 'en', translated = english) =>
    saveEdition(s.id, s.owner, lang, { kind: 'generate', original: story, translated, apply: false });
  const finalize = (h: History, lang: string, id: string) =>
    PATCH(
      s.request(s.owner, { action: 'finalize', language: lang, edition: id, revision: h.revision }),
      s.ctx,
    );
  return { ...s, read, save, finalize };
}
it('译句编辑按当前主稿顺序取前后镜，跳过被删原句并保留旧版镜号', () => {
  const shots = ['a', 'b', 'c', 'd'].map((shotId, i) => ({ shotId, shotNumber: i + 1, dialogue: shotId }));
  const saved = snapshot({ shots }, { shots: shots.map((s) => ({ ...s, dialogue: s.shotId + '译' })) });
  const now = snapshot({
    shots: [
      { ...shots[3], shotNumber: 20 },
      { ...shots[1], shotNumber: 10 },
      { shotId: 'e', shotNumber: 3, narration: '新旁白' },
      { ...shots[0], shotNumber: 4 },
    ],
  });
  const lines = compareLines(saved, now);
  const b = lines.find((l) => l.key === 's:b/dialogue')!;
  expect(translationNeighbor(b, lines, -1)).toEqual({
    shot: 20,
    field: 'dialogue',
    source: 'd',
    target: 'd译',
    issue: '',
  });
  expect(translationNeighbor(b, lines, 1)).toEqual({
    shot: 3,
    field: 'narration',
    source: '新旁白',
    target: '',
    issue: '新增原句',
  });
  expect(translationNeighbor(lines[2], lines, 1)).toBeUndefined();
  expect(translationNeighbor(lines[3], lines, -1)).toBeUndefined();
  expect(b.shot).toBe(2);
  expect(saved.pairs.map((line) => line.source)).toEqual(['a', 'b', 'c', 'd']);
});

it('相邻镜只展示当前原文，保留同字段优先级，不复用过期译句或跨过无台词镜头', () => {
  const saved = snapshot(story, story);
  const changed = { ...story.shots[0], dialogue: '换一条路。' };
  const lines = compareLines(saved, snapshot({ shots: [changed, story.shots[1]] }));
  const b = lines.find((l) => l.key === 's:b/dialogue')!;
  expect(translationNeighbor(b, lines, -1)).toEqual({
    shot: 1,
    field: 'dialogue',
    source: '换一条路。',
    target: '',
    issue: '原句有改动',
  });
  expect(translationNeighbor(lines[0], lines, 1)).toBeUndefined();
  const quiet = compareLines(
    saved,
    snapshot({ shots: [changed, { shotNumber: 99, shotId: 'quiet' }, story.shots[1]] }),
  );
  expect(translationNeighbor(quiet[quiet.length - 1], quiet, -1)).toBeUndefined();
  const legacy = compareLines(saved, snapshot(story), true);
  expect(translationNeighbor(legacy[legacy.length - 1], legacy, -1)).toBeUndefined();
});

it('matches stable ids after a reorder and identifies only changed, deleted or new lines', () => {
  const saved = snapshot(story, english);
  const current = {
    ...story,
    shots: [
      { ...story.shots[1], shotNumber: 1 },
      { ...story.shots[0], shotNumber: 2, characters: ['丙'] },
    ],
  };
  const merged = applyLines(current, saved);
  expect(merged.shots[0].dialogue).toBe(english.shots[1].dialogue);
  expect(merged.shots[1].characters).toEqual(['丙']);
  expect(merged.shots[1].visualPrompt).toBe('portrait');
  const reordered = compareLines(saved, snapshot(current));
  expect(reordered.every((line) => !line.issue)).toBe(true);
  expect(reordered.map((line) => [line.shot, line.movedTo])).toEqual([
    [null, undefined],
    [1, 2],
    [1, 2],
    [2, 1],
  ]);
  for (const unresolved of [
    compareLines(saved, null),
    compareLines(saved, snapshot(current), true),
    compareLines(saved, snapshot(story)),
    compareLines(saved, snapshot({ shots: [{ shotId: 'z', shotNumber: 1, dialogue: '下一站' }] })),
  ])
    expect(unresolved.every((line) => line.movedTo === undefined)).toBe(true);
  current.shots[1].dialogue = '别着急。';
  expect(compareLines(saved, snapshot(current)).find((line) => line.issue)).toMatchObject({
    shot: 1,
    movedTo: 2,
    issue: '原句有改动',
  });
  expect(
    compareLines(saved, snapshot(current))
      .filter((l) => l.issue)
      .map((l) => l.key),
  ).toEqual(['s:a/dialogue']);
  expect(() => applyLines(current, saved)).toThrow('源稿');
  expect(
    compareLines(saved, snapshot({ shots: [{ shotId: 'c', shotNumber: 1, dialogue: '末班车' }] })).map(
      (l) => l.issue,
    ),
  ).toEqual(['原句已移除', '原句已移除', '原句已移除', '原句已移除', '新增原句']);
});
it('rejects swapped, incomplete or ambiguous translations and never guesses a legacy correspondence', () => {
  expect(() => snapshot(story, { ...english, shots: english.shots.slice().reverse() })).toThrow();
  expect(() =>
    snapshot(story, { ...english, shots: [{ ...english.shots[0], narration: '' }, english.shots[1]] }),
  ).toThrow();
  expect(() => snapshot({ ...story, shots: [story.shots[1], story.shots[1]] })).toThrow();
  const old = {
    shots: [
      { shotNumber: 2, dialogue: '好' },
      { shotNumber: 1, dialogue: '走' },
    ],
  };
  expect(
    compareLines(snapshot(old, old), snapshot({ shots: old.shots.slice().reverse() })).every(
      (l) => l.issue === '旧镜号需确认',
    ),
  ).toBe(true);
});
it('keeps independent finals across regeneration, checks edit races and never calls the model on approval', async () => {
  llm.mockReset();
  const { read, save, finalize, id } = await project();
  const scope = (await read()).draftScope;
  expect(scope).toMatch(/^[a-f0-9]{64}$/);
  const first = await save();
  expect((await read()).draftScope).toBe(scope);
  const ja = await save('ja', {
    ...english,
    title: '手紙',
    shots: [
      { ...english.shots[0], dialogue: '少し待って。', narration: 'もう夜が明ける。' },
      { ...english.shots[1], dialogue: 'ここに残る。' },
    ],
  });
  const h = await read();
  expect((await finalize(h, 'ja', first.edition)).status).toBe(409);
  expect(
    (await Promise.all([finalize(h, 'en', first.edition), finalize(h, 'en', first.edition)]))
      .map((r) => r.status)
      .sort(),
  ).toEqual([200, 409]);
  expect((await finalize(await read(), 'ja', ja.edition)).status).toBe(200);
  const next = await save('en', { ...english, title: 'Mail' });
  const later = await read();
  expect(later.editions.filter((e) => e.active)).toHaveLength(2);
  expect(later.editions.find((e) => e.id === next.edition)?.parent).toBe(first.edition);
  const work = async () =>
    JSON.parse((await listAssetsByType(id, 'script')).find((r) => r.name === 'script-en')!.data);
  expect((await work()).title).toBe('The Letter');
  expect((await finalize(later, 'en', next.edition)).status).toBe(200);
  expect((await work()).title).toBe('Mail');
  expect((await read()).editions.find((e) => e.id === first.edition)?.finalized).toBeTruthy();
  await updateAssetBySelector(
    id,
    { type: 'script', name: 'script' },
    {
      data: {
        ...story,
        shots: [{ ...story.shots[0], characters: ['丙'], narration: '下雨了。' }, story.shots[1]],
      },
    },
  );
  const newer = await read();
  expect(newer.editions.every((e) => e.lines.filter((l) => l.issue).length === 1)).toBe(true);
  expect((await finalize(newer, 'en', first.edition)).status).toBe(409);
  expect((await work()).title).toBe('Mail');
  expect(llm).not.toHaveBeenCalled();
});
it('protects reading, generation, and confirmation from collaborators and outsiders', async () => {
  llm.mockReset();
  const s = await project();
  for (const user of [s.editor, s.reader, s.stranger]) {
    expect((await GET(s.request(user), s.ctx)).status).toBe(403);
    expect((await POST(s.request(user, { language: 'en' }), s.ctx)).status).toBe(403);
    expect(
      (
        await PATCH(
          s.request(user, { action: 'finalize', language: 'en', edition: 'x', revision: 'x' }),
          s.ctx,
        )
      ).status,
    ).toBe(403);
  }
  expect((await GET(new Request('http://localhost/'), s.ctx)).status).toBe(401);
  expect(llm).not.toHaveBeenCalled();
});
it('loads a project-only script, backs up once and applies validated text without importing model metadata', async () => {
  const { id, owner, request, ctx } = setup();
  db.prepare('UPDATE projects SET script_data=? WHERE id=?').run(JSON.stringify(story), id);
  llm.mockReset().mockResolvedValue({ ok: true, content: JSON.stringify(english) });
  const result = await POST(request(owner, { language: 'en', apply: true }), ctx);
  expect(result.status).toBe(200);
  const rows = await listAssetsByType(id, 'script');
  expect(rows.map((r) => r.name).sort()).toEqual(['script', 'script-en', 'script-original']);
  expect(JSON.parse(rows.find((r) => r.name === 'script-original')!.data).title).toBe('来信');
  const live = JSON.parse(
    (db.prepare('SELECT script_data FROM projects WHERE id=?').get(id) as { script_data: string })
      .script_data,
  );
  expect(live.title).toBe('The Letter');
  expect(live.shots[0].visualPrompt).toBe('portrait');
  expect(llm).toHaveBeenCalledTimes(1);
});
it('preserves an existing legacy edition as read-only and rejects a stale model result', async () => {
  const { id, owner, request, ctx, read, save, finalize } = await project();
  await createAsset({ projectId: id, type: 'script', name: 'script-en', data: english });
  await save('en', { ...english, title: 'Mail' });
  const h = await read();
  const old = h.editions.find((e) => e.legacy)!;
  expect(old.lines[0].target).toBe('The Letter');
  expect((await finalize(h, 'en', old.id)).status).toBe(409);
  llm.mockReset().mockImplementationOnce(async () => {
    await updateAssetBySelector(
      id,
      { type: 'script', name: 'script' },
      { data: { ...story, title: '春天' } },
    );
    return { ok: true, content: JSON.stringify(english) };
  });
  expect((await POST(request(owner, { language: 'en' }), ctx)).status).toBe(409);
  expect((await read()).editions).toHaveLength(2);
});

it('does not bill a second generation through apply when this language is already final', async () => {
  llm.mockReset();
  const { read, save, finalize, request, owner, ctx } = await project();
  const first = await save();
  expect((await finalize(await read(), 'en', first.edition)).status).toBe(200);
  expect((await POST(request(owner, { language: 'en', apply: true }), ctx)).status).toBe(409);
  expect(llm).not.toHaveBeenCalled();
  expect((await read()).editions).toHaveLength(1);
});

it('selects the latest draft when two generations complete in the same millisecond', async () => {
  const { save, read } = await project();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const first = await save();
    const second = await save('en', { ...english, title: 'Second' });
    const h = await read();
    expect(h.editions[0].created).toBe(h.editions[1].created);
    expect(h.editions.map((e) => e.id)).toEqual([second.edition, first.edition]);
  } finally {
    vi.useRealTimers();
  }
});

const lineChange = { key: 's:a/dialogue', source: '先别走。', segments: ['Wait.', 'Please stay.'] };
async function revise(
  s: Awaited<ReturnType<typeof project>>,
  h: History,
  edition: string,
  change: unknown = lineChange,
  user = s.owner,
  language = 'en',
) {
  return PATCH(s.request(user, { action: 'revise', language, edition, revision: h.revision, change }), s.ctx);
}
it('preserves the parent, shared working text and original shot id when splitting or merging one translated line', async () => {
  const s = await project();
  const first = await s.save();
  expect((await s.finalize(await s.read(), 'en', first.edition)).status).toBe(200);
  const before = await s.read();
  const changed = await revise(s, before, first.edition);
  expect(changed.status).toBe(200);
  const child = await changed.json();
  const next = await s.read();
  expect(next.editions).toHaveLength(2);
  const [newer, older] = next.editions;
  expect(older).toEqual(before.editions[0]);
  expect(newer).toMatchObject({ active: false, finalized: null, parent: first.edition, id: child.edition });
  expect(newer.lines.map((l) => l.key)).toEqual(older.lines.map((l) => l.key));
  expect(newer.lines.find((l) => l.key === lineChange.key)?.target).toBe('Wait.\nPlease stay.');
  expect(newer.lines.filter((l) => l.key !== lineChange.key)).toEqual(
    older.lines.filter((l) => l.key !== lineChange.key),
  );
  const work = async () =>
    JSON.parse((await listAssetsByType(s.id, 'script')).find((a) => a.name === 'script-en')!.data);
  expect((await work()).shots[0].dialogue).toBe(english.shots[0].dialogue);
  expect((await s.finalize(next, 'en', child.edition)).status).toBe(200);
  expect((await work()).shots[0]).toMatchObject({ shotId: 'a', dialogue: 'Wait.\nPlease stay.' });
  const merged = await revise(s, await s.read(), child.edition, { ...lineChange, segments: ['Just wait.'] });
  expect(merged.status).toBe(200);
  expect((await s.read()).editions[0].lines.find((l) => l.key === lineChange.key)?.target).toBe('Just wait.');
  expect((await work()).shots[0].dialogue).toBe('Wait.\nPlease stay.');
  expect(llm).not.toHaveBeenCalled();
});
it('rejects a stale, cross-language or unowned revision, and avoids duplicate saves', async () => {
  const s = await project();
  const first = await s.save(),
    h = await s.read();
  for (const user of [s.editor, s.reader, s.stranger])
    expect((await revise(s, h, first.edition, lineChange, user)).status).toBe(403);
  expect((await revise(s, h, first.edition, lineChange, s.owner, 'ja')).status).toBe(409);
  const responses = await Promise.all([revise(s, h, first.edition), revise(s, h, first.edition)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await s.read()).editions).toHaveLength(2);
});
it('rejects missing lines, malformed segments and unchanged edits without adding versions', async () => {
  const s = await project();
  const first = await s.save(),
    h = await s.read();
  for (const segments of [
    [],
    [''],
    ['x', 4],
    ['x\nfoo'],
    ['x\u0000'],
    ['y'.repeat(4097)],
    Array(13).fill('x'),
    [english.shots[0].dialogue],
  ])
    expect((await revise(s, h, first.edition, { ...lineChange, segments })).status).toBe(400);
  expect((await revise(s, h, first.edition, { ...lineChange, key: 's:a/visualPrompt' })).status).toBe(409);
  expect((await revise(s, h, first.edition, null)).status).toBe(400);
  expect((await s.read()).editions).toHaveLength(1);
});
it('rebinds only the acknowledged source line and keeps other changed lines pending', async () => {
  const s = await project();
  const first = await s.save(),
    before = await s.read();
  await updateAssetBySelector(
    s.id,
    { type: 'script', name: 'script' },
    {
      data: {
        ...story,
        shots: [{ ...story.shots[0], dialogue: '等一下。', narration: '下雨。' }, story.shots[1]],
      },
    },
  );
  const current = await s.read();
  expect((await revise(s, before, first.edition)).status).toBe(409);
  expect((await revise(s, current, first.edition)).status).toBe(409);
  expect((await revise(s, current, first.edition, { ...lineChange, source: '等一下。' })).status).toBe(200);
  const updated = await s.read();
  expect(updated.editions[0].lines.filter((l) => l.issue).map((l) => l.key)).toEqual(['s:a/narration']);
  expect((await s.finalize(updated, 'en', updated.editions[0].id)).status).toBe(409);
});
it('maps a revised line by shot identity after reordering and refuses an uncertain numbered-only shot', async () => {
  const s = await project();
  const first = await s.save();
  const reverse = {
    ...story,
    shots: [
      { ...story.shots[1], shotNumber: 1 },
      { ...story.shots[0], shotNumber: 2 },
    ],
  };
  await updateAssetBySelector(s.id, { type: 'script', name: 'script' }, { data: reverse });
  const edited = await revise(s, await s.read(), first.edition);
  expect(edited.status).toBe(200);
  const { edition } = await edited.json();
  expect((await s.finalize(await s.read(), 'en', edition)).status).toBe(200);
  const work = JSON.parse((await listAssetsByType(s.id, 'script')).find((a) => a.name === 'script-en')!.data);
  expect(work.shots[1]).toMatchObject({ shotId: 'a', dialogue: 'Wait.\nPlease stay.' });
  const { reviseTranslation } = await import('@/lib/language-editions');
  const legacy = snapshot({ shots: [{ shotNumber: 1, dialogue: '先别走。' }] });
  const newOrder = snapshot({
    shots: [
      { shotNumber: 2, dialogue: '请问' },
      { shotNumber: 1, dialogue: '先别走。' },
    ],
  });
  expect(() => reviseTranslation(legacy, newOrder, { ...lineChange, key: 'n:1/dialogue' })).toThrow(
    /对应关系/,
  );
});
