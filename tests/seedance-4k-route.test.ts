/**
 * 单镜 4K 重渲(v13.31):配了方舟 Seedance 就用它,带上分镜图和这一镜每个人的图;没配才用可灵(只收首帧)。
 * 真路由 + 真测试库;两个引擎换成记录入参的替身。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({ seed: [] as Array<{ prompt: string; o: any }>, kling: [] as Array<{ frame: string; opts: any }>, cost: undefined as number | undefined, dropRefs: '' as '' | 'privacy' | 'inline', budget: { allow: true, guard: { message: '' } } as any, budgetAsked: [] as number[] }));
vi.mock('@/lib/budget-enforce', () => ({ assertBudget: vi.fn(async (o: { pendingCostCny?: number }) => { h.budgetAsked.push(o.pendingCostCny ?? 0); return h.budget; }) }));
vi.mock('@/lib/auth-guard', () => ({ requireProjectAccess: vi.fn(async () => ({ ok: true, userId: 'u-s4k' })) }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'u-s4k' }) }));
vi.mock('@/lib/plan-gate', () => ({ checkPlan: () => ({ ok: true, userId: 'u-s4k', current: 'pro', required: 'pro' }), planRejection: () => new Response('no', { status: 402 }) }));
vi.mock('@/lib/config', async (orig) => {
  const m = await orig<typeof import('@/lib/config')>();
  return { ...m, API_CONFIG: { ...m.API_CONFIG, keling: { apiKey: 'k', baseURL: 'https://kling.test' } } };
});
vi.mock('@/services/seedance-ark.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/seedance-ark.service')>('@/services/seedance-ark.service');
  return { ...actual, SeedanceArkService: class { async generateVideo(prompt: string, o: any) { h.seed.push({ prompt, o }); return { videoUrl: 'https://out.test/seed4k.mp4', taskId: 't', model: o.model, resolution: '4k', estCostCny: h.cost, completionTokens: 822000, ...(h.dropRefs ? { refsDropped: h.dropRefs } : {}) }; } } };
});
vi.mock('@/services/kling.service', () => ({
  KlingService: class { async regenerateShotAt4K(frame: string, _p: string, opts: any) { h.kling.push({ frame, opts }); return 'https://out.test/kling4k.mp4'; } },
}));

import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { storagePut } from '@/lib/storage';

const PNG = (tail: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from(tail)]);
const inline = (tail: string) => `data:image/png;base64,${PNG(tail).toString('base64')}`;
let LIN = ''; let LU = ''; let FRAME = '';

beforeAll(async () => {
  [LIN, LU, FRAME] = await Promise.all(['s4-lin', 's4-lu', 's4-frame'].map(async (t) => (await storagePut(PNG(t), 'image/png', '.png')).url));
  db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES ('u-s4k','s4k@test.local','x','s4k','user',?)").run(now());
});
const ENV = ['SEEDANCE_ARK_API_KEY', 'SEEDANCE_ARK_MODEL', 'SEEDANCE_ARK_4K_MODEL', 'REGEN_4K_ENGINE'] as const;
beforeEach(() => { h.seed.length = 0; h.kling.length = 0; h.cost = undefined; h.dropRefs = ''; h.budget = { allow: true, guard: { message: '' } }; h.budgetAsked.length = 0; for (const k of ENV) delete process.env[k]; process.env.SEEDANCE_ARK_API_KEY = 'k'; });
afterEach(() => { for (const k of ENV) delete process.env[k]; });

const mk = async (locked: unknown[], shots: string[][]) => {
  const id = `s4-${nanoid(6)}`;
  db.prepare("INSERT INTO projects (id, user_id, title, status, aspect, primary_character_ref, locked_characters, created_at, updated_at) VALUES (?, 'u-s4k', 't', 'draft', '9:16', ?, ?, ?, ?)")
    .run(id, (locked[0] as any)?.imageUrl ?? null, JSON.stringify(locked), now(), now());
  for (const [n, u] of [['林晚', 'https://cdn.example/sheet-lin.png'], ['陆沉', 'https://cdn.example/sheet-lu.png'], ['奶奶', 'https://cdn.example/sheet-gran.png']]) {
    await createAsset({ projectId: id, type: 'character', name: n, data: {}, mediaUrls: [u] });
  }
  await createAsset({ projectId: id, type: 'script', name: 's', data: { shots: shots.map((c, i) => ({ shotNumber: i + 1, characters: c })) } });
  for (let i = 1; i <= shots.length; i++) await createAsset({ projectId: id, type: 'storyboard', name: `Shot ${i}`, shotNumber: i, data: { description: 'rain' }, mediaUrls: [FRAME] });
  return id;
};
const LOCKED = () => [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }, { name: '陆沉', role: 'antagonist', cw: 90, imageUrl: LU }];
const regen = async (id: string, shotNumber = 1) => {
  const { POST } = await import('@/app/api/projects/[id]/regenerate-shot-4k/route');
  const res = await POST(new Request(`http://localhost/api/projects/${id}/regenerate-shot-4k`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shotNumber }) }) as any, { params: Promise.resolve({ id }) });
  return { status: res.status, text: await res.text() };
};

describe('4K 重渲走方舟 Seedance', () => {
  it('**带上分镜图和这一镜每个人的图**(都转成内嵌图),分辨率 4k,画幅跟项目;页面上说带了谁', async () => {
    const id = await mk(LOCKED(), [['陆沉', '林晚']]);
    const r = await regen(id);
    expect(r.text).toContain('"type":"completed"');
    expect(h.kling).toEqual([]);
    expect(h.seed).toHaveLength(1);
    const o = h.seed[0].o;
    expect(o.firstFrame).toBe(inline('s4-frame'));
    expect(o.subjects.map((s: any) => [s.name, s.imageUrl])).toEqual([['陆沉', inline('s4-lu')], ['林晚', inline('s4-lin')]]);
    expect(o, '4K 默认跟默认型号走:2.5 标准版').toMatchObject({ resolution: '4k', aspectRatio: '9:16', durationSec: 5, model: 'doubao-seedance-2-5-260628' });
    const { maxDuration } = await import('@/app/api/projects/[id]/regenerate-shot-4k/route');
    expect(o.maxPolls * (o.pollMs ?? 5000), '轮询要在路由超时前结束,不然片子出来了也存不进库').toBeLessThan(maxDuration * 1000);
    expect(o.maxPolls * 5000, '也别短到正常 4K(实测约 5.5 分钟)等不完').toBeGreaterThan(10 * 60_000);
    expect(r.text).toMatch(/Seedance · 4K.*带上这一镜 2 个角色的图\(陆沉、林晚\)/);
    expect(r.text).toContain('seedance-4k:doubao-seedance-2-5-260628');
    expect(r.text).not.toContain('拒收这一镜的角色图');
  });
  it('这一镜只有没传图的角色:用他的定妆图;镜头里没人:不带角色图,按首帧出', async () => {
    const id = await mk(LOCKED(), [['奶奶'], []]);
    await regen(id, 1);
    expect(h.seed[0].o.subjects.map((s: any) => s.imageUrl)).toEqual(['https://cdn.example/sheet-gran.png']);
    expect((await regen(id, 2)).text).toMatch(/没有角色图|带上这一镜/);
  });
  it('角色图被方舟判含真人脸、改成只用分镜图出的:页面上说清楚', async () => {
    const id = await mk(LOCKED(), [['林晚']]);
    h.dropRefs = 'privacy';
    const r = await regen(id);
    expect(r.text).toContain('"type":"completed"');
    expect(r.text).toMatch(/第 1 镜:Seedance 拒收这一镜的角色图\(判为含真人人脸/);
    h.dropRefs = 'inline';
    expect((await regen(id)).text, '网关的参考图只收公网地址').toMatch(/第 1 镜:Seedance 拒收这一镜的角色图\(它的参考图只收公网地址,本机存的图片带不上\).*配 S3/);
  });
  it('4K 型号可单独配;配成出不了 4K 的型号直接 422 说清楚,不去调', async () => {
    const id = await mk(LOCKED(), [['林晚']]);
    process.env.SEEDANCE_ARK_4K_MODEL = 'doubao-seedance-2-0-260128';
    await regen(id);
    expect(h.seed[0].o.model).toBe('doubao-seedance-2-0-260128');
    process.env.SEEDANCE_ARK_4K_MODEL = 'doubao-seedance-2-0-fast-260128';
    const r = await regen(id);
    expect(r.status).toBe(422);
    expect(r.text).toMatch(/不出 4K/);
    expect(h.seed).toHaveLength(1);
  });
  it('**先过预算**:超了 402 不调引擎;出片后按上游 token 算出的花费记账(原来这条不查也不记账)', async () => {
    const id = await mk(LOCKED(), [['林晚']]);
    const { db: d } = await import('@/lib/db');
    d.prepare('DELETE FROM cost_log WHERE user_id = ?').run('u-s4k');
    h.cost = 25.48;
    await regen(id);
    const rows = d.prepare('SELECT engine, resolution, cost_cny FROM cost_log WHERE user_id = ? AND project_id = ?').all('u-s4k', id) as any[];
    expect(rows).toEqual([{ engine: 'video-seedance-4k:doubao-seedance-2-5-260628', resolution: '4k', cost_cny: 25.48 }]);
    const bill = d.prepare('SELECT metadata FROM cost_log WHERE user_id = ? AND project_id = ?').get('u-s4k', id) as {metadata: string};
    expect(JSON.parse(bill.metadata).completionTokens).toBe(822000);
    h.budget = { allow: false, guard: { message: '本月预算用完了' } };
    const r = await regen(id);
    expect(r.status).toBe(402);
    expect(r.text).toContain('本月预算用完了');
    expect(h.seed).toHaveLength(1);
    expect(h.budgetAsked.at(-1)).toBeGreaterThan(20);
  });
  it('4K 估价:Seedance 2.0 标准版 5 秒约 ¥25(真测账单 98 万 token ≈ ¥25.48),2.5 标准版约 ¥30,可灵 ¥6', async () => {
    const { estimate4kCostCny } = await import('@/lib/regen-4k-engine');
    expect(estimate4kCostCny('seedance', 5, 'doubao-seedance-2-0-260128')).toBeCloseTo(25.27, 1);
    expect(estimate4kCostCny('seedance', 5, 'doubao-seedance-2-5-260628')).toBeCloseTo(30.13, 1);
    expect(estimate4kCostCny('kling', 5)).toBe(6);
  });
  it('REGEN_4K_ENGINE=kling 强制用可灵;没配 Seedance 时用可灵(只收首帧)', async () => {
    const id = await mk(LOCKED(), [['林晚']]);
    process.env.REGEN_4K_ENGINE = 'kling';
    await regen(id);
    delete process.env.REGEN_4K_ENGINE;
    delete process.env.SEEDANCE_ARK_API_KEY;
    await regen(id);
    expect(h.seed).toEqual([]);
    expect(h.kling.map((k) => k.frame)).toEqual([inline('s4-frame'), inline('s4-frame')]);
  });
});
