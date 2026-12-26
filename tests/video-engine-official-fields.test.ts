/**
 * 几家视频引擎发出去的请求体,对照官方文档(2026-12-17 逐家核):首帧是内嵌图(本机存储的分镜图)时送不送得到,
 * 以及几处和官方字段表不符的地方。断言的都是**真发出去的请求体**(fetch 打桩,不真调)。
 *
 *   万相 Wan 3.0   input.media[].url 收 data:{MIME};base64,…      alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference
 *   HappyHorse     首帧在 input.media[] 里(不是 img_url),收 base64  alibabacloud.com/help/en/model-studio/happyhorse-image-to-video-api-reference
 *   LTX(fal)      image_url 收 base64 data URI;duration 只收 6/8/10  fal.ai/models/fal-ai/ltx-2.3/image-to-video/api
 *   Grok Imagine   image 是对象 { url },url 收 base64 data URL        docs.grok.com/developers/rest-api-reference/inference/videos
 *   Seedance(即梦)只收 1 张图:image_urls 或 binary_data_base64(纯 base64)  docs.volcengine.com/docs/85621/1785204
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoProvider } from '@/lib/video-providers/types';

// 万相走 safeFetch,它会先做 DNS 解析 —— 测试里不出网,直接交给下面打桩的 fetch
vi.mock('@/lib/ssrf-guard', async (orig) => ({
  ...(await orig<typeof import('@/lib/ssrf-guard')>()),
  safeFetch: (url: string, init?: RequestInit) => fetch(url, init),
}));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from('frame')]);
const FRAME = `data:image/png;base64,${PNG.toString('base64')}`;
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')}`;
const WEBP = 'data:image/webp;base64,UklGRgAAAABXRUJQ';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const LOCAL = '/api/serve-file?key=abc';

/** 记下每次发出去的请求;一律回 400,让服务在建任务这一步就停,不进轮询 */
const sent: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
beforeEach(() => {
  sent.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
    sent.push({ url: String(url), headers: { ...(init.headers || {}) }, body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response('{"error":"stop here"}', { status: 400 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const last = () => sent.at(-1)!;

describe('万相 Wan 3.0', () => {
  beforeEach(() => { vi.stubEnv('WAN_API_KEY', 'test-wan-key'); vi.stubEnv('WAN_BASE_URL', ''); vi.stubEnv('WAN_MODEL', ''); });
  const run = async (imageUrl?: string) => {
    const { WanService } = await import('@/services/wan.service');
    await new WanService().generateVideo('p', { imageUrl, durationSec: 5 }).catch(() => {});
  };
  it('**内嵌首帧照官方 media 发出去**(此前只认 http,本机分镜图被丢、退成文生视频)', async () => {
    await run(FRAME);
    expect(last().body.input.media).toEqual([{ type: 'first_frame', url: FRAME }]);
  });
  it('公网首帧照发;站内地址(打不开)不发;没首帧就是文生视频', async () => {
    await run('https://cdn.example/f.png');
    expect(last().body.input.media).toEqual([{ type: 'first_frame', url: 'https://cdn.example/f.png' }]);
    for (const u of [LOCAL, undefined]) { await run(u); expect(last().body.input.media, String(u)).toBeUndefined(); }
  });
  it('官方不收的内嵌格式(gif):不发请求,报错让注册表换下一家 —— 不悄悄按纯文字出片', async () => {
    const { WanService } = await import('@/services/wan.service');
    await expect(new WanService().generateVideo('p', { imageUrl: GIF })).rejects.toThrow(/Wan 官方只收.*image\/gif/);
    expect(sent).toHaveLength(0);
  });
  it('注册表里的 wan 把内嵌首帧原样交给服务', async () => {
    const reg = await import('@/lib/video-providers/registry');
    await import('@/lib/video-providers/builtins');
    const wan = reg.getVideoProvider('wan') as VideoProvider;
    expect(wan.acceptsInlineImages).toBe(true);
    await wan.generate({ prompt: 'p', firstFrameUrl: FRAME, durationSec: 5 }).catch(() => {});
    expect(last().body.input.media).toEqual([{ type: 'first_frame', url: FRAME }]);
  });
});

describe('HappyHorse(百炼直连)', () => {
  beforeEach(() => {
    vi.stubEnv('HAPPYHORSE_API_KEY', 'test-hh-key-123');
    vi.stubEnv('HAPPYHORSE_BASE_URL', 'https://dashscope.aliyuncs.com');
    vi.stubEnv('HAPPYHORSE_DISABLE', '');
    vi.stubEnv('HAPPYHORSE_MODEL', '');
  });
  const submit = async (imageUrl?: string) => {
    const { HappyHorseService } = await import('@/services/happyhorse.service');
    await new HappyHorseService().submitTask('p', { imageUrl, aspectRatio: '9:16', duration: 5 }).catch(() => {});
    return last();
  };
  it('**图生视频:首帧在 input.media[] 里,收内嵌图;没有 img_url,也没有图生视频不认的 ratio**', async () => {
    const r = await submit(FRAME);
    expect(r.url).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis');
    expect(r.body.model).toBe('happyhorse-1.1-i2v');
    expect(r.body.input.media).toEqual([{ type: 'first_frame', url: FRAME }]);
    expect(r.body.input).not.toHaveProperty('img_url');
    expect(r.body.parameters).not.toHaveProperty('ratio');
    expect(r.body.parameters.duration).toBe(5);
  });
  it('官方必填的 X-DashScope-Async: enable 要带上', async () => {
    expect((await submit(FRAME)).headers['X-DashScope-Async']).toBe('enable');
  });
  it('公网首帧同样走 media;站内地址 / 没首帧 → 文生视频,画幅走 ratio', async () => {
    expect((await submit('https://cdn.example/f.png')).body.input.media).toEqual([{ type: 'first_frame', url: 'https://cdn.example/f.png' }]);
    for (const u of [LOCAL, undefined]) {
      const r = await submit(u);
      expect(r.body.model, String(u)).toBe('happyhorse-1.1-t2v');
      expect(r.body.input.media).toBeUndefined();
      expect(r.body.parameters.ratio).toBe('9:16');
    }
  });
});

describe('LTX-2.3(fal)', () => {
  beforeEach(() => { vi.stubEnv('LTX_API_KEY', 'test-ltx-key'); vi.stubEnv('LTX_BASE_URL', ''); vi.stubEnv('LTX_MODEL_I2V', ''); vi.stubEnv('LTX_MODEL', ''); });
  const run = async (imageUrl: string, opts: { duration?: number; aspectRatio?: string } = {}) => {
    const { LtxService } = await import('@/services/ltx.service');
    await new LtxService().generateVideo(imageUrl, 'p', opts).catch(() => {});
    return last();
  };
  it('**内嵌首帧走图生视频端点、照发 image_url**(此前被 isHttp 丢掉、退成文生视频)', async () => {
    const r = await run(FRAME);
    expect(r.url).toBe('https://queue.fal.run/fal-ai/ltx-2.3/image-to-video');
    expect(r.body.image_url).toBe(FRAME);
  });
  it('文生视频遇到 16:9 / 9:16 以外的画幅:不发请求,报错换下一家(不发画幅会默认出 16:9)', async () => {
    const { LtxService } = await import('@/services/ltx.service');
    await expect(new LtxService().generateVideo('', 'p', { aspectRatio: '1:1' })).rejects.toThrow(/只出 16:9/);
    expect(sent).toHaveLength(0);
  });
  it('时长落到端点收的档位(Pro 6/8/10,/fast 6–20 偶数);画幅只发 16:9 / 9:16;不发 enhance_prompt', async () => {
    let r = await run(FRAME, { duration: 5, aspectRatio: '1:1' });
    expect(r.body.duration).toBe(6);
    expect(r.body).not.toHaveProperty('aspect_ratio');
    expect(r.body).not.toHaveProperty('enhance_prompt');
    r = await run('', { duration: 9, aspectRatio: '9:16' });
    expect(r.url).toContain('text-to-video');
    expect([r.body.duration, r.body.aspect_ratio]).toEqual([10, '9:16']);
    vi.stubEnv('LTX_MODEL_I2V', 'fal-ai/ltx-2.3/image-to-video/fast');
    r = await run(FRAME, { duration: 13 });
    expect(r.url).toContain('/fast');
    expect(r.body.duration).toBe(14);
  });
});

describe('Grok Imagine', () => {
  beforeEach(() => { vi.stubEnv('GROK_API_KEY', 'test-grok-key'); vi.stubEnv('GROK_BASE_URL', ''); vi.stubEnv('GROK_VIDEO_MODEL', ''); });
  it('**image 是对象 { url },内嵌首帧照发;参考图也是 [{ url }];不发官方没有的 generate_audio**', async () => {
    const { GrokImagineService } = await import('@/services/grok-imagine.service');
    await new GrokImagineService().generateVideo(FRAME, 'p', { referenceImages: [JPEG, LOCAL, 'https://cdn.example/r.png'], nativeAudio: true }).catch(() => {});
    const b = last().body;
    expect(b.image).toEqual({ url: FRAME });
    expect(b.reference_images).toEqual([{ url: JPEG }, { url: 'https://cdn.example/r.png' }]);
    expect(b).not.toHaveProperty('generate_audio');
    expect(b.model).toBe('grok-imagine-video'); // 官方价目表仍列着(1.5 用 GROK_VIDEO_MODEL 切)
  });
});

describe('Seedance(火山 visual 接口)', () => {
  let svc: any; let build: any;
  beforeAll(async () => {
    const m = await import('@/services/seedance.service');
    svc = new m.SeedanceService({ accessKey: 'test-ak', secretKey: 'test-sk' });
    build = m.buildSeedanceOptionsFromInput;
  });
  const submit = async (input: any) => { await svc.submitTask(build({ prompt: 'p', ...input })).catch(() => {}); return last().body; };
  const CHAR = { imageUrl: 'https://cdn.example/char.png', name: '林晚' };
  it('**只发首帧这一张**:公网首帧进 image_urls(1 张),没有 first_frame_image,角色图不发', async () => {
    const b = await submit({ firstFrameUrl: 'https://cdn.example/f.png', subjectReferences: [CHAR], referenceImages: ['https://cdn.example/s.png'] });
    expect(b.image_urls).toEqual(['https://cdn.example/f.png']);
    expect(b).not.toHaveProperty('first_frame_image');
    expect(JSON.stringify(b)).not.toContain('char.png');
    expect(JSON.stringify(b)).not.toContain('s.png');
  });
  it('JPEG / PNG 内嵌首帧进 binary_data_base64,去掉 data: 前缀(官方要纯 base64)', async () => {
    for (const f of [FRAME, JPEG]) {
      const b = await submit({ firstFrameUrl: f });
      expect(b.binary_data_base64).toEqual([f.split(',')[1]]);
      expect(b).not.toHaveProperty('image_urls');
    }
  });
  it('只有角色图、没有首帧:不把角色图当首帧发(此前角色图排第一张)', async () => {
    const b = await submit({ subjectReferences: [CHAR] });
    expect(b).not.toHaveProperty('image_urls');
    expect(b).not.toHaveProperty('binary_data_base64');
  });
  it('官方只收 JPEG / PNG:webp 内嵌首帧不发请求,报错让注册表换下一家', async () => {
    await expect(svc.submitTask(build({ prompt: 'p', firstFrameUrl: WEBP }))).rejects.toThrow(/只收 jpeg \/ jpg \/ png/);
    expect(sent).toHaveLength(0);
  });
  it('注册表:不再算多主体参考(官方只收 1 张首帧),也不声明收内嵌图(req_key 不在官方文档里)', async () => {
    const reg = await import('@/lib/video-providers/registry');
    await import('@/lib/video-providers/builtins');
    const p = reg.getVideoProvider('seedance')!;
    expect(p.supportsSubjectReference).toBe(false);
    expect(p.acceptsInlineImages).toBeFalsy();
  });
});
