/**
 * issue #2 后续(v13.30):v13.29 没做完的几处 —— 繁简写法不同的名字、封面 / 季封面、4K 重渲、本机存的多角度图、自托管视频首帧。
 * 真路由 + 真测试库;引擎换成记录入参的替身,断言的是**引擎实际收到的东西**。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({
  mm: [] as Array<{ kind: 'refs' | 'text'; prompt: string; refs?: string[]; opts: any }>,
  mmFail: false,
  k4: [] as Array<{ frame: string; prompt: string; opts: any }>,
}));
vi.mock('@/lib/auth-guard', () => ({ requireProjectAccess: vi.fn(async () => ({ ok: true, userId: 'u-crf' })) }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'u-crf' }) }));
vi.mock('@/lib/budget-enforce', () => ({ assertBudget: vi.fn(async () => ({ allow: true })) }));
vi.mock('@/lib/plan-gate', () => ({ checkPlan: () => ({ ok: true, userId: 'u-crf', current: 'pro', required: 'pro' }), planRejection: () => new Response('no', { status: 402 }) }));
vi.mock('@/lib/config', async (orig) => {
  const m = await orig<typeof import('@/lib/config')>();
  return { ...m, API_CONFIG: { ...m.API_CONFIG, minimax: { apiKey: 'k', groupId: 'g', baseURL: 'https://api.minimaxi.com' }, keling: { apiKey: 'k', baseURL: 'https://kling.test' } } };
});
vi.mock('@/services/minimax.service', () => ({
  MinimaxService: class {
    async generateImageWithRefs(prompt: string, refs: string[], opts: any) {
      h.mm.push({ kind: 'refs', prompt, refs, opts });
      if (h.mmFail) throw new Error('2013 invalid image');
      return 'https://out.test/cover-ref.png';
    }
    async generateImage(prompt: string, opts: any) { h.mm.push({ kind: 'text', prompt, opts }); return 'https://out.test/cover-text.png'; }
  },
}));
vi.mock('@/services/kling.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/kling.service')>('@/services/kling.service');
  return {
    ...actual,
    KlingService: class {
      async regenerateShotAt4K(frame: string, prompt: string, opts: any) { h.k4.push({ frame, prompt, opts }); return 'https://out.test/4k.mp4'; }
    },
    RealKlingService: actual.KlingService,
  };
});

import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { storagePut } from '@/lib/storage';
import { matchCharacterName } from '@/lib/consistency-policy';
import { normalizeCharacterName, matchDnaForName } from '@/lib/character-dna';
import { nameKey, toSimplifiedName } from '@/lib/name-key';
import { coverSubject, subjectsForShot, type Cast } from '@/lib/character-refs';

const PNG = (tail: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from(tail)]);
const inline = (tail: string) => `data:image/png;base64,${PNG(tail).toString('base64')}`;
let LIN = ''; let LU = ''; let SIDE = ''; let FRAME = '';

beforeAll(async () => {
  [LIN, LU, SIDE, FRAME] = await Promise.all(['f-lin', 'f-lu', 'f-side', 'f-frame'].map(async (t) => (await storagePut(PNG(t), 'image/png', '.png')).url));
  db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES ('u-crf','crf@test.local','x','crf','user',?)").run(now());
});
beforeEach(() => { h.mm.length = 0; h.mmFail = false; h.k4.length = 0; });
afterEach(() => { vi.unstubAllGlobals(); });

/** 建一个项目:locked = 用户锁的角色;cast = 角色表(名字 → 定妆图);shots = 每镜出场的人 */
const mk = async (o: { primary?: string | null; locked?: unknown[]; cast?: Array<[string, string]>; shots?: string[][]; series?: { id: string; ep: number }; storyboard?: string } = {}) => {
  const id = `pf-${nanoid(6)}`;
  db.prepare("INSERT INTO projects (id, user_id, title, status, aspect, primary_character_ref, locked_characters, series_id, episode_number, created_at, updated_at) VALUES (?, 'u-crf', ?, 'draft', '9:16', ?, ?, ?, ?, ?, ?)")
    .run(id, o.series ? `雨夜 第${o.series.ep}集` : '雨夜', o.primary ?? null, JSON.stringify(o.locked ?? []), o.series?.id ?? null, o.series?.ep ?? null, now(), now());
  for (const [n, u] of o.cast ?? []) await createAsset({ projectId: id, type: 'character', name: n, data: {}, mediaUrls: u ? [u] : [] });
  await createAsset({ projectId: id, type: 'script', name: 's', data: { title: '雨夜', shots: (o.shots ?? []).map((c, i) => ({ shotNumber: i + 1, characters: c })) } });
  if (o.storyboard) await createAsset({ projectId: id, type: 'storyboard', name: 'Shot 1', shotNumber: 1, data: { description: 'she turns in the rain' }, mediaUrls: [o.storyboard] });
  return id;
};

describe('名字繁简写法不同也认得', () => {
  it('**用户用繁体起名、剧本写简体(或反过来):是同一个人**', () => {
    const list = [{ name: '陳曉明' }, { name: '林晚' }];
    expect(matchCharacterName('陈晓明', list)?.name).toBe('陳曉明');
    expect(matchCharacterName('陳曉明', [{ name: '陈晓明' }])?.name).toBe('陈晓明');
    expect(matchCharacterName('陈晓明(背影)', list)?.name, '括号里的备注照旧不算').toBe('陳曉明');
    expect(matchCharacterName('歐陽靜', [{ name: '欧阳静' }])?.name).toBe('欧阳静');
  });
  it('台湾、香港的异体字也认(裡 / 裏 / 里)', () => {
    expect(nameKey('裡長')).toBe(nameKey('里长'));
    expect(nameKey('裏長')).toBe(nameKey('里长'));
    expect(toSimplifiedName('龍傲天')).toBe('龙傲天');
    expect(nameKey('衞子夫'), '香港写法的「衞」台湾那一步不转').toBe(nameKey('卫子夫'));
  });
  it('还是不猜:「林」对得上两个人就不认;不同的人不会因为转简体被并成一个', () => {
    expect(matchCharacterName('林', [{ name: '林晚' }, { name: '林爸' }])).toBeUndefined();
    expect(matchCharacterName('陈晓', [{ name: '陳曉明' }, { name: '陳曉光' }])).toBeUndefined();
    expect(matchCharacterName('张伟', [{ name: '陳曉明' }])).toBeUndefined();
  });
  it('角色 DNA 那一套名字归一和「这一镜锁谁」是同一个函数(原来各写一套)', () => {
    expect(normalizeCharacterName('陳·曉明')).toBe(nameKey('陈晓明'));
    expect(normalizeCharacterName('ＬＩＮ')).toBe('lin');
    const dna = new Map([['陳曉明', { name: '陳曉明' } as any]]);
    expect(matchDnaForName('陈晓明', dna)?.name).toBe('陳曉明');
  });
  it('**每一镜锁谁:剧本写简体也拿得到用户那张图**(端到端走 subjectsForShot)', () => {
    const cast: Cast = { lockedCharacters: [{ name: '陳曉明', role: 'lead', cw: 125, imageUrl: LIN }], primaryRef: LIN, primaryLocked: true, designed: new Map([['陈晓明', 'https://cdn.example/sheet.png']]), protagonistName: '陈晓明' };
    expect(subjectsForShot(['陈晓明'], cast).map((s) => s.imageUrl)).toEqual([LIN]);
  });
  it('场景锚点:库里存的旧写法(没转简体)读回来也认得', async () => {
    const { SceneAnchorRegistry } = await import('@/lib/consistency-policy');
    const reg = new SceneAnchorRegistry();
    reg.seed([{ location: '陳家大院', url: 'https://cdn.example/yard.png' }]);
    expect(reg.lookupByLocation('陈家大院')).toBe('https://cdn.example/yard.png');
    expect(reg.lookupByLocation('陳家大院')).toBe('https://cdn.example/yard.png');
  });
  it('**指定主角:brief 写繁体、剧本写简体,不再被判成「缺少指定主角」**', async () => {
    const { scriptRequirements } = await import('@/lib/creation-requirements');
    const req = { animation: true, lead: '陳曉明', minSeconds: 0, mandarinVoice: false, defaultShotSeconds: 5 } as any;
    expect(scriptRequirements(req, [{ duration: 5, characters: ['陈晓明'], dialogue: '' } as any]).filter((p: string) => p.includes('主角'))).toEqual([]);
    expect(scriptRequirements(req, [{ duration: 5, characters: ['林晚'], dialogue: '' } as any]).filter((p: string) => p.includes('主角'))).toHaveLength(1);
    const src = (await import('node:fs')).readFileSync('lib/create-pipeline.ts', 'utf-8');
    expect(src, '导演角色表那道检查也按同一套规则比').toMatch(/nameKey\(c\.name\) === nameKey\(requirements\.lead\)/);
  });
  it('空值、非字符串不炸', () => {
    expect(nameKey(undefined)).toBe('');
    expect(nameKey(42 as any)).toBe('');
    expect(matchCharacterName('', [{ name: '' }])).toBeUndefined();
  });
});

describe('封面上画谁(coverSubject)', () => {
  const designed = new Map([['林晚', 'https://cdn.example/sheet-lin.png'], ['陆沉', 'https://cdn.example/sheet-lu.png']]);
  it('用户锁了主角:就是他,用他传的图', () => {
    const cast: Cast = { lockedCharacters: [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }], primaryRef: LIN, primaryLocked: true, designed, protagonistName: '林晚' };
    expect(coverSubject(cast, '陆沉')).toEqual({ name: '林晚', imageUrl: LIN, fromUser: true });
  });
  it('**只锁了一个配角:封面不画配角**,画剧本里出场最多的人(用定妆图)', () => {
    const cast: Cast = { lockedCharacters: [{ name: '陆沉', role: 'antagonist', cw: 90, imageUrl: LU }], primaryRef: LU, primaryLocked: true, designed, protagonistName: '林晚' };
    expect(coverSubject(cast, '林晚')).toEqual({ name: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png', fromUser: false });
  });
  it('没锁任何人:出场最多的人 → 角色表第 1 位;都没有图就只给名字', () => {
    expect(coverSubject({ designed, protagonistName: '林晚' }, '陆沉')).toEqual({ name: '陆沉', imageUrl: 'https://cdn.example/sheet-lu.png', fromUser: false });
    expect(coverSubject({ designed, protagonistName: '林晚' })).toEqual({ name: '林晚', imageUrl: 'https://cdn.example/sheet-lin.png', fromUser: false });
    expect(coverSubject({ designed: new Map([['奶奶', '']]) }, '奶奶')).toEqual({ name: '奶奶', fromUser: false });
    expect(coverSubject({})).toEqual({ fromUser: false });
  });
  it('只有一张主角图、没有名字:就用那张', () => {
    expect(coverSubject({ primaryRef: LIN, primaryLocked: true })).toEqual({ imageUrl: LIN, fromUser: true });
  });
});

const post = async (mod: Promise<{ POST: (r: any, c: any) => Promise<Response> }>, url: string, id: string, body: unknown = {}) => {
  const { POST } = await mod;
  const res = await POST(new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as any, { params: Promise.resolve({ id }) });
  return { status: res.status, text: await res.text() };
};

describe('项目封面(走图像注册表:issue #11 后续,原来写死 MiniMax)', () => {
  const covers = (id: string) => post(import('@/app/api/projects/[id]/covers/route'), `http://localhost/api/projects/${id}/covers`, id);
  const got: any[] = [];
  /** 注册几家桩引擎代替真实出图;refFail:带角色图时抛错、不带时出图;b64:返回 base64 内嵌图(GPT Image / Gemini 的样子) */
  const reg = async (providers: Array<{ id: string; inline?: boolean; refs?: boolean; fail?: boolean; refFail?: boolean; b64?: boolean }>) => {
    await import('@/lib/image-providers/builtins');
    const { registerImageProvider, clearImageProviders } = await import('@/lib/image-providers/registry');
    clearImageProviders();
    for (const p of providers) {
      registerImageProvider({
        id: p.id, name: p.id, supportsRefs: p.refs !== false, maxRefImages: p.refs === false ? 0 : 4, priority: 1, available: () => true,
        ...(p.inline ? { acceptsInlineRefs: true } : {}),
        generate: async (i: any) => {
          got.push({ id: p.id, ...i });
          if (p.fail || (p.refFail && i.cref)) throw new Error('down');
          return { imageUrl: p.b64 ? inline(`cover-${got.length}`) : `https://out.test/${p.id}-${got.length}.png`, provider: p.id };
        },
      });
    }
    return clearImageProviders;
  };
  beforeEach(() => { got.length = 0; });
  it('**锁了主角:三张都带着他的图出,图存在本机也送得到(内嵌图,只交给收得下的引擎)**;提示词里写明照着参考图里的人', async () => {
    const id = await mk({ primary: LIN, locked: [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }], cast: [['林晚', 'https://cdn.example/sheet-lin.png']], shots: [['林晚'], ['林晚']] });
    const clear = await reg([{ id: 'http-only' }, { id: 'inline-ok', inline: true }]);
    try {
      const r = await covers(id);
      expect(r.status).toBe(200);
      expect(got.map((g) => g.id)).toEqual(['inline-ok', 'inline-ok', 'inline-ok']);
      expect(got.every((g) => g.cref === inline('f-lin'))).toBe(true);
      expect(got.every((g) => g.aspectRatio === '9:16')).toBe(true);
      expect(got[0].prompt).toMatch(/same person as in the reference image/);
      const body = JSON.parse(r.text);
      expect(body.characterRef).toMatchObject({ name: '林晚', used: true, source: 'user' });
      expect(body.characterRef.note).toContain('「林晚」的形象图');
      // GET 也带回这句说明(刷新页面后还看得到)
      const { GET } = await import('@/app/api/projects/[id]/covers/route');
      expect((await (await GET(new Request(`http://localhost/api/projects/${id}/covers`) as any, { params: Promise.resolve({ id }) })).json()).characterRef.used).toBe(true);
    } finally { clear(); }
  });
  it('没锁角色:用出场最多那个人的定妆图', async () => {
    const id = await mk({ cast: [['林晚', 'https://cdn.example/sheet-lin.png'], ['陆沉', 'https://cdn.example/sheet-lu.png']], shots: [['陆沉'], ['陆沉', '林晚'], ['陆沉']] });
    const clear = await reg([{ id: 'any' }]);
    try {
      await covers(id);
      expect(got.length).toBe(3);
      expect(got.every((g) => g.cref === 'https://cdn.example/sheet-lu.png')).toBe(true);
    } finally { clear(); }
  });
  it('**用户用繁体起名、剧本写简体:照样用他的图**', async () => {
    const id = await mk({ primary: LIN, locked: [{ name: '陳曉明', role: 'lead', cw: 125, imageUrl: LIN }], cast: [['陈晓明', 'https://cdn.example/sheet.png']], shots: [['陈晓明']] });
    const clear = await reg([{ id: 'inline-ok', inline: true }]);
    try {
      await covers(id);
      expect(got.every((g) => g.cref === inline('f-lin'))).toBe(true);
    } finally { clear(); }
  });
  it('谁都没有图:照旧按文字出,不说「照着谁画」', async () => {
    const id = await mk({ cast: [['林晚', '']], shots: [['林晚']] });
    const clear = await reg([{ id: 'any' }]);
    try {
      const body = JSON.parse((await covers(id)).text);
      expect(got.map((g) => g.cref)).toEqual([undefined, undefined, undefined]);
      expect(body.characterRef).toMatchObject({ name: '林晚', used: false });
      expect(body.characterRef.note).toBeUndefined();
    } finally { clear(); }
  });
  it('**带图出失败:这一张退回按文字画,并标出来**(整组出不来比没带上更糟,但不能不说);第二轮的提示词不再写「照着参考图」', async () => {
    const id = await mk({ primary: LIN, locked: [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }], shots: [['林晚']] });
    const clear = await reg([{ id: 'picky', inline: true, refFail: true }]);
    try {
      const body = JSON.parse((await covers(id)).text);
      expect(got.filter((g) => g.cref).length).toBe(3);
      const textRound = got.filter((g) => !g.cref);
      expect(textRound.length).toBe(3);
      expect(textRound.every((g) => !/reference image/.test(g.prompt))).toBe(true);
      expect(body.candidates.every((c: any) => c.refDropped === true && c.imageUrl)).toBe(true);
      expect(body.characterRef.note).toMatch(/3 张没带上/);
    } finally { clear(); }
  });
  it('主角图读不出来(文件没了):按文字画,并说明', async () => {
    const gone = '/api/serve-file?key=0000000000000000000000000000000000000000000000000000000000000000';
    const id = await mk({ primary: gone, locked: [{ name: '林晚', role: 'lead', cw: 125, imageUrl: gone }], shots: [['林晚']] });
    const clear = await reg([{ id: 'any' }]);
    try {
      const body = JSON.parse((await covers(id)).text);
      expect(got.map((g) => g.cref)).toEqual([undefined, undefined, undefined]);
      expect(body.characterRef.note).toMatch(/读不出来/);
    } finally { clear(); }
  });
  it('**引擎返回 base64 内嵌图(GPT Image / Gemini):落盘成站内地址再交出去**(原来一律判成「出图返回空」);不依赖 MiniMax', async () => {
    const id = await mk({ cast: [['林晚', '']], shots: [['林晚']] });
    const clear = await reg([{ id: 'gpt-image-like', b64: true }]);
    try {
      const r = await covers(id);
      expect(r.status).toBe(200);
      expect(got.map((g) => g.id), '真走了注册表里的那家(没回退到写死的 MiniMax)').toEqual(['gpt-image-like', 'gpt-image-like', 'gpt-image-like']);
      const body = JSON.parse(r.text);
      expect(body.candidates.map((c: any) => String(c.imageUrl).startsWith('/api/serve-file'))).toEqual([true, true, true]);
      expect(JSON.stringify(body)).not.toContain('data:image');
    } finally { clear(); }
  });
  it('**一家出图引擎都没配:422 说清楚去配置**(不是「请稍后重试」;原来写死 MiniMax、没配也是 422)', async () => {
    const id = await mk({ cast: [['林晚', '']], shots: [['林晚']] });
    const clear = await reg([]);
    try {
      const r = await covers(id);
      expect(r.status).toBe(422);
      expect(JSON.parse(r.text).error).toMatch(/没有可用的出图引擎 —— 配一家出图服务的密钥/);
    } finally { clear(); }
  });
  it('一家都画不成:502,每张的报错里有引擎给的原因', async () => {
    const id = await mk({ cast: [['林晚', '']], shots: [['林晚']] });
    const clear = await reg([{ id: 'down', fail: true }]);
    try {
      const r = await covers(id);
      expect(r.status).toBe(502);
      expect(JSON.parse(r.text).candidates.every((c: any) => /down/.test(c.error))).toBe(true);
    } finally { clear(); }
  });
});

describe('季封面', () => {
  const season = (sid: string) => post(import('@/app/api/series/[id]/cover/route'), `http://localhost/api/series/${sid}/cover`, sid);
  const got: any[] = [];
  const reg = async (providers: Array<{ id: string; inline?: boolean; refs?: boolean; fail?: boolean }>) => {
    await import('@/lib/image-providers/builtins');
    const { registerImageProvider, clearImageProviders } = await import('@/lib/image-providers/registry');
    clearImageProviders();
    for (const p of providers) {
      registerImageProvider({
        id: p.id, name: p.id, supportsRefs: p.refs !== false, maxRefImages: p.refs === false ? 0 : 4, priority: 1, available: () => true,
        ...(p.inline ? { acceptsInlineRefs: true } : {}),
        generate: async (i: any) => { got.push({ id: p.id, ...i }); if (p.fail) throw new Error('down'); return { imageUrl: `https://out.test/${p.id}.png`, provider: p.id }; },
      });
    }
    return clearImageProviders;
  };
  beforeEach(() => { got.length = 0; });
  it('**带着主角的图出季封面**;本机存的图只交给收得下内嵌图的引擎', async () => {
    const sid = `s-${nanoid(5)}`;
    await mk({ primary: LIN, locked: [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }], shots: [['林晚']], series: { id: sid, ep: 1 } });
    const clear = await reg([{ id: 'http-only' }, { id: 'inline-ok', inline: true }]);
    try {
      const r = await season(sid);
      expect(r.status).toBe(200);
      expect(got.map((g) => g.id)).toEqual(['inline-ok']);
      expect(got[0].cref).toBe(inline('f-lin'));
      expect(got[0].prompt).toMatch(/same person as in the character reference image/);
      expect(JSON.parse(r.text).note).toContain('「林晚」的形象图');
    } finally { clear(); }
  });
  it('**谁都收不下主角图:不带图再出一次,并说出来**(不是悄悄出一张不像的)', async () => {
    const sid = `s-${nanoid(5)}`;
    await mk({ primary: LIN, locked: [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }], shots: [['林晚']], series: { id: sid, ep: 1 } });
    const clear = await reg([{ id: 'http-only' }]);
    try {
      const r = await season(sid);
      expect(r.status).toBe(200);
      expect(got.map((g) => [g.id, g.cref])).toEqual([['http-only', undefined]]);
      expect(got[0].prompt).not.toMatch(/reference image/);
      expect(JSON.parse(r.text).note).toMatch(/按文字画/);
    } finally { clear(); }
  });
  it('两轮都没画成:502,报错里两轮的原因都在', async () => {
    const sid = `s-${nanoid(5)}`;
    await mk({ primary: LIN, locked: [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }], shots: [['林晚']], series: { id: sid, ep: 1 } });
    const clear = await reg([{ id: 'inline-down', inline: true, fail: true }, { id: 'text-down', fail: true }]);
    try {
      const r = await season(sid);
      expect(r.status).toBe(502);
      // 第二轮不带主角图,收内嵌图的那家也会再试一次
      expect(got.map((g) => [g.id, !!g.cref])).toEqual([['inline-down', true], ['inline-down', false], ['text-down', false]]);
      expect(JSON.parse(r.text).error.match(/down/g)?.length, '两轮的原因都在').toBe(3);
    } finally { clear(); }
  });
  it('没有主角图:和以前一样只带画风,不多说', async () => {
    const sid = `s-${nanoid(5)}`;
    await mk({ cast: [['林晚', '']], shots: [['林晚']], series: { id: sid, ep: 1 } });
    const clear = await reg([{ id: 'any', inline: true }]);
    try {
      const body = JSON.parse((await season(sid)).text);
      expect(got[0].cref).toBeUndefined();
      expect(body.note).toBeUndefined();
    } finally { clear(); }
  });
});

describe('4K 重渲', () => {
  const regen = (id: string) => post(import('@/app/api/projects/[id]/regenerate-shot-4k/route'), `http://localhost/api/projects/${id}/regenerate-shot-4k`, id, { shotNumber: 1 });
  it('**分镜图存在本机:转成内嵌图交给可灵**(原来原样发站内地址,可灵打不开);告诉用户首帧是照着角色图画的分镜图', async () => {
    const id = await mk({ storyboard: FRAME, shots: [['林晚']] });
    const r = await regen(id);
    expect(r.text).toContain('"type":"completed"');
    expect(h.k4).toHaveLength(1);
    expect(h.k4[0].frame).toBe(inline('f-frame'));
    expect(r.text).toMatch(/首帧用这一镜的分镜图/);
    expect(r.text).toContain('kling-v3-4k');
  });
  it('公网分镜图原样;分镜图文件没了 → 422 说清楚,不去调可灵', async () => {
    await regen(await mk({ storyboard: 'https://cdn.example/sb.png' }));
    expect(h.k4[0].frame).toBe('https://cdn.example/sb.png');
    const gone = await mk({ storyboard: '/api/serve-file?key=0000000000000000000000000000000000000000000000000000000000000000' });
    const r = await regen(gone);
    expect(r.status).toBe(422);
    expect(r.text).toMatch(/读不出来/);
    expect(h.k4).toHaveLength(1);
  });
});

describe('可灵 4K 的真请求体(KlingService.regenerateShotAt4K)', () => {
  // 照 2026-12-16 的零成本探测做:接口回「余额不足」,只看发出去的是什么
  const capture = () => {
    const sent: Array<{ url: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ code: 1102, message: 'Account balance not enough' }), { status: 429 });
    }));
    return sent;
  };
  const real = async () => new ((await import('@/services/kling.service')) as any).RealKlingService();
  it('**kling-v3 + mode 4k**;不再发已下线的 kling-v1-6、可灵不认的 professional 和不存在的 resolution 字段', async () => {
    const sent = capture();
    await expect((await real()).regenerateShotAt4K(inline('f-frame'), 'she turns', { duration: 5, aspectRatio: '9:16' })).rejects.toThrow(/balance/);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://kling.test/v1/videos/image2video');
    expect(sent[0].body).toMatchObject({ model_name: 'kling-v3', mode: '4k', duration: '5', aspect_ratio: '9:16', prompt: 'she turns' });
    expect(sent[0].body.image, '可灵要纯 base64,不带 data: 前缀').toBe(PNG('f-frame').toString('base64'));
    expect(sent[0].body).not.toHaveProperty('resolution');
  });
  it('站内地址原样给不行(可灵打不开);KELING_4K_MODEL 配成不收 4k 的型号直接报清楚', async () => {
    const sent = capture();
    await expect((await real()).regenerateShotAt4K('/api/serve-file?key=abc', 'p')).rejects.toThrow(/公网地址或内嵌图/);
    process.env.KELING_4K_MODEL = 'kling-v2-6';
    try {
      await expect((await real()).regenerateShotAt4K('https://cdn.example/a.png', 'p')).rejects.toThrow(/只有 kling-v3/);
    } finally { delete process.env.KELING_4K_MODEL; }
    expect(sent).toHaveLength(0);
  });
});

describe('多角度图存在本机', () => {
  it('**重画分镜时角度图跟着角色一起送去**(原来存进库之前就被丢掉)', async () => {
    const { sanitizeLockedCharacters } = await import('@/lib/locked-characters');
    const locked = sanitizeLockedCharacters([{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN, refs: [{ role: 'side', url: SIDE }] }]);
    expect(locked[0].refs).toEqual([{ role: 'side', url: SIDE }]);
    const cast: Cast = { lockedCharacters: locked as any, primaryRef: LIN, primaryLocked: true, designed: new Map([['林晚', '']]), protagonistName: '林晚' };
    expect(subjectsForShot(['林晚'], cast)).toEqual([{ name: '林晚', imageUrl: LIN, refImageUrls: [SIDE] }]);
    const { toEngineRefs } = await import('@/lib/engine-refs');
    expect((await toEngineRefs({ referenceImages: [SIDE] })).refs.referenceImages).toEqual([inline('f-side')]);
  });
});
