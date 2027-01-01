import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { API_CONFIG } from '@/lib/config';
import { frameChoice, textAction } from '@/lib/storyboard-text-purpose';
import { storyboardGlyph } from '@/services/storyboard-glyph';
import { POST } from '@/app/api/projects/[id]/regenerate-storyboard/route';

const fixture = vi.hoisted(() => ({ generate: vi.fn(), budget: vi.fn(), demo: false }));
vi.mock('@/services/demo-orchestrator', async source => ({
  ...await source<typeof import('@/services/demo-orchestrator')>(), isDemoMode: () => fixture.demo,
}));
vi.mock('@/services/qwen-glyph', async source => ({
  ...await source<typeof import('@/services/qwen-glyph')>(), generateGlyphImage: fixture.generate,
}));
vi.mock('@/lib/asset-storage', async source => ({
  ...await source<typeof import('@/lib/asset-storage')>(), persistAsset: async (url: string) => ({ url }),
}));
vi.mock('@/lib/budget-enforce', async source => ({
  ...await source<typeof import('@/lib/budget-enforce')>(), assertBudget: fixture.budget,
}));
const wording = '风雨茶馆';
const oldKey = API_CONFIG.qingyuntop.apiKey;
beforeEach(() => {
  fixture.demo = false;
  fixture.generate.mockReset().mockResolvedValue('https://example.invalid/board.png');
  fixture.budget.mockReset().mockResolvedValue({ allow: true });
  vi.stubEnv('MOCK_ENGINES','0');
  vi.stubEnv('IMAGE_SEEDREAM_DISABLE','1');
  vi.stubEnv('QWEN_IMAGE_WORKSPACE_ID','fixture');
  vi.stubEnv('QWEN_IMAGE_API_KEY','fixture');
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('unexpected call'); }));
});
afterEach(() => {
  API_CONFIG.qingyuntop.apiKey = oldKey;
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

function project() {
  const userId = nanoid(), id = nanoid();
  db.prepare("INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','owner','member',?)")
    .run(userId, userId + '@example.invalid', now());
  db.prepare("INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'sample','active',?,?)")
    .run(id,userId,now(),now());
  const auth = signToken({ id: userId, role: 'user' });
  const request = (data: object) => POST(new NextRequest('http://localhost/api/projects/' + id + '/regenerate-storyboard', {
    method: 'POST', headers: { authorization: 'Bearer ' + auth },
    body: JSON.stringify({ shotNumber: 1, textPurpose: 'frame', useCref: false, useStyleBible: false, ...data }),
  }), { params: Promise.resolve({ id }) });
  return { id, request };
}
const body = { customPrompt: '山路尽头的小店招牌 --no text', onScreenText: wording };
it('distinguishes scene text, timed subtitles and a wordmark with identical content', () => {
  const choice = frameChoice(['seedream','qwen-image'], 2);
  expect(textAction('frame', wording, choice)).toMatchObject({ generate: true, reason: expect.stringContaining('Seedream') });
  expect(textAction('subtitle', wording, choice)).toMatchObject({ generate: false, reason: expect.stringContaining('时间轴') });
  expect(textAction('logo', wording, choice)).toMatchObject({ generate: false, reason: expect.stringContaining('透明') });
  expect(textAction('frame', ' ', choice).generate).toBe(false);
});
it('never loses a reference or a sketch to reach a text-only engine', () => {
  expect(storyboardGlyph([],false,0).engine).toBe('qwen-image');
  expect(storyboardGlyph(['https://example.invalid/a'],false,0).engine).toBeNull();
  expect(storyboardGlyph([],true,0).engine).toBeNull();
  expect(storyboardGlyph([],false,1).engine).toBeNull();
  vi.stubEnv('IMAGE_SEEDREAM_DISABLE','0');
  API_CONFIG.qingyuntop.apiKey = 'fixture';
  expect(storyboardGlyph(['https://example.invalid/a'],false,0).engine).toBe('seedream');
  expect(storyboardGlyph(Array(5).fill('https://example.invalid/a'),false,0).engine).toBeNull();
  fixture.demo = true;
  expect(storyboardGlyph([],false,0).engine).toBeNull();
});
it('previews without text, submits one literal to the reviewed engine and saves the expected proof', async () => {
  const { id, request } = project();
  const referenceReview = await (await request({ previewReferences: true })).json();
  expect(referenceReview.glyph.engine).toBe('qwen-image');
  expect(JSON.stringify(referenceReview)).not.toContain(wording);
  expect(fixture.generate).not.toHaveBeenCalled();
  const response = await request({ ...body, referenceReview });
  expect(await response.text()).toContain('"type":"complete"');
  expect(fixture.generate).toHaveBeenCalledOnce();
  const prompt = fixture.generate.mock.calls[0][0];
  expect(prompt).toContain('「风雨茶馆」');
  expect(prompt).not.toMatch(/no text|no letters|no chinese/i);
  const row = db.prepare("SELECT data FROM project_assets WHERE project_id=? AND type='storyboard'").get(id) as {data: string};
  expect(JSON.parse(row.data).onScreenText).toBe(wording);
  expect(fixture.budget).toHaveBeenCalledOnce();
  const logs = db.prepare('SELECT metadata FROM cost_log WHERE project_id=?').all(id) as {metadata:string}[];
  expect(logs).toHaveLength(1);
  expect(JSON.parse(logs[0].metadata)).toMatchObject({ glyphEngine: 'qwen-image', basis: 'estimate' });
});
it('refuses unsupported purposes, missing review, stale capability and budget denial before dispatch', async () => {
  const { request } = project();
  for (const textPurpose of ['logo', 'subtitle', 'frame', 'unknown']) expect((await request({ ...body, textPurpose })).status).toBe(400);
  const referenceReview = await (await request({ previewReferences: true })).json();
  fixture.budget.mockResolvedValue({ allow: false });
  expect((await request({ ...body, referenceReview })).status).toBe(402);
  vi.stubEnv('MOCK_ENGINES','1');
  expect((await request({ ...body, referenceReview })).status).toBe(409);
  expect(fixture.generate).not.toHaveBeenCalled();
});
it('stops after a rejected glyph request without silently paying a second engine', async () => {
  const { request } = project();
  fixture.generate.mockRejectedValue(new Error('private error detail'));
  const referenceReview = await (await request({ previewReferences: true })).json();
  const events = await (await request({ ...body, referenceReview })).text();
  expect(events).toContain('已停止');
  expect(events).not.toContain('private error detail');
  expect(fixture.generate).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
