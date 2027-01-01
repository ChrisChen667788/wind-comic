import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET, PUT } from '@/app/api/projects/[id]/address-terms/route';
import {
  createAsset,
  listProjectAssets,
  listAssetsByType,
  updateAssetBySelector,
} from '@/lib/repos/asset-repo';
import { addressLines, parseTerms, reviewTerms } from '@/lib/address-terms';
import { isGeneralAssetType } from '@/lib/asset-visibility';

const shots = [
  {
    shotNumber: 1,
    shotId: 'a',
    scriptSource: { scene: 1 },
    speaker: '遥',
    characters: ['高桥', '遥'],
    dialogue: '高老师，早。',
  },
  { shotNumber: 2, shotId: 'b', scriptSource: { scene: 2 }, speaker: '遥', dialogue: '高老师，你来啦。' },
  { shotNumber: 3, shotId: 'c', scriptSource: { scene: 2 }, speaker: '高桥', dialogue: '遥，再见。' },
  { shotNumber: 4, shotId: 'd', characters: ['高桥', '遥'], dialogue: '高老师？' },
  { shotNumber: 5, shotId: 'e', characters: ['遥'], dialogue: '高桥，你好。' },
  { shotNumber: 6, shotId: 'f', characters: ['遥'], narration: '高老师来了。' },
];
const rule = {
  speaker: '遥',
  listener: '高桥',
  aliases: ['高老师'],
  scene: null,
  address: '高橋さん',
  relationship: '重逢后',
};
const formal = { ...rule, scene: 1, address: '高橋先生', relationship: '师生' };
const lines = addressLines({ shots });
it('scopes honorifics to the ordered pair and scene regardless of list order', () => {
  for (const entries of [
    [rule, formal],
    [formal, rule],
  ]) {
    const result = reviewTerms(lines, entries);
    expect(result.map((m) => [m.line.shot, m.entry.address])).toEqual([
      [1, '高橋先生'],
      [2, '高橋さん'],
      [5, '高橋さん'],
    ]);
    expect(reviewTerms(lines, [formal]).map((m) => m.line.shot)).toEqual([1]);
  }
  expect(
    reviewTerms(lines, [{ ...rule, speaker: '高桥', listener: '遥', aliases: [] }]).map((m) => m.line.shot),
  ).toEqual([3]);
  expect(lines.find((l) => l.shot === 4)?.speaker).toBe('');
});
it('compares only the selected translation and rejects an out-of-date source', () => {
  const line = lines[0];
  const target = {
    ...line,
    field: 'dialogue' as const,
    current: line.source,
    issue: '',
    target: '高橋先生、おはよう。',
  };
  expect(reviewTerms(lines, [formal], [target])[0].matched).toBe(true);
  expect(reviewTerms(lines, [formal], [{ ...target, source: '旧稿' }])[0].target).toBe('');
  expect(reviewTerms(lines, [formal], [{ ...target, issue: '原句有改动' }])[0].matched).toBe(false);
  expect(reviewTerms(lines, [formal], [{ ...target, key: 's:other/dialogue' }])[0].target).toBe('');
});
it('validates normalized terms, alias conflicts and reasonable limits', () => {
  expect(parseTerms([{ ...rule, aliases: ['高桥', ' 高老师 ', '高老师'] }])).toEqual([rule]);
  for (const bad of [
    null,
    {},
    [undefined],
    [rule, rule],
    [rule, { ...rule, listener: '陈静' }],
    [{ ...rule, scene: 0 }],
    [{ ...rule, aliases: ['遥'] }],
    [{ ...rule, address: ' ' }],
    [{ ...rule, listener: rule.speaker }],
    [{ ...rule, relationship: 'x'.repeat(101) }],
    [{ ...rule, aliases: Array(9).fill('甲') }],
    Array(101).fill(formal),
  ])
    expect(parseTerms(bad)).toBeNull();
  expect(isGeneralAssetType(' ADDRESS-TERMS ')).toBe(false);
});

async function fixture() {
  const id = randomUUID(),
    owner = randomUUID(),
    other = randomUUID();
  for (const u of [owner, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','actor','member',?)",
    ).run(u, u + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'剧本','active',?,?)",
  ).run(id, owner, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(randomUUID(), id, other, now());
  const script = await createAsset({ projectId: id, type: 'script', name: 'script', data: { shots } });
  const submit = (body?: unknown, lang = 'ja', user: string = owner) => {
    const req = new Request('http://localhost/address-terms?language=' + lang, {
      method: body === undefined ? 'GET' : 'PUT',
      body: JSON.stringify(body),
      headers: user ? { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) } : {},
    });
    return (body === undefined ? GET : PUT)(req, { params: Promise.resolve({ id }) });
  };
  const read = async (lang = 'ja') => (await submit(undefined, lang)).json();
  return { id, owner, other, script, read, submit };
}
it('saves per language, keeps the underlying script unchanged and excludes rules from shared assets', async () => {
  const f = await fixture();
  const old = await f.read(),
    response = await f.submit({ revision: old.revision, entries: [formal, rule] });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const book = await f.read();
  expect(book.entries).toEqual([formal, rule]);
  expect(book.revision).not.toBe(old.revision);
  expect((await f.read('ko')).entries).toEqual([]);
  expect((await f.submit({ revision: book.revision, entries: [] }, 'ko')).status).toBe(409);
  expect(await listProjectAssets(f.id)).toEqual([f.script]);
  expect((await f.submit({ revision: book.revision, entries: [] })).status).toBe(200);
  expect((await f.read()).entries).toEqual([]);
});
it('rejects wrong actors, malformed data, unavailable scenes and unsupported languages', async () => {
  const f = await fixture(),
    revision = (await f.read()).revision;
  for (const user of ['', f.other]) {
    for (const body of [undefined, { revision, entries: [rule] }]) {
      expect((await f.submit(body, 'ja', user)).status).toBe(user ? 403 : 401);
    }
  }
  for (const lang of ['', 'zh', 'constructor', 'und'])
    expect((await f.submit(undefined, lang)).status).toBe(400);
  expect((await f.submit({ revision, entries: [rule, rule] })).status).toBe(400);
  expect((await f.submit({ revision, entries: [{ ...rule, scene: 90 }] })).status).toBe(422);
  expect((await f.submit({ revision, entries: [{ ...rule, speaker: '陌生人' }] })).status).toBe(422);
  expect(await listAssetsByType(f.id, 'address-terms')).toEqual([]);
});
it('checks concurrent writes and detects a script-only scene change', async () => {
  const f = await fixture(),
    revision = (await f.read()).revision;
  const results = await Promise.all([[rule], [formal]].map((entries) => f.submit({ entries, revision })));
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const current = await f.read();
  await updateAssetBySelector(
    f.id,
    { type: 'script', name: 'script' },
    { data: { shots: [{ ...shots[0], scriptSource: { scene: 3 } }, ...shots.slice(1)] } },
  );
  expect((await f.submit({ revision: current.revision, entries: [] })).status).toBe(409);
  expect((await f.read()).entries).toEqual(current.entries);
});
it('does not overwrite a damaged record', async () => {
  const f = await fixture();
  await createAsset({ projectId: f.id, type: 'address-terms', name: 'ja', data: { entries: [null] } });
  expect((await f.submit()).status).toBe(409);
  expect((await f.submit({ revision: 'x', entries: [] })).status).toBe(409);
  expect(JSON.parse((await listAssetsByType(f.id, 'address-terms'))[0].data)).toEqual({ entries: [null] });
});
