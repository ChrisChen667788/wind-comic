import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WANYOU_IMAGE_MODEL,
  DEFAULT_WANYOU_VIDEO_MODEL,
  fetchWanYouCatalog,
  hasWanYou,
  wanYouBaseUrl,
  wanYouVideoSpec,
} from '@/lib/wanyou-client';
import {
  extractWanYouImageUrl,
  wanYouImageSize,
} from '@/lib/image-providers/wanyou-image';
import {
  buildWanYouVideoRequest,
  generateWanYouVideo,
} from '@/lib/video-providers/wanyou-video';
import {
  listImageProviders,
  selectProviders as selectImageProviders,
} from '@/lib/image-providers/registry';
import {
  listVideoProviders,
  selectProviders as selectVideoProviders,
} from '@/lib/video-providers/registry';
import '@/lib/image-providers/builtins';
import '@/lib/video-providers/builtins';

const SAVED_ENV = { ...process.env };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  delete process.env.WANYOU_API_KEY;
  delete process.env.WANYOU_BASE_URL;
  delete process.env.WANYOU_IMAGE_MODEL;
  delete process.env.WANYOU_VIDEO_MODEL;
  vi.stubGlobal('fetch', fetchMock.mockReset());
});

afterEach(() => {
  process.env = { ...SAVED_ENV };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WanYou client config and live catalog helper', () => {
  it('gates availability strictly on a real WANYOU_API_KEY and keeps defaults untouched when unset', () => {
    expect(hasWanYou({})).toBe(false);
    expect(hasWanYou({ WANYOU_API_KEY: '   ' })).toBe(false);
    expect(hasWanYou({ WANYOU_API_KEY: 'your_wanyou_key' })).toBe(false);
    expect(hasWanYou({ WANYOU_API_KEY: 'sk-wy-live' })).toBe(true);

    expect(selectImageProviders({ refCount: 0 }).map((p) => p.id)).not.toContain('wanyou-image');
    expect(selectVideoProviders({ hasFirstFrame: false, hasLastFrame: false, hasSubjectReference: false }).map((p) => p.id)).not.toContain('wanyou-video');
  });

  it('normalizes WANYOU_BASE_URL whether /v1 is included or omitted', () => {
    expect(wanYouBaseUrl({})).toBe('https://lxmone.xyz');
    expect(wanYouBaseUrl({ WANYOU_BASE_URL: 'https://lxmone.xyz/v1/' })).toBe('https://lxmone.xyz');
    expect(() => wanYouBaseUrl({ WANYOU_BASE_URL: 'ftp://lxmone.xyz' })).toThrow(/http\(s\)/);
  });

  it('fetches live available models from /api/v1/docs/model-catalog', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        code: 0,
        data: {
          models: [
            { name: 'seedance-2.5-flash', purpose: 'video', available: true, protocol_id: 'async-video-videos' },
            { name: 'gpt-image-2.6-flare', purpose: 'image', available: true, protocol_id: 'openai-images' },
            { name: 'offline-video', purpose: 'video', available: false, protocol_id: 'async-video-videos' },
          ],
        },
      }),
    );

    const videoModels = await fetchWanYouCatalog({ purpose: 'video' });
    expect(videoModels.map((m) => m.name)).toEqual(['seedance-2.5-flash']);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://lxmone.xyz/api/v1/docs/model-catalog',
      expect.objectContaining({ method: 'GET' }),
    );
  });
});

describe('WanYou image provider plugin', () => {
  const imageProvider = listImageProviders().find((p) => p.id === 'wanyou-image')!;

  it('registers with accurate metadata and enables only when WANYOU_API_KEY is set', () => {
    expect(imageProvider).toBeDefined();
    expect(imageProvider.supportsRefs).toBe(true);
    expect(imageProvider.maxRefImages).toBe(8);
    expect(imageProvider.acceptsInlineRefs).toBe(true);
    expect(imageProvider.acceptsMjParams).toBeFalsy();
    expect(imageProvider.available()).toBe(false);

    process.env.WANYOU_API_KEY = 'sk-wy-test';
    expect(imageProvider.available()).toBe(true);
    expect(selectImageProviders({ refCount: 0 }).map((p) => p.id)).toContain('wanyou-image');
    expect(selectImageProviders({ refCount: 2, inlineRefs: true }).map((p) => p.id)).toContain('wanyou-image');
  });

  it('maps aspect ratios and extracts url or b64_json responses safely', () => {
    expect(wanYouImageSize('9:16')).toBe('720x1280');
    expect(wanYouImageSize('1:1')).toBe('1024x1024');
    expect(wanYouImageSize('16:9')).toBe('1280x720');
    expect(extractWanYouImageUrl({ data: [{ url: 'https://cdn.example/a.png' }] })).toBe('https://cdn.example/a.png');
    expect(extractWanYouImageUrl({ data: [{ b64_json: 'QUJD' }] })).toBe('data:image/png;base64,QUJD');
    expect(extractWanYouImageUrl({ data: [{ url: 'file:///etc/passwd' }] })).toBe('');
  });

  it('calls POST /v1/images/generations for text-to-image and redacts API keys on error', async () => {
    process.env.WANYOU_API_KEY = 'sk-super-secret';
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: [{ url: 'https://cdn.example/frame.png' }], request_id: 'img-req-1' }),
    );

    const res = await imageProvider.generate({ prompt: 'Rainy neon alley', aspectRatio: '16:9' });
    expect(res).toEqual({
      imageUrl: 'https://cdn.example/frame.png',
      provider: 'wanyou-image',
      upstreamId: 'img-req-1',
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://lxmone.xyz/v1/images/generations');
    expect(JSON.parse(String(init?.body))).toEqual({
      model: DEFAULT_WANYOU_IMAGE_MODEL,
      prompt: 'Rainy neon alley',
      size: '1280x720',
      n: 1,
      response_format: 'url',
    });

    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { message: 'bad key sk-super-secret' } }, { status: 401 }),
    );
    await expect(imageProvider.generate({ prompt: 'Test' })).rejects.toThrow('bad key [redacted]');
  });

  it('calls multipart POST /v1/images/edits when reference images are present', async () => {
    process.env.WANYOU_API_KEY = 'sk-wy-test';
    process.env.WANYOU_IMAGE_MODEL = 'seedream-5.5';
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: [{ url: 'https://cdn.example/edited.png' }] }),
    );

    const res = await imageProvider.generate({
      prompt: 'Consistent heroine in dusk light',
      aspectRatio: '9:16',
      referenceImages: ['data:image/png;base64,iVBORw0KGgo='],
    });
    expect(res.imageUrl).toBe('https://cdn.example/edited.png');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://lxmone.xyz/v1/images/edits');
    expect(init?.body).toBeInstanceOf(FormData);
    const form = init?.body as FormData;
    expect(form.get('model')).toBe('seedream-5.5');
    expect(form.get('size')).toBe('720x1280');
    expect(form.getAll('image')).toHaveLength(1);
  });
});

describe('WanYou video provider plugin', () => {
  const videoProvider = listVideoProviders().find((p) => p.id === 'wanyou-video')!;

  it('exposes accurate dynamic maxDurationSec and supportsNativeAudio by configured model', () => {
    expect(videoProvider).toBeDefined();
    expect(videoProvider.available()).toBe(false);
    expect(videoProvider.maxDurationSec).toBe(30); // seedance-2.5-flash default
    expect(videoProvider.supportsNativeAudio).toBe(false);

    process.env.WANYOU_VIDEO_MODEL = 'kling-4.0-flash';
    expect(videoProvider.maxDurationSec).toBe(10);

    process.env.WANYOU_VIDEO_MODEL = 'pixverse-v7';
    expect(videoProvider.maxDurationSec).toBe(60);
    expect(videoProvider.supportsNativeAudio).toBe(true);

    expect(wanYouVideoSpec('seedance-2-5-hc').protocol).toBe('async-video-generations');
  });

  it('builds Protocol A and Protocol B payloads with model-appropriate duration keys', () => {
    const protoA = buildWanYouVideoRequest(
      { prompt: 'Wind over rooftops', durationSec: 8, aspectRatio: '16:9', firstFrameUrl: 'https://cdn.example/f.png' },
      {},
    );
    expect(protoA.endpoint).toBe('/v1/videos');
    expect(protoA.payload).toEqual({
      model: DEFAULT_WANYOU_VIDEO_MODEL,
      prompt: 'Wind over rooftops',
      duration: 8,
      resolution: '720p',
      aspect_ratio: '16:9',
      reference_images: ['https://cdn.example/f.png'],
    });

    const h3 = buildWanYouVideoRequest(
      { prompt: 'Lantern glow', durationSec: 6 },
      { WANYOU_VIDEO_MODEL: 'minimax-h3-8s' },
    );
    expect(h3.endpoint).toBe('/v1/videos');
    expect(h3.payload).toMatchObject({ model: 'minimax-h3-8s', seconds: 6 });

    const protoB = buildWanYouVideoRequest(
      { prompt: 'Mountain river', durationSec: 10, nativeAudio: true },
      { WANYOU_VIDEO_MODEL: 'seedance-2-5-hc' },
    );
    expect(protoB.endpoint).toBe('/v1/videos/generations');
    expect(protoB.payload).toMatchObject({
      model: 'seedance-2-5-hc',
      duration_seconds: 10,
      generate_audio: true,
    });
  });

  it('polls GET /v1/videos/{id} until completed and downloads via /content redirect when no direct URL is present', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ id: 'vid-101', status: 'queued' }))
      .mockResolvedValueOnce(Response.json({ id: 'vid-101', status: 'processing', progress: 50 }))
      .mockResolvedValueOnce(Response.json({ id: 'vid-101', status: 'completed' }))
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'https://cdn.example/final.mp4' } }),
      );

    let clock = 0;
    const progressEvents: number[] = [];
    const res = await generateWanYouVideo(
      {
        prompt: 'Paper boat on rain puddle',
        durationSec: 5,
        onProgress: (pct) => progressEvents.push(pct),
      },
      {
        env: { WANYOU_API_KEY: 'sk-wy-test' },
        pollIntervalMs: 1,
        maxWaitMs: 10,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );

    expect(res).toEqual({
      videoUrl: 'https://cdn.example/final.mp4',
      provider: 'wanyou-video',
      durationSec: 5,
      upstreamId: 'vid-101',
    });
    expect(progressEvents).toEqual([0.5, 1]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://lxmone.xyz/v1/videos');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://lxmone.xyz/v1/videos/vid-101');
    expect(fetchMock.mock.calls[3]?.[0]).toBe('https://lxmone.xyz/v1/videos/vid-101/content');
  });

  it('never retries POST submission on network error and halts immediately on unverified status', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network reset'));
    await expect(
      generateWanYouVideo(
        { prompt: 'Single submit only' },
        { env: { WANYOU_API_KEY: 'sk-wy-test' } },
      ),
    ).rejects.toThrow('network reset');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(Response.json({ task_id: 'vid-unv' }))
      .mockResolvedValueOnce(Response.json({ id: 'vid-unv', status: 'unverified' }));

    await expect(
      generateWanYouVideo(
        { prompt: 'Check unverified' },
        { env: { WANYOU_API_KEY: 'sk-wy-test' } },
      ),
    ).rejects.toThrow(/unverified/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
