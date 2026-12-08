/**
 * 已下线的视频型号从模型链里剔除 —— **真跑**一遍(模拟网络)。
 *
 * v12.452 起这里用假时钟跑「2026-09-24 前后」两种情况;v13.25 把只为 Sora 存在的那套请求形状删了,
 * 判断也从写死的日期改成查下线清单(lib/model-retirements.ts),所以这里改成验现在的行为:
 * 清单上的型号一次都不请求、链空了给出能照着改的错误、别的型号的语义不变。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/fetch-timeout', () => ({ fetchWithTimeout: vi.fn() }));
import { fetchWithTimeout } from '@/lib/fetch-timeout';
import { VeoService } from '@/services/veo.service';

const fetchMock = fetchWithTimeout as unknown as ReturnType<typeof vi.fn>;
const json = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300, status, statusText: String(status),
  json: async () => body, text: async () => JSON.stringify(body),
});

/** 按 URL 回:创建任务 → 查询即完成 */
function upstream() {
  fetchMock.mockImplementation(async (url: string, init: any) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (url.endsWith('/v1/video/create')) return json(200, { id: `veo-task-${body.model}` });
    if (url.includes('/v1/video/query')) return json(200, { status: 'completed', video_url: 'https://cdn/veo.mp4' });
    throw new Error('unexpected ' + url);
  });
}
const calls = () => fetchMock.mock.calls.map(([url, init]: any[]) => ({ url: String(url).replace('https://gw', ''), model: init?.body ? JSON.parse(init.body).model : undefined }));

function svc(model: string, fallback: string[]) {
  const s = new VeoService() as any;
  s.apiKey = 'k-test'; s.baseURL = 'https://gw'; s.model = model; s.fallbackModels = fallback;
  s.sleep = async () => {};
  return s as VeoService;
}

beforeEach(() => { fetchMock.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('已下线的视频型号:从模型链里剔除', () => {
  it('链里的 Sora 被剔除,一次都不请求,直接用后面的 veo', async () => {
    upstream();
    const url = await svc('sora-2', ['veo3.1']).generateVideo('https://img/1.png', 'p');
    expect(url).toBe('https://cdn/veo.mp4');
    expect(calls().map((c) => c.model).filter(Boolean)).toEqual(['veo3.1']);
    expect(calls()[0]).toEqual({ url: '/v1/video/create', model: 'veo3.1' });
  });

  it('清单上登记的别的已下线型号同样被剔除(不只认 Sora)', async () => {
    upstream();
    const url = await svc('veo-3.0-generate-001', ['veo3.1']).generateVideo('https://img/1.png', 'p');
    expect(url).toBe('https://cdn/veo.mp4');
    expect(calls().map((c) => c.model).filter(Boolean)).toEqual(['veo3.1']);
  });

  it('链里只剩已下线的型号:不发请求,直接抛出能照着改的错误', async () => {
    upstream();
    await expect(svc('sora-2', ['sora-2-pro']).generateVideo('https://img/1.png', 'p')).rejects.toThrow(/已下线的型号\(sora-2,sora-2-pro\).*VEO_MODEL \/ VEO_FALLBACK_MODELS/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('在役型号照常走:主模型先试,不会被误剔', async () => {
    upstream();
    const url = await svc('veo3.1-pro', ['veo3.1']).generateVideo('https://img/1.png', 'p');
    expect(url).toBe('https://cdn/veo.mp4');
    expect(calls()[0]).toEqual({ url: '/v1/video/create', model: 'veo3.1-pro' });
  });

  it('非 transient 错误语义不变:立即抛,不乱试下一个', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/v1/video/create')) return json(400, { error: 'prompt rejected' });
      throw new Error('unexpected ' + url);
    });
    await expect(svc('veo3.1', ['veo3.1-fast']).generateVideo('https://img/1.png', 'p')).rejects.toThrow(/400/);
    expect(calls().map((c) => c.model)).toEqual(['veo3.1']);
  });
});
