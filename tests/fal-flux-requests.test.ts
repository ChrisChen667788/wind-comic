/**
 * fal.ai 的请求发得对不对(issue #2)。
 *
 * 病根:带参考图时用的接口名 `fal-ai/flux-kontext/max` **不存在** —— 于是「只配了 FAL_API_KEY」的人一带角色图就必然失败,
 * 链路换到下一个引擎按文字画。以前的测试只测了「fal 排在前面」,没有一条看过发出去的请求。
 *
 * 下面的字段表抄自 fal 公开的接口描述(2026-12-16,
 * https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<接口名>),不是照着我们自己的代码写的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ASPECTS = ['21:9', '16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16', '9:21'];
const COMMON = ['prompt', 'num_images', 'aspect_ratio', 'output_format', 'seed', 'sync_mode', 'safety_tolerance', 'enhance_prompt'];
const OFFICIAL: Record<string, { required: string[]; fields: string[] }> = {
  'fal-ai/flux-pro/v1.1-ultra': { required: ['prompt'], fields: [...COMMON, 'raw', 'image_url', 'image_prompt_strength'] },
  'fal-ai/flux-pro/kontext/max': { required: ['prompt', 'image_url'], fields: [...COMMON, 'guidance_scale', 'image_url'] },
  'fal-ai/flux-pro/kontext/max/multi': { required: ['prompt', 'image_urls'], fields: [...COMMON, 'guidance_scale', 'image_urls'] },
};

type Call = { url: string; method: string; body?: any; auth?: string };
let calls: Call[];
let submitReply: Record<string, unknown>;

beforeEach(() => {
  calls = [];
  submitReply = { request_id: 'r1' };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers?.Authorization });
    const json = init.method === 'POST' ? submitReply : /\/status/.test(String(url)) ? { status: 'COMPLETED' } : { images: [{ url: 'https://fal.media/out.png', width: 1, height: 1 }] };
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function run(fn: (s: any) => Promise<string>) {
  const { FalFluxService } = await import('@/services/fal-flux.service');
  const p = fn(new FalFluxService('test-fal'));
  await vi.advanceTimersByTimeAsync(10_000);
  return p;
}

function expectOfficial(call: Call) {
  const id = call.url.replace('https://queue.fal.run/', '');
  const spec = OFFICIAL[id];
  expect(spec, `接口名 ${id} 不在 fal 的公开清单里`).toBeTruthy();
  for (const r of spec.required) expect(call.body, `${id} 缺必填字段 ${r}`).toHaveProperty(r);
  expect(Object.keys(call.body).filter((k) => !spec.fields.includes(k)), `${id} 没有这些字段`).toEqual([]);
  expect(ASPECTS).toContain(call.body.aspect_ratio);
  return id;
}

const A = 'https://cdn.example/a.png';
const B = 'data:image/png;base64,AAAA';

describe('出图', () => {
  it('**一张参考图:用 Kontext 单图接口,图在 image_url**', async () => {
    expect(await run((s) => s.generateImage('a hero', { referenceImages: [A], aspectRatio: '9:16' }))).toBe('https://fal.media/out.png');
    expect(expectOfficial(calls[0])).toBe('fal-ai/flux-pro/kontext/max');
    expect(calls[0].body.image_url).toBe(A);
    expect(calls[0].body.aspect_ratio).toBe('9:16');
  });

  it('**两张以上:用多图接口,全部在 image_urls,内嵌图照收**', async () => {
    await run((s) => s.generateImage('two heroes', { referenceImages: [A, B], aspectRatio: '16:9' }));
    expect(expectOfficial(calls[0])).toBe('fal-ai/flux-pro/kontext/max/multi');
    expect(calls[0].body.image_urls).toEqual([A, B]);
    expect(calls[0].body).not.toHaveProperty('image_url');
  });

  it('没有参考图:纯文字接口,不带图片字段', async () => {
    for (const opts of [undefined, {}, { referenceImages: [] }]) {
      calls = [];
      await run((s) => s.generateImage('a city', opts));
      expect(expectOfficial(calls[0])).toBe('fal-ai/flux-pro/v1.1-ultra');
      expect(calls[0].body).not.toHaveProperty('image_url');
      expect(calls[0].body).not.toHaveProperty('image_urls');
    }
  });

  it('项目支持的每种画幅都落在 fal 认的取值里;2.35:1 归到 21:9', async () => {
    for (const [ours, theirs] of [['16:9', '16:9'], ['9:16', '9:16'], ['1:1', '1:1'], ['4:3', '4:3'], ['3:4', '3:4'], ['2.35:1', '21:9'], ['2.39:1', '21:9']]) {
      calls = [];
      await run((s) => s.generateImage('x', { referenceImages: [A], aspectRatio: ours }));
      expect(calls[0].body.aspect_ratio, ours).toBe(theirs);
      expectOfficial(calls[0]);
    }
  });
});

describe('局部重绘', () => {
  it('用 Kontext 单图接口,画幅跟着项目', async () => {
    expect(await run((s) => s.editImage(B, 'fix the hand', { aspectRatio: '9:16' }))).toBe('https://fal.media/out.png');
    expect(expectOfficial(calls[0])).toBe('fal-ai/flux-pro/kontext/max');
    expect(calls[0].body).toMatchObject({ image_url: B, prompt: 'fix the hand', aspect_ratio: '9:16' });
  });
  it('没给画幅就不写这个字段(对方按原图)', async () => {
    await run((s) => s.editImage(A, 'fix'));
    expect(calls[0].body).not.toHaveProperty('aspect_ratio');
  });
});

describe('取结果', () => {
  it('用提交时返回的地址查状态、取结果(多图接口的查询地址和提交地址不是同一个前缀)', async () => {
    submitReply = { request_id: 'r9', status_url: 'https://queue.fal.run/fal-ai/flux-pro/requests/r9/status', response_url: 'https://queue.fal.run/fal-ai/flux-pro/requests/r9' };
    await run((s) => s.generateImage('x', { referenceImages: [A, B] }));
    expect(calls.slice(1).map((c) => c.url.split('?')[0])).toEqual([submitReply.status_url, submitReply.response_url]);
    expect(calls.slice(1).every((c) => c.auth === 'Key test-fal')).toBe(true);
  });

  it('**返回的地址不是 fal 的域名:不去,密钥不外发**', async () => {
    for (const evil of ['https://evil.example/status', 'https://queue.fal.run.evil.example/x', 'http://queue.fal.run/x']) {
      calls = [];
      submitReply = { request_id: 'r2', status_url: evil, response_url: evil };
      await run((s) => s.generateImage('x', { referenceImages: [A] }));
      expect(calls.every((c) => c.url.startsWith('https://queue.fal.run/')), evil).toBe(true);
      expect(calls.length).toBeGreaterThan(2);
    }
  });

  it('没给地址:按接口名拼', async () => {
    await run((s) => s.generateImage('x', { referenceImages: [A] }));
    expect(calls[1].url.split('?')[0]).toBe('https://queue.fal.run/fal-ai/flux-pro/kontext/max/requests/r1/status');
    expect(calls[2].url.split('?')[0]).toBe('https://queue.fal.run/fal-ai/flux-pro/kontext/max/requests/r1');
  });
});

it('全仓不再出现那个不存在的接口名(说明它为什么错的注释除外)', async () => {
  const fs = await import('fs');
  const path = await import('path');
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []);
  const strip = (t: string) => t.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  expect(['lib', 'services', 'app'].flatMap(walk).filter((f) => strip(fs.readFileSync(f, 'utf-8')).includes('fal-ai/flux-kontext'))).toEqual([]);
});
