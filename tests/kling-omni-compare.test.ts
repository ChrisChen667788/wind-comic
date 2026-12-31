import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/tools/video-compare/route';
import { compareOmni, omniId } from '@/services/kling-omni.service';

const access = vi.hoisted(() => vi.fn());
const preview = vi.hoisted(() => vi.fn());
const store = vi.hoisted(() => vi.fn());
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'fixture' }) }));
vi.mock('@/lib/operator-access', () => ({ operatorAccess: access }));
vi.mock('@/lib/preview-frame', () => ({ generatePreviewFrame: preview }));
vi.mock('@/lib/asset-storage', async original => ({
  ...await original<typeof import('@/lib/asset-storage')>(), persistAsset: store,
}));

const http = vi.fn<typeof fetch>();
const idea = '一列空车驶过笼罩在晨雾中的山谷。';
const output = 'https://media.example.invalid/clip.mp4';
let frame: string;
beforeAll(async () => {
  const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#556677' } })
    .png().withMetadata().toBuffer();
  frame = 'data:image/png;base64,' + png.toString('base64');
});
beforeEach(() => {
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('KLING_OMNI_API_KEY', 'fixture-only');
  vi.stubEnv('KELING_API_KEY', 'legacy-only');
  vi.stubEnv('KELING_BASE_URL', 'https://legacy.example.invalid');
  vi.stubGlobal('fetch', http);
  http.mockReset().mockRejectedValue(new Error('private-response-text'));
  access.mockResolvedValue(200);
  preview.mockResolvedValue({ imageUrl: frame });
  store.mockResolvedValue({ url: '/local/result' });
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function submit(extra = {}, confirmed = true, crossSite = false) {
  return POST(new NextRequest('http://localhost/api/tools/video-compare', {
    method: 'POST',
    headers: { 'sec-fetch-site': crossSite ? 'cross-site' : 'same-origin', ...(confirmed ? { 'X-Confirm-Paid-Probes': 'yes' } : {}) },
    body: JSON.stringify({ idea, providers: [omniId], aspect: '9:16', ...extra }),
  }));
}
const create = () => Response.json({ code: 0, data: { id: 'job_12', status: 'submitted' } });
const video = { id: 'job_12', status: 'succeeded', outputs: [{ type: 'image', url: 'wrong' }, { type: 'video', url: output }] };

it('uses the dedicated Omni API once, strips metadata and reads the matching video only', async () => {
  http.mockResolvedValueOnce(create()).mockResolvedValueOnce(Response.json({
    code: 0, data: [{ ...video, id: 'other', outputs: [] }, video],
  }));
  const response = await submit({ providers: [omniId, omniId], idea: idea + ' --ar 16:9' });
  expect(response.status).toBe(200);
  expect((await response.json()).results).toMatchObject([{ provider: omniId, ok: true, videoUrl: '/local/result' }]);
  expect(preview).toHaveBeenCalledTimes(1);
  expect(http).toHaveBeenCalledTimes(2);
  const [[endpoint, options], [query, poll]] = http.mock.calls;
  expect(endpoint).toBe('https://api-singapore.klingai.com/omni-video/kling-4.0');
  expect(query).toBe('https://api-singapore.klingai.com/tasks?task_ids=job_12');
  expect(poll).toMatchObject({ method: 'GET', redirect: 'error' });
  expect(options).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer fixture-only' } });
  const body = JSON.parse(String(options?.body));
  expect(body.settings).toEqual({ duration: 5, resolution: '720p', aspect_ratio: '9:16' });
  expect(body.contents.map((item: {type: string}) => item.type)).toEqual(['prompt', 'first_frame']);
  expect(body.contents[0].text).toContain(idea);
  expect(body.contents[0].text).not.toContain('--ar');
  const metadata = await sharp(Buffer.from(body.contents[1].url, 'base64')).metadata();
  expect(metadata.format).toBe('png');
  expect(metadata.exif).toBeUndefined();
  expect(store.mock.calls[0][0]).toBe(output);
});

it('refuses missing consent, cross-site requests, unavailable config and insufficient access before generating the image', async () => {
  expect((await submit({}, false)).status).toBe(409);
  expect((await submit({}, true, true)).status).toBe(409);
  expect((await submit({ providers: ['absent'] })).status).toBe(400);
  expect((await submit({ aspect: '2:1' })).status).toBe(400);
  expect((await submit({ idea: 'a'.repeat(11000) })).status).toBe(400);
  access.mockResolvedValueOnce(403);
  expect((await submit()).status).toBe(403);
  vi.stubEnv('KLING_OMNI_API_KEY', '');
  expect((await submit()).status).toBe(409);
  expect(preview).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it('blocks direct and routed calls in demo mode even if a key is configured', async () => {
  vi.stubEnv('MOCK_ENGINES', '1');
  expect((await submit()).status).toBe(409);
  await expect(compareOmni(frame, idea, '9:16')).rejects.toThrow('演示模式');
  expect(preview).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it('does not turn invalid or missing first frames into text-only jobs', async () => {
  for (const value of ['', '/local/missing.png', 'data:image/png;base64,AAAA']) {
    await expect(compareOmni(value, idea, '9:16')).rejects.toThrow('首帧');
  }
  const small = await sharp({ create: { width: 299, height: 400, channels: 3, background: '#fff' } }).png().toBuffer();
  await expect(compareOmni('data:image/png;base64,' + small.toString('base64'), idea, '9:16')).rejects.toThrow('300');
  expect(http).not.toHaveBeenCalled();
});

it.each([
  [], [video, video], [{ ...video, id: 'wrong' }], [{ ...video, outputs: [] }],
  [{ ...video, status: 'failed', message: 'private-response-text' }],
  [{ ...video, outputs: [{ type: 'video', url: 'file:///private' }] }],
].map(data => ({ data })))('does not return an unrelated, unsafe or failed output, case %#', async ({ data }) => {
  http.mockResolvedValueOnce(create()).mockResolvedValueOnce(Response.json({ code: 0, data }));
  const result = (await (await submit()).json()).results[0];
  expect(result.ok).toBe(false);
  expect(result.error).not.toMatch(/private-response-text|fixture-only|legacy-only/);
  expect(http).toHaveBeenCalledTimes(2);
  expect(store).not.toHaveBeenCalled();
});

it('never retries an uncertain submission or exposes the upstream response', async () => {
  const result = (await (await submit()).json()).results[0];
  expect(result.error).toContain('避免重复扣费');
  expect(result.error).not.toContain('private-response-text');
  expect(http).toHaveBeenCalledTimes(1);
});

it('polls an accepted task without creating another', async () => {
  http.mockResolvedValueOnce(create())
    .mockResolvedValueOnce(Response.json({ code: 0, data: [{ id: 'job_12', status: 'processing' }] }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: [video] }));
  const pending = compareOmni(frame, idea, '1:1');
  expect(await pending).toBe(output);
  expect(http.mock.calls.map(([, opts]) => opts?.method)).toEqual(['POST', 'GET', 'GET']);
});
it('reports local availability only to an operator without exposing settings or contacting any engine', async () => {
  const request = new NextRequest('http://localhost/api/tools/video-compare');
  access.mockResolvedValueOnce(403);
  expect((await GET(request)).status).toBe(403);
  const response = await GET(request);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ model: omniId, configured: true, demo: false });
  expect(preview).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it('retries a transient status read for the original job, never a paid create', async () => {
  http.mockResolvedValueOnce(create())
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: [video] }));
  expect(await compareOmni(frame, idea, '9:16')).toBe(output);
  const [createCall, first, retry] = http.mock.calls;
  expect(createCall[1]?.method).toBe('POST');
  expect(first[0]).toBe(retry[0]);
  expect(http.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'GET', 'GET']);
});

it('stops polling when the provider rejects the credential', async () => {
  http.mockResolvedValueOnce(create()).mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(compareOmni(frame, idea, '16:9')).rejects.toThrow('核对');
  expect(http).toHaveBeenCalledTimes(2);
});

it('blocks unsupported element requests on the shared-frame endpoint before any paid generation', async () => {
  for (const field of ['roles', 'elements', 'contents', 'element_list', 'plan', 'element_id']) {
    expect((await submit({ [field]: ['fixture'] })).status).toBe(400);
  }
  expect(preview).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});
