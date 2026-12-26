/**
 * 方舟 Seedance(seedance-ark,v13.31):请求体、建任务 + 轮询、注册与「配了就用得上」、记账单价。
 * 期望值抄的是官方文档(docs.volcengine.com/docs/ark/video-generation-tutorial、seedance-2-0、seedance-2-5、seedance-2-5-prompt-guide、
 * create-video-generation-task-api、get-video-generation-task-api、error-codes,2026-12-18 读),
 * 不是从实现里反推;真请求是否被接受由付费真测确认(见 VERSIONS v13.31)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSeedanceArkRequest, arkImage, seedanceArkCostCny, SeedanceArkService, hasSeedanceArk, SEEDANCE_ARK_DEFAULT_BASE,
} from '@/services/seedance-ark.service';

const PNG = `data:image/png;base64,${Buffer.from('frame').toString('base64')}`;
const LIN = `data:image/jpeg;base64,${Buffer.from('lin').toString('base64')}`;
const LU = 'https://cdn.example/lu.png';
const ENV = { SEEDANCE_ARK_API_KEY: 'k-test' };
const V20 = { ...ENV, SEEDANCE_ARK_MODEL: 'doubao-seedance-2-0-260128' };
const images = (b: Record<string, unknown>) => (b.content as Array<{ type: string; image_url?: { url: string }; role?: string; text?: string }>).filter((c) => c.type === 'image_url');
const text = (b: Record<string, unknown>) => (b.content as Array<{ type: string; text?: string }>)[0].text;

afterEach(() => { vi.unstubAllGlobals(); for (const k of ['SEEDANCE_ARK_API_KEY', 'ARK_API_KEY', 'PLUGIN_CHAIN_MODE', 'SEEDANCE_ARK_MODEL']) delete process.env[k]; });

describe('请求体', () => {
  it('文生视频:只有文字;**默认型号是接口支持的最新最强一档(2.5 标准版,维护者 12-18 定)**;画幅、分辨率(默认 720p)、时长都是顶层字段;默认不生成音频(官方默认是生成)、不加水印', () => {
    expect(buildSeedanceArkRequest('雨夜', { aspectRatio: '9:16', durationSec: 6 }, ENV)).toEqual({
      model: 'doubao-seedance-2-5-260628', content: [{ type: 'text', text: '雨夜' }], resolution: '720p', ratio: '9:16', duration: 6, generate_audio: false, watermark: false,
    });
  });
  it('**只有分镜图、没有角色图:首帧模式,ratio 必须是 adaptive**(官方:首帧模式画幅跟首帧)', () => {
    const b = buildSeedanceArkRequest('她回头', { firstFrame: PNG, aspectRatio: '9:16' }, ENV);
    expect(images(b)).toEqual([{ type: 'image_url', image_url: { url: PNG }, role: 'first_frame' }]);
    expect(b.ratio).toBe('adaptive');
    expect(text(b)).toBe('她回头');
  });
  it('**有角色图:参考图模式**,分镜图第 1 张并写明以它开场,后面是这一镜的人(按名字写明谁是谁),再后面是场景参考;画幅按项目', () => {
    const b = buildSeedanceArkRequest('两人对视', { firstFrame: PNG, subjects: [{ imageUrl: LIN, name: '林晚' }, { imageUrl: LU, name: '陆沉' }], referenceImages: ['https://cdn.example/scene.png'], aspectRatio: '16:9' }, ENV);
    expect(images(b).map((c) => [c.image_url!.url, c.role])).toEqual([[PNG, 'reference_image'], [LIN, 'reference_image'], [LU, 'reference_image'], ['https://cdn.example/scene.png', 'reference_image']]);
    expect(images(b).some((c) => c.role === 'first_frame'), '两种模式不能混用').toBe(false);
    expect(b.ratio).toBe('16:9');
    // 2.5 提示词指南:「图片 1 为首帧」「图片 1 是主角张三」(带空格);参考图任务显式标 reference
    expect(text(b)).toMatch(/^图片 1 为首帧,这一镜从它开场.*;图片 2 是「林晚」、图片 3 是「陆沉」,保持.*容貌、发型和服装.*。两人对视$/);
    expect(b.omni_reference_task_type).toBe('reference');
  });
  it('2.0 系:按 2.0 教程写「首帧为图片1」「图片2」(不带空格),不发只有 2.5 认的 omni_reference_task_type;首帧模式也不发', () => {
    const b = buildSeedanceArkRequest('两人对视', { firstFrame: PNG, subjects: [{ imageUrl: LIN, name: '林晚' }] }, V20);
    expect(text(b)).toMatch(/^首帧为图片1,这一镜从它开场.*;图片2是「林晚」,保持/);
    expect(b).not.toHaveProperty('omni_reference_task_type');
    expect(buildSeedanceArkRequest('p', { firstFrame: PNG }, ENV)).not.toHaveProperty('omni_reference_task_type');
  });
  it('没有分镜图只有角色图:图从 1 开始数;「主角图」这种内部占位名不写进提示词', () => {
    const b = buildSeedanceArkRequest('p', { subjects: [{ imageUrl: LIN, name: '__cameo_primary__' }] }, ENV);
    expect(text(b)).toMatch(/^图片 1 是片中角色/);
  });
  it('参考图不超过这个型号的上限(2.0 系 9 张、2.5 30 张),同一张不发两次', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ imageUrl: `https://cdn.example/${i}.png`, name: `角色${i}` }));
    expect(images(buildSeedanceArkRequest('p', { firstFrame: PNG, subjects: many }, V20))).toHaveLength(9);
    expect(images(buildSeedanceArkRequest('p', { firstFrame: PNG, subjects: many }, ENV))).toHaveLength(13);
    const same = buildSeedanceArkRequest('p', { firstFrame: PNG, subjects: [{ imageUrl: PNG, name: '林晚' }] }, ENV);
    expect(images(same)).toHaveLength(1);
    expect(text(same), '同一张图既是分镜又是这个人:不重发,但要写明是谁').toMatch(/图片 1 是「林晚」/);
  });
  it('没给画幅(或给了官方不收的):不写 ratio,交给上游按模式默认;首帧模式照旧 adaptive', () => {
    expect(buildSeedanceArkRequest('p', { subjects: [{ imageUrl: LU, name: 'x' }] }, ENV)).not.toHaveProperty('ratio');
    expect(buildSeedanceArkRequest('p', { aspectRatio: '2:1' }, ENV)).not.toHaveProperty('ratio');
    expect(buildSeedanceArkRequest('p', { firstFrame: PNG }, ENV).ratio).toBe('adaptive');
  });
  it('内嵌图格式名转小写(官方要求);官方不收的格式直接报错让注册表换下一家;站内地址不发', () => {
    expect(arkImage(`data:image/PNG;base64,AAAA`)).toBe('data:image/png;base64,AAAA');
    expect(() => arkImage('data:image/svg+xml;base64,AAAA')).toThrow(/不收 svg/);
    expect(arkImage('/api/serve-file?key=abc')).toBeUndefined();
    expect(images(buildSeedanceArkRequest('p', { firstFrame: '/api/serve-file?key=abc' }, ENV))).toEqual([]);
  });
  it('时长:2.0 系 4–15 秒,2.5 系 4–30 秒;分辨率不在这个型号的档位里就报错(Flash / Fast / Mini 出不了 1080p、4K)', () => {
    expect(buildSeedanceArkRequest('p', { durationSec: 2 }, ENV).duration).toBe(4);
    expect(buildSeedanceArkRequest('p', { durationSec: 40 }, V20).duration).toBe(15);
    expect(buildSeedanceArkRequest('p', { durationSec: 40 }, ENV).duration).toBe(30);
    expect(buildSeedanceArkRequest('p', { resolution: '4k', model: 'doubao-seedance-2-5-260628' }, ENV).resolution).toBe('4k');
    expect(() => buildSeedanceArkRequest('p', { resolution: '4k', model: 'doubao-seedance-2-0-fast-260128' }, ENV)).toThrow(/不出 4k/);
    expect(() => buildSeedanceArkRequest('p', { resolution: '1080p', model: 'some-gateway-name' }, ENV), '认不出的型号按保守规格').toThrow(/不出 1080p/);
    expect(buildSeedanceArkRequest('p', {}, { ...ENV, SEEDANCE_ARK_RESOLUTION: '480p' }).resolution).toBe('480p');
  });
  it('要原生音频才开 generate_audio', () => {
    expect(buildSeedanceArkRequest('p', { nativeAudio: true }, ENV).generate_audio).toBe(true);
  });
  it('按官方价目估花费:token × 单价', () => {
    expect(seedanceArkCostCny('doubao-seedance-2-0-260128', '720p', 108_000)).toBe(4.97);
    expect(seedanceArkCostCny('unknown', '720p', 108_000)).toBeUndefined();
  });
});

describe('建任务 + 轮询', () => {
  const stub = (polls: Array<{ status: number; body: unknown }>, create: { status: number; body: unknown } = { status: 200, body: { id: 'cgt-1' } }) => {
    const calls: Array<{ url: string; method: string; body?: any; auth?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : undefined, auth: init?.headers?.Authorization });
      const r = (init?.method === 'POST') ? create : polls.shift() || { status: 200, body: { status: 'running' } };
      return new Response(JSON.stringify(r.body), { status: r.status });
    }));
    return calls;
  };
  it('**POST {base}/contents/generations/tasks,再 GET …/{id},直到 succeeded 取 content.video_url**', async () => {
    const calls = stub([{ status: 200, body: { status: 'queued' } }, { status: 200, body: { status: 'running' } }, { status: 200, body: { status: 'succeeded', content: { video_url: 'https://out.test/v.mp4' }, usage: { completion_tokens: 108_000 } } }]);
    const r = await new SeedanceArkService(ENV).generateVideo('p', { firstFrame: PNG, pollMs: 1 });
    expect(r).toMatchObject({ videoUrl: 'https://out.test/v.mp4', taskId: 'cgt-1', model: 'doubao-seedance-2-5-260628', completionTokens: 108_000, estCostCny: 7.56 });
    expect(calls[0]).toMatchObject({ url: `${SEEDANCE_ARK_DEFAULT_BASE}/contents/generations/tasks`, method: 'POST', auth: 'Bearer k-test' });
    expect(calls[0].body.content[1].role).toBe('first_frame');
    expect(calls.slice(1).every((c) => c.url === `${SEEDANCE_ARK_DEFAULT_BASE}/contents/generations/tasks/cgt-1`)).toBe(true);
  });
  it('网关地址可配(去掉末尾斜杠)', async () => {
    const calls = stub([{ status: 200, body: { status: 'succeeded', content: { video_url: 'https://out.test/v.mp4' } } }]);
    await new SeedanceArkService({ ...ENV, SEEDANCE_ARK_BASE_URL: 'https://gw.example/api/v3/' }).generateVideo('p', { pollMs: 1 });
    expect(calls[0].url).toBe('https://gw.example/api/v3/contents/generations/tasks');
  });
  it('失败 / 过期 / 建任务被拒 / 查询 401:都报清楚原因(注册表才换得了下一家)', async () => {
    stub([{ status: 200, body: { status: 'failed', error: { code: 'InputImageSensitiveContentDetected', message: 'sensitive' } } }]);
    await expect(new SeedanceArkService(ENV).generateVideo('p', { pollMs: 1 })).rejects.toThrow(/失败.*InputImageSensitiveContentDetected/);
    stub([{ status: 200, body: { status: 'expired' } }]);
    await expect(new SeedanceArkService(ENV).generateVideo('p', { pollMs: 1 })).rejects.toThrow(/过期/);
    stub([{ status: 200, body: { status: 'cancelled' } }]);
    await expect(new SeedanceArkService(ENV).generateVideo('p', { pollMs: 1 }), '官方第六种状态:取消了就别一直等到超时').rejects.toThrow(/被取消/);
    stub([], { status: 400, body: { error: { code: 'InvalidParameter.TaskTypeConstraint', message: 'ratio must be adaptive' } } });
    await expect(new SeedanceArkService(ENV).generateVideo('p', { pollMs: 1 })).rejects.toThrow(/HTTP 400.*TaskTypeConstraint/);
    stub([{ status: 401, body: {} }]);
    await expect(new SeedanceArkService(ENV).generateVideo('p', { pollMs: 1 })).rejects.toThrow(/401/);
    stub([{ status: 503, body: {} }, { status: 200, body: { status: 'succeeded', content: { video_url: 'https://out.test/v.mp4' } } }]);
    await expect(new SeedanceArkService(ENV).generateVideo('p', { pollMs: 1 }), '查询时的 503 等一轮再问').resolves.toMatchObject({ videoUrl: 'https://out.test/v.mp4' });
  });
  it('请求体超过官方 64MB 上限:不发,报清楚(上游只会回一个笼统的错)', async () => {
    const calls = stub([]);
    const big = (i: number) => `data:image/png;base64,${'A'.repeat(17 * 1024 * 1024)}${i}`;
    const subjects = [1, 2, 3, 4].map((i) => ({ imageUrl: big(i), name: `p${i}` }));
    await expect(new SeedanceArkService(ENV).generateVideo('p', { subjects, pollMs: 1 })).rejects.toThrow(/超过方舟 64MB/);
    expect(calls).toEqual([]);
  });
  it('**角色图被判含真人脸(官方 InputImageSensitiveContentDetected.PrivacyInformation):去掉角色图、只用分镜图作首帧再出一次**,结果标出来', async () => {
    const posts: any[] = [];
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(init.body));
        if (n++ === 0) return new Response(JSON.stringify({ error: { code: 'InputImageSensitiveContentDetected.PrivacyInformation', message: '输入图片可能包含真人,请您更换后重试。' } }), { status: 400 });
        return new Response(JSON.stringify({ id: 'cgt-2' }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'succeeded', content: { video_url: 'https://out.test/v.mp4' } }), { status: 200 });
    }));
    const r = await new SeedanceArkService(ENV).generateVideo('p', { firstFrame: PNG, subjects: [{ imageUrl: LIN, name: '林晚' }], aspectRatio: '9:16', pollMs: 1 });
    expect(r).toMatchObject({ videoUrl: 'https://out.test/v.mp4', refsDropped: 'privacy' });
    expect(posts).toHaveLength(2);
    expect(images(posts[0]).map((c) => c.role)).toEqual(['reference_image', 'reference_image']);
    expect(images(posts[1]), '第二次只有分镜图、首帧模式').toEqual([{ type: 'image_url', image_url: { url: PNG }, role: 'first_frame' }]);
    expect(posts[1].ratio).toBe('adaptive');
    expect(JSON.stringify(posts[1])).not.toContain(LIN);
  });
  it('**网关的参考图不收本机图片(实测:某方舟格式网关回「base64 image is not supported」)→ 去掉角色图,只用分镜图作首帧再出一次**;带的全是公网地址时不重试', async () => {
    const posts: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      if (init?.method === 'POST') {
        const b = JSON.parse(init.body); posts.push(b);
        if (b.content.some((c: any) => c.role === 'reference_image' && String(c.image_url?.url).startsWith('data:'))) {
          return new Response(JSON.stringify({ error: { message: '{"error":{"code":"InvalidParameter","message":"base64 image is not supported for video submission; please provide a public image URL Request id: x"}}' } }), { status: 400 });
        }
        return new Response(JSON.stringify({ id: 'cgt-3' }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'succeeded', content: { video_url: 'https://out.test/v.mp4' } }), { status: 200 });
    }));
    const r = await new SeedanceArkService(ENV).generateVideo('p', { firstFrame: PNG, subjects: [{ imageUrl: LIN, name: '林晚' }], resolution: '4k', aspectRatio: '9:16', pollMs: 1 });
    expect(r).toMatchObject({ videoUrl: 'https://out.test/v.mp4', refsDropped: 'inline', model: 'doubao-seedance-2-5-260628' });
    expect(posts).toHaveLength(2);
    expect(images(posts[1]), '第二次只有分镜图、首帧模式(首帧收内嵌图)').toEqual([{ type: 'image_url', image_url: { url: PNG }, role: 'first_frame' }]);
    expect(posts[1].resolution).toBe('4k');
    expect(posts[1]).not.toHaveProperty('omni_reference_task_type');
    const calls = stub([], { status: 400, body: { error: { message: 'base64 image is not supported for video submission; please provide a public image URL' } } });
    await expect(new SeedanceArkService(ENV).generateVideo('p', { firstFrame: 'https://cdn.example/f.png', subjects: [{ imageUrl: LU, name: '陆沉' }], pollMs: 1 }), '全是公网地址:这句话不该出现,原样报').rejects.toThrow(/base64 image is not supported/);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
  it('真人脸拒在任务失败里回来也一样(进度条不倒退);本来就没带角色图的不重试(没得可去),别的拒绝原样报', async () => {
    let posts = 0, polls = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      if (init?.method === 'POST') { posts++; polls = 0; return new Response(JSON.stringify({ id: `cgt-${posts}` }), { status: 200 }); }
      polls++;
      const body = posts === 1 ? (polls < 4 ? { status: 'running' } : { status: 'failed', error: { code: 'InputImageSensitiveContentDetected.PrivacyInformation' } }) : { status: 'succeeded', content: { video_url: 'https://out.test/v2.mp4' } };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const prog: number[] = [];
    expect(await new SeedanceArkService(ENV).generateVideo('p', { firstFrame: PNG, subjects: [{ imageUrl: LIN, name: '林晚' }], pollMs: 1, maxPolls: 6, onProgress: (p) => prog.push(p) })).toMatchObject({ videoUrl: 'https://out.test/v2.mp4', refsDropped: 'privacy' });
    expect(Math.max(...prog.slice(0, 4))).toBeGreaterThan(5);
    expect(prog, '进度只增不减').toEqual([...prog].sort((a, b) => a - b));
    expect(prog.at(-1)).toBe(100);
    const calls = stub([], { status: 400, body: { error: { code: 'InputImageSensitiveContentDetected.PrivacyInformation' } } });
    await expect(new SeedanceArkService(ENV).generateVideo('p', { firstFrame: PNG, pollMs: 1 })).rejects.toThrow(/PrivacyInformation/);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    const c2 = stub([], { status: 400, body: { error: { code: 'InputImageSensitiveContentDetected.PolicyViolation' } } });
    await expect(new SeedanceArkService(ENV).generateVideo('p', { firstFrame: PNG, subjects: [{ imageUrl: LIN, name: '林晚' }], pollMs: 1 })).rejects.toThrow(/PolicyViolation/);
    expect(c2.filter((c) => c.method === 'POST'), '不是真人脸的拒绝不重试').toHaveLength(1);
  });
  it('没配 key 不发请求', async () => {
    const calls = stub([]);
    await expect(new SeedanceArkService({}).generateVideo('p')).rejects.toThrow(/未配置/);
    expect(calls).toEqual([]);
    expect(hasSeedanceArk({ ARK_API_KEY: 'x' })).toBe(true);
    expect(hasSeedanceArk({ SEEDANCE_ARK_API_KEY: 'your_key' })).toBe(false);
  });
});

describe('注册与「配了就用得上」', () => {
  const okFetch = () => {
    const posts: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      if (init?.method === 'POST') { posts.push(JSON.parse(init.body)); return new Response(JSON.stringify({ id: 't' }), { status: 200 }); }
      return new Response(JSON.stringify({ status: 'succeeded', usage: { completion_tokens: 108000 }, content: { video_url: 'https://out.test/seed.mp4' } }), { status: 200 });
    }));
    return posts;
  };
  it('注册表里有它:收内嵌图、收角色图、配了 key 才可用;把首帧和角色图都交给服务', async () => {
    await import('@/lib/video-providers/builtins');
    const { getVideoProvider } = await import('@/lib/video-providers/registry');
    const p = getVideoProvider('seedance-ark')!;
    expect(p).toMatchObject({ acceptsInlineImages: true, supportsSubjectReference: true, supportsImage2Video: true, maxDurationSec: 30 });
    process.env.SEEDANCE_ARK_MODEL = 'doubao-seedance-2-0-260128';
    expect(p.maxDurationSec, '时长上限跟着配的型号走').toBe(15);
    delete process.env.SEEDANCE_ARK_MODEL;
    expect(p.available()).toBe(false);
    process.env.SEEDANCE_ARK_API_KEY = 'k';
    expect(p.available()).toBe(true);
    const posts = okFetch();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 });
    try {
      const r = await p.generate({ prompt: 'p', firstFrameUrl: PNG, subjectReferences: [{ imageUrl: LIN, name: '林晚' }], aspectRatio: '9:16', durationSec: 5 });
      expect(r).toMatchObject({ videoUrl: 'https://out.test/seed.mp4', provider: 'seedance-ark' });
    } finally { vi.useRealTimers(); }
    expect(images(posts[0]).map((c) => c.image_url!.url)).toEqual([PNG, LIN]);
  }, 30_000);
  it('**默认 PLUGIN_CHAIN_MODE 没设时,配了它整片视频就走注册表**(原来注册表里的引擎默认一个都用不上);显式设了 off 就听用户的;没配照旧', async () => {
    const { withVideoPlugin } = await import('@/lib/plugin-chain-router');
    const { getVideoProvider } = await import('@/lib/video-providers/registry');
    await import('@/lib/video-providers/builtins');
    expect(getVideoProvider('seedance-ark')).toBeTruthy();
    const legacy = async () => 'https://out.test/legacy.mp4';
    expect(await withVideoPlugin({ prompt: 'p' }, legacy), '没配:照旧走编排器').toBe('https://out.test/legacy.mp4');
    process.env.SEEDANCE_ARK_API_KEY = 'k';
    okFetch();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 });
    try {
      const report = vi.fn();
      expect(await withVideoPlugin({ prompt: 'p', durationSec: 5 }, legacy, report)).toBe('https://out.test/seed.mp4');
      expect(report).toHaveBeenCalledWith('seedance-ark', expect.objectContaining({ completionTokens: 108000, estCostCny: 7.56 }));
      process.env.PLUGIN_CHAIN_MODE = 'off';
      expect(await withVideoPlugin({ prompt: 'p', durationSec: 5 }, legacy), '用户显式关了插件链').toBe('https://out.test/legacy.mp4');
    } finally { vi.useRealTimers(); }
  }, 30_000);
});

describe('单镜重生(重拍按钮 / 自动修复)也用得上它', () => {
  const legacy = [{ name: 'kling', gen: async () => 'https://out.test/kling.mp4' }];
  const ctx = { prompt: 'p', frame: PNG, subjects: [{ imageUrl: LIN, name: '林晚' }], aspectRatio: '9:16', durationSec: 5, shotNumber: 3 };
  it('**配了、没显式设 PLUGIN_CHAIN_MODE:排第一**,带首帧和这一镜的人;要首尾帧时排最后;没配 / 显式 off:链不变', async () => {
    await import('@/lib/video-providers/builtins');
    const { withRegistryRegen } = await import('@/lib/regen-registry');
    delete process.env.PLUGIN_CHAIN_MODE;
    expect((await withRegistryRegen(legacy, ctx)).map((a) => a.name), '没配').toEqual(['kling']);
    process.env.SEEDANCE_ARK_API_KEY = 'k';
    const { db } = await import('@/lib/db');
    const userId = 'test-ark-regen-cost';
    db.prepare("INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','test','user',?)").run(userId, userId + '@test.local', new Date().toISOString());
    db.prepare('DELETE FROM cost_log WHERE user_id = ?').run(userId);
    const chain = await withRegistryRegen(legacy, { ...ctx, billing: {userId} });
    expect(chain.map((a) => a.name)).toEqual(['seedance-ark', 'kling']);
    expect((await withRegistryRegen(legacy, { ...ctx, tailFrame: true })).map((a) => a.name)).toEqual(['kling', 'seedance-ark']);
    expect((await withRegistryRegen([], ctx)).map((a) => a.name), '只配了 Seedance:不再直接掉进 Ken Burns 占位片').toEqual(['seedance-ark']);
    const posts: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      if (init?.method === 'POST') { posts.push(JSON.parse(init.body)); return new Response(JSON.stringify({ id: 't' }), { status: 200 }); }
      return new Response(JSON.stringify({ status: 'succeeded', usage: { completion_tokens: 108000 }, content: { video_url: 'https://out.test/regen.mp4' } }), { status: 200 });
    }));
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 });
    try { expect(await chain[0].gen()).toBe('https://out.test/regen.mp4'); } finally { vi.useRealTimers(); }
    expect(images(posts[0]).map((c) => c.image_url!.url)).toEqual([PNG, LIN]);
    expect(posts[0]).toMatchObject({ ratio: '9:16', duration: 5 });
    const bills = db.prepare('SELECT metadata, cost_cny FROM cost_log WHERE user_id = ?').all(userId) as {metadata:string;cost_cny:number}[];
    expect(bills.map(b => b.cost_cny)).toEqual([7.56]);
    expect(JSON.parse(bills[0].metadata)).toMatchObject({ completionTokens: 108000, shotNumber: 3 });
    db.prepare('DELETE FROM cost_log WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    // 角色图被判含真人脸:去掉后再出一次,并通过 notice 告诉用户
    const said: string[] = [];
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      if (init?.method === 'POST') return n++ === 0 ? new Response(JSON.stringify({ error: { code: 'InputImageSensitiveContentDetected.PrivacyInformation' } }), { status: 400 }) : new Response(JSON.stringify({ id: 't2' }), { status: 200 });
      return new Response(JSON.stringify({ status: 'succeeded', content: { video_url: 'https://out.test/regen2.mp4' } }), { status: 200 });
    }));
    const chain2 = await withRegistryRegen(legacy, { ...ctx, notice: (t) => said.push(t) });
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 });
    try { expect(await chain2[0].gen()).toBe('https://out.test/regen2.mp4'); } finally { vi.useRealTimers(); }
    expect(said.join()).toMatch(/第 3 镜:.*拒收这一镜的角色图\(判为含真人人脸/);
    // 角色图文件不在了:照样出片,但和整片生成一样告诉用户少了几张
    said.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => init?.method === 'POST' ? new Response(JSON.stringify({ id: 't3' }), { status: 200 }) : new Response(JSON.stringify({ status: 'succeeded', content: { video_url: 'https://out.test/regen3.mp4' } }), { status: 200 })));
    const chain3 = await withRegistryRegen(legacy, { ...ctx, subjects: [...ctx.subjects, { imageUrl: '/api/serve-file?key=0000000000000000000000000000000000000000000000000000000000000000', name: '陆沉' }], notice: (t) => said.push(t) });
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 });
    try { expect(await chain3[0].gen()).toBe('https://out.test/regen3.mp4'); } finally { vi.useRealTimers(); }
    expect(said.join()).toMatch(/第 3 镜:有 1 张角色图 \/ 参考图读不出来/);
    process.env.PLUGIN_CHAIN_MODE = 'off';
    expect((await withRegistryRegen(legacy, ctx)).map((a) => a.name), '用户显式关了').toEqual(['kling']);
    delete process.env.PLUGIN_CHAIN_MODE;
  }, 30_000);
  it('MOCK_ENGINES=1 仍全封闭(Seedance 也被换成本地假片);编排器真把它接进了重生链', async () => {
    const fs = await import('node:fs');
    const { withRegistryRegen } = await import('@/lib/regen-registry');
    const { hermeticRegenAttempts } = await import('@/lib/regen-hermetic');
    process.env.SEEDANCE_ARK_API_KEY = 'k';
    process.env.MOCK_ENGINES = '1';
    try {
      const a = hermeticRegenAttempts(await withRegistryRegen(legacy, ctx), { prompt: 'p', durationS: 5 });
      expect(a.map((x) => x.name)).toEqual(['mock-video']);
    } finally { delete process.env.MOCK_ENGINES; }
    const src = fs.readFileSync('services/hybrid-orchestrator.ts', 'utf8');
    expect(src).toMatch(/hermeticRegenAttempts\(await \(await import\('@\/lib\/regen-registry'\)\)\.withRegistryRegen\(regenOrder\.map\(.*subjects: subjectRefs.*tailFrame: !!options\?\.tailFrameUrl/);
  });
});

describe('记账单价', () => {
  it('seedance 按 ¥1.5/s 记(原来落到 ¥0.3/s 兜底);「未知引擎按最贵档」不因此跳到 ¥1.5', async () => {
    const { videoRateForProvider } = await import('@/lib/repos/cost-log-repo');
    const { videoRatePerSec } = await import('@/lib/budget-estimate');
    expect(videoRateForProvider('seedance-ark')).toBe(1.5);
    expect(videoRateForProvider('seedance'), '旧的即梦 seedance 不是这套价目,不跟着涨').toBe(0.3);
    expect(videoRatePerSec('seedance-ark')).toBe(1.5);
    expect(videoRatePerSec('some-unknown')).toBe(0.3);
    expect(videoRatePerSec(undefined)).toBe(0.3);
    process.env.SEEDANCE_ARK_API_KEY = 'k';
    expect(videoRatePerSec(undefined), '配了它、没点名引擎:整片会先走它,按它估').toBe(1.5);
  });
});

it('出片记账只使用该镜用量，不把无效数据或其他引擎按方舟计费', async () => {
  const { videoCharge } = await import('@/lib/ark-video-usage');
  const usage = { model: 'test', resolution: '720p', completionTokens: 108000, estCostCny: 7.56 };
  expect(videoCharge('seedance-ark', 5, usage).costCny).toBe(7.56);
  expect(videoCharge('seedance-ark', 5, { ...usage, estCostCny: NaN })).toMatchObject({costCny: 7.5, metadata: {pricingBasis: 'duration'}});
  expect(videoCharge('minimax', 5, usage)).toMatchObject({costCny: 0.5, metadata: {}});
});
