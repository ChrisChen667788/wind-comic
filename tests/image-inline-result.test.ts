/**
 * issue #11 后续:GPT Image / Gemini 经图像注册表返回 **base64 内嵌真图**(`data:image/png;base64,…`)。
 * 调用方一直拿「data: 开头」判占位图(旧出图路径全挂时返回的是 `data:image/svg+xml,…`,不是 base64),
 * 于是选了这两家引擎时:九宫格候选、分镜重生、草图都报「返回空 / mock」,编排器里的角色图 / 场景图被挤出参考链。
 * 修法在出口:编排器出图拿到 base64 真图先落盘换站内地址;占位图原样(调用方的占位判断照旧成立)。
 * 试拍 / 引擎对比的首帧(lib/preview-frame)不再依赖 MJ。
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/app/api/auth/lib', async (orig) => ({ ...(await orig<typeof import('@/app/api/auth/lib')>()), getUserFromRequest: () => ({ sub: 'u-iir' }) }));

const mj = vi.hoisted(() => ({ calls: [] as any[] }));
vi.mock('@/services/midjourney.service', async (orig) => ({
  ...(await orig<typeof import('@/services/midjourney.service')>()),
  hasMidjourney: () => mj.calls !== null,
  MidjourneyService: class { async generateImage(prompt: string, o: any) { mj.calls.push({ prompt, o }); return 'https://cdn.example/mj.png'; } },
}));

import { db, now } from '@/lib/db';

const PNG_B64 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from('inline-real-image')]).toString('base64');
const PID = `p-iir-${Date.now()}`;
let clear: (() => void) | null = null;

beforeAll(() => {
  db.prepare(`INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES ('u-iir', 'iir@test.local', 'x', 'iir', 'user', ?)`).run(now());
  db.prepare(`INSERT OR IGNORE INTO projects (id, user_id, title, status, aspect, created_at, updated_at) VALUES (?, 'u-iir', 't', 'draft', '9:16', ?, ?)`).run(PID, now(), now());
});
afterEach(() => { clear?.(); clear = null; delete process.env.PLUGIN_CHAIN_MODE; });

/** 只留一家桩引擎(像 GPT Image:返回 base64 内嵌图) */
const onlyB64Engine = async (calls: string[] = []) => {
  await import('@/lib/image-providers/builtins');
  const { registerImageProvider, clearImageProviders } = await import('@/lib/image-providers/registry');
  clearImageProviders();
  registerImageProvider({ id: 'gpt-image-like', name: 'x', supportsRefs: false, maxRefImages: 0, priority: 1, available: () => true,
    generate: async (i: any) => { calls.push(i.prompt); return { imageUrl: `data:image/png;base64,${PNG_B64}`, provider: 'gpt-image-like' }; } });
  clear = clearImageProviders;
  return calls;
};

// 放在最前:它要用内置的 MJ 档,后面的用例会清空注册表
describe('试拍 / 引擎对比走注册表时,MJ 照旧跳过放大', () => {
  it('**首帧是草稿出图:MJ 不放大**(原来直调 MJ 时就传 skipUpscale,省一次放大的时间和钱);整片生成照旧放大', async () => {
    await import('@/lib/image-providers/builtins');
    const { listImageProviders, clearImageProviders, registerImageProvider } = await import('@/lib/image-providers/registry');
    const mjProvider = listImageProviders().find((p) => p.id === 'mj');
    expect(mjProvider).toBeTruthy();
    clearImageProviders();
    // 内置 MJ 档的 available() 在函数里 require('@/…'),测试环境解析不了、恒为 false(吞错的 require);这里只验 generate 的传参
    registerImageProvider({ ...mjProvider!, available: () => true });
    clear = clearImageProviders;
    mj.calls.length = 0;
    const { generatePreviewFrame } = await import('@/lib/preview-frame');
    expect((await generatePreviewFrame('x', '9:16')).provider).toBe('mj');
    expect(mj.calls[0].o.skipUpscale).toBe(true);
    const { dispatchImageGenerate } = await import('@/lib/image-providers/registry');
    await dispatchImageGenerate({ prompt: 'y', aspectRatio: '9:16' }, { refCount: 0 });
    expect(mj.calls[1].o.skipUpscale, '不是草稿就不跳过').toBeUndefined();
  });
});

describe('编排器出图的出口', () => {
  it('**base64 真图:落盘换成站内地址,内容一字不差**', async () => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    await onlyB64Engine();
    const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
    const url: string = await (new HybridOrchestrator() as any).generateImage('a quiet street at dawn', { aspectRatio: '9:16', label: 'Shot 1' });
    expect(url.startsWith('data:')).toBe(false);
    expect(url).toMatch(/^\/api\/serve-file\?/);
    const { persistAsset } = await import('@/lib/asset-storage');
    const again = await persistAsset(`data:image/png;base64,${PNG_B64}`);
    expect(url, '按内容哈希存:同一张图落到同一个地址 —— 存进去的就是引擎给的那张').toBe(again?.url);
  }, 30_000);
  it('**占位图(旧路径全挂时的 SVG,不是 base64)原样返回**:调用方据此报「引擎都失败了」的判断照旧成立', async () => {
    const { makePlaceholderImage } = await import('@/lib/placeholder-provenance');
    const ph = makePlaceholderImage({ width: 10, height: 10, label: 'x' });
    expect(ph.startsWith('data:image/svg+xml,')).toBe(true);
    const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
    const o = new HybridOrchestrator() as any;
    o.doLegacyGenerateImage = async () => ph;          // 旧路径全挂
    process.env.PLUGIN_CHAIN_MODE = 'off';
    expect(await o.generateImage('x', { label: 'Shot 2' })).toBe(ph);
  }, 30_000);
});

describe('走编排器出图的路由:选了 GPT Image / Gemini 也能用(原来报「返回空 / mock」)', () => {
  it('**草图(shot-sketch generate)**:收下真图、存成这一镜的草图', async () => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    await onlyB64Engine();
    const { POST } = await import('@/app/api/projects/[id]/shot-sketch/route');
    const res = await POST(new Request(`http://t/api/projects/${PID}/shot-sketch`, { method: 'POST', body: JSON.stringify({ shotNumber: 1, mode: 'generate', sceneDescription: '清晨的老街,一位老人推着车走过' }) }) as any, { params: Promise.resolve({ id: PID }) });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(JSON.stringify(body)).not.toContain('data:image');
    expect(JSON.stringify(body)).toMatch(/\/api\/serve-file/);
  }, 30_000);
});

describe('试拍 / 引擎对比的首帧(lib/preview-frame)', () => {
  it('**不依赖 MJ**:配了哪家用哪家;base64 落盘', async () => {
    const calls = await onlyB64Engine();
    const { generatePreviewFrame } = await import('@/lib/preview-frame');
    const r = await generatePreviewFrame('an old man waters plants at dawn', '9:16');
    expect(r.provider).toBe('gpt-image-like');
    expect(r.imageUrl).toMatch(/^\/api\/serve-file\?/);
    expect(calls).toHaveLength(1);
  });
  it('一家都画不成:报错里写清楚各家的原因', async () => {
    await import('@/lib/image-providers/builtins');
    const { registerImageProvider, clearImageProviders } = await import('@/lib/image-providers/registry');
    clearImageProviders();
    registerImageProvider({ id: 'down', name: 'x', supportsRefs: false, maxRefImages: 0, priority: 1, available: () => true, generate: async () => { throw new Error('quota exhausted'); } });
    clear = clearImageProviders;
    const { generatePreviewFrame } = await import('@/lib/preview-frame');
    await expect(generatePreviewFrame('x', '16:9')).rejects.toThrow(/down: .*quota exhausted/);
  });
});
