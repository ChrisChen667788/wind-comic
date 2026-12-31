/**
 * 用户选的角色,引擎到底收到了没有(issue #2)。
 *
 * 真编排器 + 假引擎:每条断言的都是**发到引擎手里的东西**,不是「源码里出现过某个函数名」。
 * 用户上传的图按自部署的默认方式存在本机,地址是 `/api/serve-file?key=…` —— 修之前它在半路被静默丢掉,图照出。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({
  on: { fal: true, mj: false, minimax: false, kling: false, veo: false, hh: false },
  calls: [] as Array<{ engine: string; prompt: string; opts: any; frame?: string }>,
  fail: new Set<string>(),
}));

vi.mock('@/lib/config', async (orig) => {
  const m = await orig<typeof import('@/lib/config')>();
  return { ...m, API_CONFIG: {
    openai: { apiKey: '', baseURL: '', model: 'test' }, minimax: { apiKey: 'k', groupId: 'g', baseURL: 'https://api.minimaxi.com' },
    qingyuntop: { apiKey: '', baseURL: 'https://gw.test' }, veo: { apiKey: '', baseURL: '', model: '', format: 'openai' },
    keling: { apiKey: 'k', baseURL: 'https://kling.test' }, vidu: { apiKey: '', baseURL: '' }, fal: { apiKey: '' }, comfyui: { baseURL: '' },
  } };
});
const rec = (engine: string, out: string) => async (prompt: string, opts: any) => {
  h.calls.push({ engine, prompt, opts });
  if (h.fail.has(engine)) throw new Error(`${engine} down`);
  return out;
};
const recVideo = (engine: string) => async (frame: string, prompt: string, opts: any) => {
  h.calls.push({ engine, prompt, opts, frame });
  if (h.fail.has(engine)) throw new Error(`${engine} down`);
  return `https://out.test/${engine}.mp4`;
};
vi.mock('@/services/fal-flux.service', () => ({
  hasFalFlux: () => h.on.fal,
  FalFluxService: class { generateImage = rec('falflux', 'https://out.test/fal.png'); },
}));
vi.mock('@/services/midjourney.service', () => ({
  hasMidjourney: () => h.on.mj,
  MidjourneyService: class { onProgress: unknown; generateImage = rec('mj', 'https://out.test/mj.png'); },
}));
vi.mock('@/services/minimax.service', () => ({
  hasMinimax: () => h.on.minimax,
  MinimaxService: class {
    generateImageWithRefs = async (prompt: string, refs: string[], opts: any) => rec('minimax-img', 'https://out.test/mm.png')(prompt, { ...opts, refs });
    generateImage = rec('minimax-text', 'https://out.test/mmt.png');
    generateVideo = recVideo('minimax');
    isVideoAvailable = () => true;
    isImageAvailable = () => true;
  },
}));
vi.mock('@/services/kling.service', () => ({
  hasKling: () => h.on.kling,
  KlingService: class {
    generateVideo = recVideo('kling');
    generateFirstLastFrame = async (f: string, t: string, p: string, o: any) => recVideo('kling-tail')(f, p, { ...o, tail: t });
    generateVideoWithElements = async (images: string[], prompt: string, opts: any) => recVideo('kling-elements')(images[0], prompt, { ...opts, images });
  },
}));
vi.mock('@/services/veo.service', () => ({ hasVeo: () => h.on.veo, VeoService: class { generateVideo = recVideo('veo'); } }));
vi.mock('@/services/happyhorse.service', () => ({
  getHappyHorseService: () => (h.on.hh ? { generateVideo: async (prompt: string, opts: any) => recVideo('happyhorse')(opts?.imageUrl, prompt, opts) } : null),
  happyHorseAspectSupported: () => true,
}));

import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { storagePut } from '@/lib/storage';

const PNG = (tail: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from(tail)]);
const asInline = (tail: string) => `data:image/png;base64,${PNG(tail).toString('base64')}`;
/** 用户上传的两张图,都存在本机 */
let LIN = ''; let LU = ''; let SHEET_GRAN = ''; let FRAME = '';
const LIN_IN = asInline('user-lin'); const LU_IN = asInline('user-lu'); const GRAN_IN = asInline('sheet-gran'); const FRAME_IN = asInline('frame');

let Orch: any;
beforeAll(async () => {
  [LIN, LU, SHEET_GRAN, FRAME] = await Promise.all(['user-lin', 'user-lu', 'sheet-gran', 'frame'].map(async (t) => (await storagePut(PNG(t), 'image/png', '.png')).url));
  Orch = (await import('@/services/hybrid-orchestrator')).HybridOrchestrator;
}, 120_000);

const ENV = ['KLING_ELEMENTS', 'PLUGIN_CHAIN_MODE', 'MOCK_ENGINES', 'VIDEO_ENGINE_ORDER', 'GEMINI_API_KEY'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  h.calls.length = 0; h.fail.clear();
  Object.assign(h.on, { fal: true, mj: false, minimax: false, kling: false, veo: false, hh: false });
});
afterEach(() => { for (const k of ENV) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });

const LOCKED = () => [
  { name: '林晚', role: 'lead', cw: 125, imageUrl: LIN },
  { name: '陆沉', role: 'antagonist', cw: 90, imageUrl: LU },
];
function make(lock: 'two' | 'face' | 'none' = 'two') {
  const o = new Orch();
  const events: Array<[string, any]> = [];
  o.onProgress = (t: string, d: unknown) => events.push([t, d]);
  o.callLLM = async () => '';
  if (!h.on.minimax) o.minimaxService = null;   // 编排器在模块加载时就按密钥定了开关,mock 的 hasMinimax 管不到
  if (lock !== 'none') o.setPrimaryCharacterRef(LIN);
  if (lock === 'two') o.setLockedCharacters(LOCKED());
  return { o, said: () => events.filter(([t]) => t === 'agentTalk').map(([, d]) => String(d.text)), status: () => events.filter(([t]) => t === 'status').map(([, d]) => String(d.message)) };
}
const refsOf = (c: { opts: any }): string[] => c.opts?.referenceImages || c.opts?.refs || [];
const img = (o: any, prompt: string, opts: any) => o.generateImage(prompt, { label: 'Shot 1', aspectRatio: '16:9', ...opts });

describe('出图:存在本机的角色图送得到引擎手里', () => {
  it('**fal:收到的是图的内容,不是一个它打不开的站内地址**', async () => {
    await img(make().o, 'p', { cref: LIN, referenceImages: [LIN, LU] });
    expect(h.calls.map((c) => c.engine)).toEqual(['falflux']);
    expect(refsOf(h.calls[0])).toEqual([LIN_IN, LU_IN]);
  });
  it('**MiniMax 也是**', async () => {
    Object.assign(h.on, { fal: false, minimax: true });
    await img(make().o, 'p', { cref: LIN });
    expect(h.calls[0].engine).toBe('minimax-img');
    expect(refsOf(h.calls[0])).toEqual([LIN_IN]);
  });
  it('角色图排在风格图前面(引擎只锁得住第一张时,锁的是人)', async () => {
    await img(make().o, 'p', { cref: LIN, sref: 'https://cdn.example/style.png' });
    expect(refsOf(h.calls[0])).toEqual([LIN_IN, 'https://cdn.example/style.png']);
  });
  it('只有 MJ:它只收公网图 → 不发打不开的地址,并且**告诉用户没送到**(同一种情况只说一次)', async () => {
    Object.assign(h.on, { fal: false, mj: true });
    const { o, said, status } = make();
    await img(o, 'p', { cref: LIN });
    await img(o, 'p', { cref: LIN, label: 'Shot 2' });
    expect(h.calls.map((c) => c.engine)).toEqual(['mj', 'mj']);
    expect(h.calls[0].opts.cref).toBeUndefined();
    for (const list of [said(), status()]) expect(list.filter((t) => /Midjourney 只收公网图片地址/.test(t))).toHaveLength(1);
  });
  it('正常一侧:公网图照旧给 MJ,不多嘴;没有角色图时也不说', async () => {
    Object.assign(h.on, { fal: false, mj: true });
    const { o, said } = make();
    await img(o, 'p', { cref: 'https://cdn.example/a.png' });
    await img(o, 'p', {});
    expect(h.calls[0].opts.cref).toBe('https://cdn.example/a.png');
    expect(said().filter((t) => t.includes('参考图'))).toEqual([]);
  });
  it('角色图读不出来:照样出图,但要说', async () => {
    const { o, said } = make();
    await img(o, 'p', { cref: '/api/serve-file?key=abcabcabcabcabcabcabcabc' });
    expect(h.calls[0].engine).toBe('falflux');
    expect(said().join()).toMatch(/角色参考图读不出来/);
  });
});

describe('用户自己接的出图引擎(插件链)', () => {
  it('**收不了内嵌图的 provider 不选它,交回内置链 —— 而不是丢掉角色图按文字画还算成功**', async () => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    await import('@/lib/image-providers/builtins');
    const { registerImageProvider, clearImageProviders } = await import('@/lib/image-providers/registry');
    clearImageProviders();
    const got: any[] = [];
    const base = { name: 't', supportsRefs: true, maxRefImages: 4, priority: 1, available: () => true, generate: async (i: any) => { got.push(i); return { imageUrl: 'https://out.test/custom.png', provider: 'x' }; } };
    registerImageProvider({ ...base, id: 'http-only' });
    try {
      expect(await img(make().o, 'p', { cref: LIN })).toBe('https://out.test/fal.png');
      expect(got).toEqual([]);
      expect(refsOf(h.calls[0])).toEqual([LIN_IN]);
      // 公网图它收得了,照常选它
      expect(await img(make().o, 'p', { cref: 'https://cdn.example/a.png' })).toBe('https://out.test/custom.png');
      // 声明收内嵌图的:选它,图也真的给到
      registerImageProvider({ ...base, id: 'inline-ok', priority: 0, acceptsInlineRefs: true });
      expect(await img(make().o, 'p', { cref: LIN })).toBe('https://out.test/custom.png');
      expect(got.at(-1).cref).toBe(LIN_IN);
      // 收得下的那家挂了、链上还有一家只会按文字画的:有角色图时回内置链,不拿一张别人的图顶;场景图(没有角色图)照旧允许
      clearImageProviders();
      registerImageProvider({ ...base, id: 'down', acceptsInlineRefs: true, generate: async () => { throw new Error('down'); } });
      registerImageProvider({ ...base, id: 'text-only', supportsRefs: false, maxRefImages: 0, generate: async () => ({ imageUrl: 'https://out.test/text-only.png', provider: 'text-only' }) });
      expect(await img(make().o, 'p', { cref: LIN })).toBe('https://out.test/fal.png');
      expect(await img(make().o, 'p', { sref: 'https://cdn.example/style.png' })).toBe('https://out.test/text-only.png');
    } finally { clearImageProviders(); }
  });
});

describe('演示模式(MOCK_ENGINES=1)', () => {
  it('**选了本机存的角色图,也绝不碰真引擎**,不冒出「没送到」之类的提示', async () => {
    Object.assign(h.on, { fal: true, mj: true, minimax: true });
    process.env.MOCK_ENGINES = '1';
    const { clearImageProviders, registerImageProvider } = await import('@/lib/image-providers/registry');
    clearImageProviders();
    registerImageProvider({ id: 'mock-image', name: 'm', supportsRefs: true, maxRefImages: 8, acceptsInlineRefs: true, priority: 10, available: () => process.env.MOCK_ENGINES === '1', generate: async () => ({ imageUrl: 'http://localhost:3000/api/mock-assets/image/1.svg', provider: 'mock-image' }) });
    try {
      const { o, said } = make();
      for (const refs of [{ cref: LIN }, { cref: LIN_IN }, { cref: 'http://localhost:3000/api/mock-assets/image/2.svg', referenceImages: [LU] }]) expect(await img(o, 'p', refs)).toMatch(/mock-assets/);
      expect(h.calls).toEqual([]);
      expect(said().filter((t) => t.includes('参考图'))).toEqual([]);
    } finally { clearImageProviders(); }
  }, 30_000);
});

describe('谁都收不下角色图时', () => {
  it('**只配了不收参考图的自定义引擎:按文字画并告诉用户**,不是给一张占位图', async () => {
    h.on.fal = false;
    const { registerImageProvider, clearImageProviders } = await import('@/lib/image-providers/registry');
    clearImageProviders();
    const got: any[] = [];
    registerImageProvider({ id: 'my-text', name: 't', supportsRefs: false, maxRefImages: 0, priority: 1, available: () => true, generate: async (i: any) => { got.push(i); return { imageUrl: 'https://out.test/text.png', provider: 'my-text' }; } });
    try {
      const { o, said } = make();
      expect(await img(o, 'p', { cref: LIN, referenceImages: [LU] })).toBe('https://out.test/text.png');
      expect([got[0].cref, got[0].referenceImages]).toEqual([undefined, undefined]);
      expect(said().join()).toMatch(/都收不了角色参考图,只按文字画了/);
      process.env.PLUGIN_CHAIN_MODE = 'off';   // 用户明确关掉这条链 → 尊重,不偷偷开
      expect(await img(make().o, 'p', { cref: LIN })).toMatch(/^data:image\/svg/);
    } finally { clearImageProviders(); }
  }, 30_000);
  it('OpenRouter 这一档只收文字:出了图也要说', async () => {
    h.on.fal = false;
    const prev = process.env.OPENROUTER_API_KEY; process.env.OPENROUTER_API_KEY = 'test';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { images: [{ image_url: { url: 'https://or.test/1.png' } }] } }] }), { status: 200 })));
    try {
      const a = make(); expect(await img(a.o, 'p', { cref: LIN })).toBe('https://or.test/1.png');
      expect(a.said().join()).toMatch(/OpenRouter 这一档只收文字/);
      const b = make(); await img(b.o, 'p', {});
      expect(b.said().join()).not.toMatch(/OpenRouter/);
    } finally { vi.unstubAllGlobals(); if (prev === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = prev; }
  }, 30_000);
});

describe('角色设计:定妆图照着用户的图画', () => {
  const chars = () => [
    { name: '林晚', description: '主角', appearance: '' }, { name: '陆沉', description: '对手', appearance: '' }, { name: '奶奶', description: '家人', appearance: '' },
  ];
  it('**每个锁定角色拿自己的图;没传图的角色不拿别人的脸当角色参考**', async () => {
    const { o } = make();
    o.styleAnchorImageUrl = 'https://cdn.example/bible.png';
    await o.runCharacterDesigner(chars());
    const by = (n: string) => h.calls.find((c) => c.prompt.includes(n))!;
    const [lin, lu, gran] = [by('林晚'), by('陆沉'), by('奶奶')];
    expect(refsOf(lin)[0]).toBe(LIN_IN);
    expect(refsOf(lu)[0]).toBe(LU_IN);
    expect(refsOf(lu)).not.toContain(LIN_IN);
    expect(refsOf(gran)).not.toContain(LIN_IN);
    expect(refsOf(gran)).not.toContain(LU_IN);
    expect(lin.prompt).toContain('exact same character as the reference image');
    expect(gran.prompt).not.toContain('exact same character as the reference image');
    expect(refsOf(gran)[0]).toBe('https://cdn.example/bible.png');
  }, 60_000);
  it('只传了一张主角图:归第 1 个角色', async () => {
    await make('face').o.runCharacterDesigner(chars());
    expect(refsOf(h.calls[0])[0]).toBe(LIN_IN);
    expect(h.calls.slice(1).every((c) => !refsOf(c).includes(LIN_IN))).toBe(true);
  }, 60_000);
  it('什么都没传:和以前一样,不带角色参考', async () => {
    await make('none').o.runCharacterDesigner(chars());
    expect(h.calls.every((c) => !c.prompt.includes('exact same character as the reference image'))).toBe(true);
    expect(refsOf(h.calls[0])).toEqual([]);
  }, 60_000);
});

describe('整片分镜图:画的是谁,就给谁的图', () => {
  const script = (names: string[]) => ({ title: 't', synopsis: 's', shots: [{ shotNumber: 1, sceneDescription: 'a rainy street', characters: names, dialogue: '', action: 'stands', emotion: 'cold' }] });
  const run = async (names: string[], lock: 'two' | 'face' | 'none' = 'two') => {
    const m = make(lock);
    await m.o.runStoryboardRenderer([{ shotNumber: 1, imageUrl: '', prompt: 'a rainy street' }], script(names),
      [{ character: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png' }, { character: '陆沉', imageUrl: 'https://cdn.example/sheet-lu.png' }, { character: '奶奶', imageUrl: SHEET_GRAN }], []);
    return refsOf(h.calls[0]);
  };
  it('**只有陆沉的镜头:收到陆沉的图,没有林晚的脸**', async () => {
    const refs = await run(['陆沉']);
    expect(refs[0]).toBe(LU_IN);
    expect(refs).not.toContain(LIN_IN);
  }, 60_000);
  it('**只有奶奶(没传图的角色):收到她的定妆图,没有林晚的脸**;只传了一张主角图时也一样', async () => {
    for (const lock of ['two', 'face'] as const) {
      h.calls.length = 0;
      const refs = await run(['奶奶'], lock);
      expect(refs[0], lock).toBe(GRAN_IN);
      expect(refs, lock).not.toContain(LIN_IN);
    }
  }, 60_000);
  it('**只有 MJ、用户的图存在本机:用同一个人的定妆图顶上**(各镜至少是同一张脸),照样说明用户的图没送到', async () => {
    Object.assign(h.on, { fal: false, mj: true });
    const m = make();
    const cast = [{ character: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png' }, { character: '陆沉', imageUrl: 'https://cdn.example/sheet-lu.png' }];
    await m.o.runStoryboardRenderer([{ shotNumber: 1, imageUrl: '', prompt: 'a rainy street' }], script(['陆沉']), cast, []);
    expect(h.calls[0].opts.cref).toBe('https://cdn.example/sheet-lu.png');
    expect(m.said().join()).toMatch(/Midjourney 只收公网图片地址/);
  }, 60_000);
  it('**画风图存在本机、场景图是公网的:MJ 仍拿得到场景图**;fal 两张都拿得到,画风图在前', async () => {
    const scenes = [{ name: 'street', location: 'street', description: 'a rainy street', imageUrl: 'https://cdn.example/street.png' }];
    const shot = { title: 't', synopsis: 's', shots: [{ shotNumber: 1, sceneDescription: 'a rainy street', location: 'street', characters: ['林晚'], dialogue: '', action: 'stands', emotion: 'cold' }] };
    for (const on of ['mj', 'fal'] as const) {
      h.calls.length = 0; Object.assign(h.on, { fal: on === 'fal', mj: on === 'mj' });
      const m = make(); m.o.setStyleAnchorUrl(FRAME);
      await m.o.runStoryboardRenderer([{ shotNumber: 1, imageUrl: '', prompt: 'a rainy street' }], shot, [{ character: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png' }], scenes);
      if (on === 'mj') expect(h.calls[0].opts.sref).toBe('https://cdn.example/street.png');
      else expect(refsOf(h.calls[0]).slice(0, 2)).toEqual([LIN_IN, FRAME_IN]);
    }
    h.calls.length = 0; Object.assign(h.on, { fal: false, mj: true });
    const m = make(); m.o.setStyleAnchorUrl('https://cdn.example/bible.png');
    await m.o.runStoryboardRenderer([{ shotNumber: 1, imageUrl: '', prompt: 'a rainy street' }], shot, [{ name: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png' }], scenes);
    expect(h.calls[0].opts.sref, '画风图是公网的:画风优先').toBe('https://cdn.example/bible.png');
  }, 60_000);
  it('角色表只有 name 没有 character 也认', async () => {
    const m = make('none');
    await m.o.runStoryboardRenderer([{ shotNumber: 1, imageUrl: '', prompt: 'a rainy street' }], script(['陆沉']), [{ name: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png' }, { name: '陆沉', imageUrl: 'https://cdn.example/sheet-lu.png' }], []);
    expect(refsOf(h.calls[0])[0]).toBe('https://cdn.example/sheet-lu.png');
  }, 60_000);
  it('正常一侧:主角在场、或名字认不出 → 还是主角的图打头', async () => {
    for (const names of [['林晚'], ['神秘人'], []]) {
      h.calls.length = 0;
      expect((await run(names, 'face'))[0], JSON.stringify(names)).toBe(LIN_IN);
    }
  }, 60_000);
});

describe('整片视频:锁的是这一镜的人', () => {
  const run = async (names: string[], provider: string, lock: 'two' | 'face' | 'none' = 'two') => {
    const m = make(lock);
    await m.o.runVideoProducer([{ shotNumber: 1, imageUrl: FRAME, prompt: 'stands in the rain' }], provider,
      [{ character: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png' }, { character: '陆沉', imageUrl: 'https://cdn.example/sheet-lu.png' }, { character: '奶奶', imageUrl: SHEET_GRAN }], [],
      { title: 't', synopsis: 's', shots: [{ shotNumber: 1, sceneDescription: 'rain', characters: names, dialogue: '', action: 'stands', emotion: 'cold' }] });
    return m;
  };
  it('**MiniMax 只锁第 1 个人:配角的镜头,第 1 个就是配角**', async () => {
    Object.assign(h.on, { fal: false, minimax: true });
    await run(['陆沉'], 'minimax');
    const c = h.calls.find((x) => x.engine === 'minimax')!;
    expect(c.opts.subjectReferences.map((s: any) => [s.name, s.imageUrl])).toEqual([['陆沉', LU]]);
    expect(c.opts.subjectReferenceUrl).toBe(LU);
  }, 60_000);
  it('没传图的角色用定妆图;主角在场用用户的图', async () => {
    Object.assign(h.on, { fal: false, minimax: true });
    await run(['奶奶'], 'minimax', 'face');
    await run(['林晚', '奶奶'], 'minimax', 'face');
    const [a, b] = h.calls.filter((x) => x.engine === 'minimax').map((c) => c.opts.subjectReferences.map((s: any) => s.imageUrl));
    expect(a).toEqual([SHEET_GRAN]);
    expect(b).toEqual([LIN, SHEET_GRAN]);
  }, 60_000);
  it('可灵:开了 KLING_ELEMENTS 也直接走单图(多图接口已被可灵下线,v13.30),首帧是它收得到的内嵌图', async () => {
    Object.assign(h.on, { fal: false, kling: true });
    process.env.KLING_ELEMENTS = '1';
    await run(['陆沉'], 'kling');
    expect(h.calls.map((c) => c.engine)).toEqual(['kling']);
    expect(h.calls[0].frame).toBe(FRAME_IN);
  }, 60_000);
  it('**Veo 收不到本机的图:说出来**;公网首帧不说', async () => {
    Object.assign(h.on, { fal: false, veo: true });
    expect((await run(['林晚'], 'veo')).said().join()).toMatch(/第 1 镜:Veo 只收公网图片地址/);
  }, 60_000);
});

describe('单镜重生', () => {
  const pid = `p-${nanoid(6)}`;
  beforeAll(async () => {
    db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES ('u-cr','cr@test.local','x','cr','user',?)").run(now());
    db.prepare("INSERT INTO projects (id, user_id, title, status, created_at, updated_at) VALUES (?, 'u-cr', 't', 'draft', ?, ?)").run(pid, now(), now());
    await createAsset({ projectId: pid, type: 'character', name: '林晚', data: {}, mediaUrls: ['https://cdn.example/sheet-lin.png'] });
    await createAsset({ projectId: pid, type: 'character', name: '陆沉', data: {}, mediaUrls: ['https://cdn.example/sheet-lu.png'] });
    await createAsset({ projectId: pid, type: 'character', name: '奶奶', data: {}, mediaUrls: [SHEET_GRAN] });
    await createAsset({ projectId: pid, type: 'script', name: 's', data: { shots: [
      { shotNumber: 1, characters: ['林晚'] }, { shotNumber: 2, characters: ['陆沉'] }, { shotNumber: 3, characters: ['奶奶'] },
    ] } });
  });
  const regen = async (shot: number, provider: string, projectId: string | undefined = pid, extra = {}) => {
    const m = make();
    await m.o.regenerateShot(shot, { shotNumber: shot, imageUrl: FRAME, prompt: 'p' }, { videoProvider: provider, projectId, ...extra });
    return m;
  };
  it('**重生哪一镜就锁哪一镜的人**(原来把全部锁定角色都送去,MiniMax 只锁第 1 个 = 主角)', async () => {
    Object.assign(h.on, { fal: false, minimax: true });
    for (const s of [1, 2, 3]) await regen(s, 'minimax');
    expect(h.calls.map((c) => c.opts.subjectReferences?.map((x: any) => x.imageUrl))).toEqual([[LIN], [LU], [SHEET_GRAN]]);
    expect(h.calls.map((c) => c.opts.subjectReferenceUrl)).toEqual([LIN, LU, SHEET_GRAN]);
  }, 60_000);
  it('主角是谁看导演计划,不看角色资产谁先建', async () => {
    const id = `p-${nanoid(6)}`;
    db.prepare("INSERT INTO projects (id, user_id, title, status, created_at, updated_at) VALUES (?, 'u-cr', 't', 'draft', ?, ?)").run(id, now(), now());
    for (const n of ['奶奶', '林晚']) await createAsset({ projectId: id, type: 'character', name: n, data: {}, mediaUrls: [`https://cdn.example/${n}.png`] });
    await createAsset({ projectId: id, type: 'script', name: 's', data: { shots: [{ shotNumber: 1, characters: ['林晚'] }] } });
    const { loadShotCast } = await import('@/lib/character-refs');
    expect((await loadShotCast(id, 1)).protagonistName).toBe('奶奶');
    await createAsset({ projectId: id, type: 'plan', name: '导演计划', data: { characters: [{ name: '林晚' }, { name: '奶奶' }] } });
    expect(await loadShotCast(id, 1)).toMatchObject({ names: ['林晚'], protagonistName: '林晚' });
    // 手上有剧本时以它为准
    expect((await loadShotCast(id, 1, { script: { shots: [{ shotNumber: 1, characters: ['奶奶'] }] } })).names).toEqual(['奶奶']);
  });
  it('审片后重做也认得出「这一镜只有奶奶」:给她的定妆图,不是主角的脸', async () => {
    const { o } = make();
    o.projectId = pid;
    const script = { title: 't', synopsis: 's', shots: [{ shotNumber: 3, characters: ['奶奶'], sceneDescription: 'rain', duration: 5 }] };
    await o.executeReviewFeedback({ items: [{ severity: 'critical', stage: 'storyboard', shotNumber: 3, issue: 'x', suggestion: 'fix' }] }, script, [{ shotNumber: 3, imageUrl: 'https://cdn.example/sb3.png', prompt: 'p' }], []);
    expect(refsOf(h.calls[0])).toEqual([GRAN_IN]);
  }, 60_000);
  it('不知道这一镜是谁(没有项目 / 剧本里没这一镜):照旧全部锁定角色', async () => {
    Object.assign(h.on, { fal: false, minimax: true });
    await regen(1, 'minimax', '');
    await regen(99, 'minimax');
    for (const c of h.calls) expect(c.opts.subjectReferences.map((x: any) => x.imageUrl)).toEqual([LIN, LU]);
  }, 60_000);
  it('可灵:开没开 KLING_ELEMENTS 都走单图(多图接口已下线);有尾帧优先锁尾帧', async () => {
    Object.assign(h.on, { fal: false, kling: true });
    await regen(2, 'kling');
    process.env.KLING_ELEMENTS = '1';
    await regen(2, 'kling');
    await regen(2, 'kling', pid, { tailFrameUrl: FRAME });
    expect(h.calls.map((c) => c.engine)).toEqual(['kling', 'kling', 'kling-tail']);
  }, 60_000);
  it('**HappyHorse 拿得到本机分镜图(内嵌图)**,不再说它只收公网(官方 media[].url 收 base64,2026-12-17 核)', async () => {
    Object.assign(h.on, { fal: false, hh: true });
    const m = await regen(2, 'happyhorse');
    expect(h.calls.map((c) => c.engine)).toEqual(['happyhorse']);
    expect(h.calls[0].frame).toBe(FRAME_IN);
    expect(m.status().join()).not.toMatch(/HappyHorse 只收公网/);
  }, 60_000);
  it('Veo 收不到本机分镜图:说出来', async () => {
    Object.assign(h.on, { fal: false, veo: true });
    expect((await regen(2, 'veo')).status().join()).toMatch(/第 2 镜:Veo 只收公网图片地址/);
  }, 60_000);
});

describe('Veo 的真请求体', () => {
  it('**参考图里打不开的站内地址不发**,公网的照发', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return new Response('{"error":"stop"}', { status: 400 }); }));
    try {
      const { VeoService } = await vi.importActual<typeof import('@/services/veo.service')>('@/services/veo.service');
      const s: any = new VeoService(); s.apiKey = 'test'; s.baseURL = 'https://veo.test';
      await s.generateVideo('https://cdn.example/f.png', 'p', { referenceImages: [LIN, 'https://cdn.example/a.png'] }).catch(() => {});
      expect(bodies.length).toBeGreaterThan(0);
      expect(JSON.stringify(bodies)).not.toContain('/api/serve-file');
      expect(bodies.some((b) => (b.reference_images || []).includes('https://cdn.example/a.png'))).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  }, 30_000);
});

describe('用户自己接的视频引擎(插件链):分镜图存在本机', () => {
  // v13.30 前:首帧刚转成内嵌图,紧接着「是不是 http 开头」把它判成没有首帧 —— 自己接的引擎收到的是纯文字请求
  const shot = { title: 't', synopsis: 's', shots: [{ shotNumber: 1, sceneDescription: 'rain', characters: ['陆沉'], dialogue: '', action: 'stands', emotion: 'cold' }] };
  const cast = [{ character: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png' }, { character: '陆沉', imageUrl: 'https://cdn.example/sheet-lu.png' }];
  const reg = async (list: Array<{ id: string; inline?: boolean; fail?: boolean }>) => {
    await import('@/lib/video-providers/builtins');
    const { registerVideoProvider, clearVideoProviders } = await import('@/lib/video-providers/registry');
    clearVideoProviders();
    const got: Array<{ id: string; input: any }> = [];
    for (const p of list) registerVideoProvider({
      id: p.id, name: p.id, priority: 1, supportsImage2Video: true, supportsText2Video: true, supportsLastFrame: false, supportsSubjectReference: true, maxDurationSec: 15,
      available: () => true, ...(p.inline ? { acceptsInlineImages: true } : {}),
      generate: async (input: any) => { got.push({ id: p.id, input }); if (p.fail) throw new Error('down'); return { videoUrl: `https://out.test/${p.id}.mp4`, provider: p.id }; },
    });
    return { got, clear: clearVideoProviders };
  };
  it('**声明收内嵌图的:拿到的是分镜图的内容和这一镜的人**', async () => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    const { got, clear } = await reg([{ id: 'my-engine', inline: true }]);
    try {
      const m = make();
      await m.o.runVideoProducer([{ shotNumber: 1, imageUrl: FRAME, prompt: 'stands in the rain' }], 'my-engine', cast, [], shot);
      expect(got).toHaveLength(1);
      expect(got[0].input.firstFrameUrl).toBe(FRAME_IN);
      expect(got[0].input.subjectReferences.map((x: any) => [x.name, x.imageUrl])).toEqual([['陆沉', LU_IN]]);
      expect(h.calls, '没有落回内置引擎').toEqual([]);
    } finally { clear(); }
  }, 60_000);
  it('**没声明的:带图那轮不选它;带图的都失败了才让它按文字出,并告诉用户**', async () => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    const { got, clear } = await reg([{ id: 'inline-down', inline: true, fail: true }, { id: 'http-only' }]);
    try {
      const m = make();
      await m.o.runVideoProducer([{ shotNumber: 1, imageUrl: FRAME, prompt: 'stands in the rain' }], 'http-only', cast, [], shot);
      const last = got.at(-1)!;
      expect(last.id).toBe('http-only');
      expect(last.input.firstFrameUrl).toBeUndefined();
      expect(JSON.stringify(got.filter((g) => g.id === 'http-only')), '内嵌图一张都没发给它').not.toContain('data:image');
      expect(m.said().join()).toMatch(/第 1 镜:能收内嵌图的视频引擎都没出成,改由 http-only 出片/);
    } finally { clear(); }
  }, 60_000);
});

describe('插件链出的片按真出片的引擎估价(v13.31)', () => {
  it('**方舟 Seedance 出的片:任务预算闸按它的 ¥1.5/s 估**(原来插件链出的片一律按 ¥0.3/s,一条 8 秒少估 4/5)', async () => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    await import('@/lib/video-providers/builtins');
    const { registerVideoProvider, clearVideoProviders } = await import('@/lib/video-providers/registry');
    clearVideoProviders();
    registerVideoProvider({ id: 'seedance-ark', name: 'x', priority: 1, supportsImage2Video: true, supportsText2Video: true, supportsLastFrame: false, supportsSubjectReference: true, maxDurationSec: 15, acceptsInlineImages: true, available: () => true,
      generate: async () => ({ videoUrl: 'https://out.test/seed.mp4', provider: 'seedance-ark' }) });
    try {
      const m = make('none');
      const asked: number[] = [];
      const tb = (m.o as any).taskBudget;
      const orig = tb.request.bind(tb);
      tb.request = (c: number, what: string) => { if (what === '视频生成') asked.push(c); return orig(c, what); };
      await m.o.runVideoProducer([{ shotNumber: 1, imageUrl: FRAME, prompt: 'p' }], 'seedance-ark', [], [],
        { title: 't', synopsis: 's', shots: [{ shotNumber: 1, sceneDescription: 'rain', characters: [], dialogue: '', action: 'stands', emotion: 'cold' }] });
      expect(asked).toEqual([12]);
    } finally { clearVideoProviders(); }
  }, 60_000);
});

describe('引擎拒收角色图(方舟:判含真人脸),改成只用分镜图出的', () => {
  it.each([['privacy', /第 1 镜:seedance-ark 拒收这一镜的角色图\(判为含真人人脸/], ['inline', /第 1 镜:seedance-ark 拒收这一镜的角色图\(它的参考图只收公网地址/]] as const)('**整片生成时页面上说清楚是哪一镜、哪家引擎、为什么**(%s);出片照常算它的', async (why, said) => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    await import('@/lib/video-providers/builtins');
    const { registerVideoProvider, clearVideoProviders } = await import('@/lib/video-providers/registry');
    clearVideoProviders();
    registerVideoProvider({ id: 'seedance-ark', name: 'x', priority: 1, supportsImage2Video: true, supportsText2Video: true, supportsLastFrame: false, supportsSubjectReference: true, maxDurationSec: 15, acceptsInlineImages: true, available: () => true,
      generate: async () => ({ videoUrl: 'https://out.test/seed.mp4', provider: 'seedance-ark', refsDropped: why }) });
    try {
      const m = make();
      await m.o.runVideoProducer([{ shotNumber: 1, imageUrl: FRAME, prompt: 'p' }], 'seedance-ark', [{ character: '陆沉', imageUrl: 'https://cdn.example/sheet-lu.png' }], [],
        { title: 't', synopsis: 's', shots: [{ shotNumber: 1, sceneDescription: 'rain', characters: ['陆沉'], dialogue: '', action: 'stands', emotion: 'cold' }] });
      expect(m.said().join()).toMatch(said);
      expect(m.said().join(), '估价用的还是 seedance-ark(标记拆干净了)').not.toMatch(/no-refs/);
      expect(h.calls, '没有落回内置引擎').toEqual([]);
    } finally { clearVideoProviders(); }
  }, 60_000);
});

describe('用户自己接的视频引擎(插件链):角色图读不出来', () => {
  it('**角色图文件不在了:照样出片,但告诉用户这一镜少了几张**', async () => {
    process.env.PLUGIN_CHAIN_MODE = 'primary';
    await import('@/lib/video-providers/builtins');
    const { registerVideoProvider, clearVideoProviders } = await import('@/lib/video-providers/registry');
    clearVideoProviders();
    const got: any[] = [];
    registerVideoProvider({ id: 'my-engine', name: 'x', priority: 1, supportsImage2Video: true, supportsText2Video: true, supportsLastFrame: false, supportsSubjectReference: true, maxDurationSec: 15, acceptsInlineImages: true, available: () => true,
      generate: async (input: any) => { got.push(input); return { videoUrl: 'https://out.test/x.mp4', provider: 'my-engine' }; } });
    try {
      const m = make('none');
      m.o.setLockedCharacters([{ name: '陆沉', role: 'lead', cw: 100, imageUrl: '/api/serve-file?key=0000000000000000000000000000000000000000000000000000000000000000' }]);
      await m.o.runVideoProducer([{ shotNumber: 1, imageUrl: FRAME, prompt: 'p' }], 'my-engine', [{ character: '陆沉', imageUrl: '' }], [],
        { title: 't', synopsis: 's', shots: [{ shotNumber: 1, sceneDescription: 'rain', characters: ['陆沉'], dialogue: '', action: 'stands', emotion: 'cold' }] });
      expect(got).toHaveLength(1);
      expect(got[0].firstFrameUrl).toBe(FRAME_IN);
      expect(m.said().join()).toMatch(/第 1 镜:有 1 张角色图 \/ 参考图读不出来/);
    } finally { clearVideoProviders(); }
  }, 60_000);
});

describe('多参元素 / 试拍图:存在本机的也收', () => {
  it('站内地址进得来,别的照旧不收', () => {
    const { o } = make('none');
    o.setPreviewSeedImage(FRAME); expect(o.previewSeedImage).toBe(FRAME);
    o.setStyleAnchorUrl(FRAME); expect(o.styleAnchorImageUrl).toBe(FRAME);
    o.setSceneReferences([FRAME, 'https://cdn.example/s.png', 'x']); expect(o.sceneRefImages).toEqual([FRAME, 'https://cdn.example/s.png']);
    const { o: p } = make('none');
    for (const bad of ['', '/etc/passwd', 'data:image/svg+xml;utf8,x', 'file:///x.png', '/api/other?key=1']) { p.setPreviewSeedImage(bad); p.setStyleAnchorUrl(bad); }
    expect([p.previewSeedImage || '', p.styleAnchorImageUrl || '']).toEqual(['', '']);
  });
});

describe('导演审片后重做', () => {
  const script = { title: 't', synopsis: 's', shots: [{ shotNumber: 1, characters: ['林晚'], sceneDescription: 'rain', duration: 5 }, { shotNumber: 2, characters: ['陆沉'], sceneDescription: 'rain', duration: 5 }, { shotNumber: 3, characters: ['奶奶'], sceneDescription: 'rain', duration: 5 }] };
  const boards = [1, 2, 3].map((n) => ({ shotNumber: n, imageUrl: `https://cdn.example/sb${n}.png`, prompt: 'p' }));
  const videos = [1, 2, 3].map((n) => ({ shotNumber: n, videoUrl: `https://cdn.example/v${n}.mp4`, duration: 5 }));
  const review = (stage: string) => ({ items: [1, 2, 3].map((n) => ({ severity: 'critical', stage, shotNumber: n, issue: 'x', suggestion: 'fix' })) });
  it('**重画分镜带着这一镜的人和全片画风**(原来一张参考图都不给)', async () => {
    const { o } = make();
    o.setStyleAnchorUrl('https://cdn.example/bible.png');
    o.characterAnchors = [{ name: '林晚' }];
    await o.executeReviewFeedback(review('storyboard'), script, boards, videos);
    const got = h.calls.filter((c) => c.engine === 'falflux').map(refsOf);
    expect(got).toEqual([[LIN_IN, 'https://cdn.example/bible.png'], [LU_IN, 'https://cdn.example/bible.png'], expect.any(Array)]);
    expect(h.calls.every((c) => c.prompt.length > 0)).toBe(true);
  }, 60_000);
  it('重做视频:锁的也是这一镜的人', async () => {
    Object.assign(h.on, { fal: false, minimax: true });
    const { o } = make();
    o.characterAnchors = [{ name: '林晚' }];
    await o.executeReviewFeedback(review('video'), script, boards, videos);
    expect(h.calls.slice(0, 2).map((c) => c.opts.subjectReferenceUrl)).toEqual([LIN, LU]);
  }, 60_000);
});

describe('导演知道用户锁了谁', () => {
  it('**提示词里有名字和身份**;没锁就一个字不多', async () => {
    const prompts: string[] = [];
    for (const lock of ['two', 'none'] as const) {
      const { o } = make(lock);
      o.callLLM = async (_s: string, u: string) => { prompts.push(u); return ''; };
      o.openai = {};
      await o.runDirector('雨夜,两个人在天桥上对峙').catch(() => {});
    }
    const withCast = prompts.filter((p) => p.includes('用户已选定的角色'));
    expect(withCast.length).toBeGreaterThan(0);
    expect(withCast[0]).toContain('「林晚」(主角)、「陆沉」(对手)');
    expect(prompts.length).toBeGreaterThan(withCast.length);
  }, 60_000);
  it('没有模型可用时的兜底方案也用锁定的人', async () => {
    const plan = await make('two').o.runDirector('雨夜,两个人在天桥上对峙');
    expect(plan.characters.map((c: any) => c.name)).toEqual(expect.arrayContaining(['林晚', '陆沉']));
  }, 60_000);
});

it('插叙集按剧情日给整片分镜、视频和重生传同一张旧造型，保留其他镜头的默认锁定', async () => {
  const series = nanoid(), earlier = nanoid(), later = nanoid();
  for (const [index, id] of [earlier,later].entries()) {
    db.prepare("INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number) VALUES(?,'u-cr','t','draft',?,?,?,?)")
      .run(id,now(),now(),series,index+1);
  }
  const url = (await storagePut(PNG('before-injury'), 'image/png','.png')).url;
  const first = await createAsset({projectId:earlier,type:'character',name:'林晚',mediaUrls:[url]});
  const script = { title:'t',synopsis:'',shots:[{shotNumber:1,shotId:'memory',characters:['林晚'],sceneDescription:'river',dialogue:'',action:'walk',emotion:''}] };
  await createAsset({projectId:later,type:'script',name:'剧本',data:script});
  db.prepare('INSERT INTO series_looks (user_id,series_id,revision,data) VALUES(?,?,?,?)').run('u-cr',series,1,JSON.stringify({
    times:[{project:later,day:1,shot:'memory'}],looks:[{day:1,character:'林晚',asset:first.id,note:'白衣'}],
  }));
  const board = { shotNumber:1,imageUrl:FRAME,prompt:'beside a river' };
  const cast = [{character:'林晚',imageUrl:LIN}];
  const a = make();
  a.o.setProjectId(later);
  const renderedBoards=await a.o.runStoryboardRenderer([{...board,imageUrl:''}],script,cast,[]);
  expect(renderedBoards[0].referenceTrace?.nodes.some((node:any)=>node.roles.includes('cast'))).toBe(true);
  expect(h.calls[0].opts.referenceImages?.[0] || h.calls[0].opts.cref).toBe(asInline('before-injury'));
  h.calls.length=0;
  Object.assign(h.on,{fal:false,minimax:true});
  const b = make();
  b.o.setProjectId(later);
  const clips=await b.o.runVideoProducer([board],'minimax',cast,[],script);
  expect(clips[0].referenceTrace?.nodes.some((node:any)=>node.roles.includes('cast'))).toBe(true);
  expect(JSON.stringify(clips[0].referenceTrace)).not.toContain('serve-file');
  await b.o.regenerateShot(1,board,{videoProvider:'minimax',projectId:later});
  expect(h.calls.map(c=>c.opts.subjectReferences[0].imageUrl)).toEqual([url,url]);
  expect(b.o.getLockedSubjectReferences(['林晚'])[0].imageUrl).toBe(LIN);
}, 60_000);
