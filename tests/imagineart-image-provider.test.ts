/**
 * ImagineArt image provider: pure request/response helpers, the async
 * submit-and-poll loop against a mocked fetch, and registry gating.
 * No network, no real key.
 */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import {
  imagineArtAspectRatio,
  hasImagineArt,
  buildImagineArtRequest,
  extractImagineArtImageUrl,
  generateImagineArt,
} from '@/lib/image-providers/imagineart';
import { selectProviders, listImageProviders } from '@/lib/image-providers/registry';
import '@/lib/image-providers/builtins';

const ENV = { IMAGINE_API_KEY: 'test-key' } as NodeJS.ProcessEnv;
const noSleep = async () => {};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('imagineart request building', () => {
  it('maps 2.35:1 to the nearest ratio ImagineArt declares, passes the rest through', () => {
    expect(imagineArtAspectRatio('2.35:1')).toBe('21:9');
    expect(imagineArtAspectRatio('9:16')).toBe('9:16');
    expect(imagineArtAspectRatio(undefined)).toBe('16:9');
  });

  it('text-to-image uses the plain model and sends no image_urls', () => {
    const r = buildImagineArtRequest({ prompt: 'a detective in the rain', aspectRatio: '9:16' }, ENV);
    expect(r.model).toBe('imagineart-2.0');
    expect(r.input).toEqual({ prompt: 'a detective in the rain', aspect_ratio: '9:16' });
  });

  it('one public reference switches to the -edit model; duplicates collapse to one', () => {
    const r = buildImagineArtRequest(
      { prompt: 'same hero, new scene', cref: 'https://cdn.x/hero.png', referenceImages: ['https://cdn.x/hero.png'] },
      ENV,
    );
    expect(r.model).toBe('imagineart-2.0-edit');
    expect(r.input.image_urls).toEqual(['https://cdn.x/hero.png']);
  });

  it('inline data: refs are not sent (provider does not declare acceptsInlineRefs)', () => {
    const r = buildImagineArtRequest({ prompt: 'x', referenceImages: ['data:image/png;base64,AAA'] }, ENV);
    expect(r.model).toBe('imagineart-2.0');
    expect(r.input.image_urls).toBeUndefined();
  });

  it('a custom non-edit model with a reference throws instead of dropping the ref', () => {
    expect(() =>
      buildImagineArtRequest(
        { prompt: 'x', cref: 'https://cdn.x/hero.png' },
        { ...ENV, IMAGINE_IMAGE_MODEL: 'z-image-turbo' } as NodeJS.ProcessEnv,
      ),
    ).toThrow(/takes no reference image/);
  });

  it('an over-long prompt throws instead of being truncated', () => {
    expect(() => buildImagineArtRequest({ prompt: 'x'.repeat(2001) }, ENV)).toThrow(/at most 2000/);
  });

  it('gating: key opts in, IMAGINE_IMAGE_ENABLED=0 opts back out', () => {
    expect(hasImagineArt({} as NodeJS.ProcessEnv)).toBe(false);
    expect(hasImagineArt(ENV)).toBe(true);
    expect(hasImagineArt({ ...ENV, IMAGINE_IMAGE_ENABLED: '0' } as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe('imagineart response parsing', () => {
  it('takes the first http(s) image URL, ignores anything else', () => {
    expect(extractImagineArtImageUrl({ images: [{ url: 'https://cdn.x/a.png' }] })).toBe('https://cdn.x/a.png');
    expect(extractImagineArtImageUrl({ images: ['https://cdn.x/b.png'] })).toBe('https://cdn.x/b.png');
    expect(extractImagineArtImageUrl({ images: [{ url: 'file:///etc/passwd' }] })).toBe('');
    expect(extractImagineArtImageUrl({ images: [] })).toBe('');
    expect(extractImagineArtImageUrl({})).toBe('');
  });
});

describe('imagineart submit-and-poll (mocked fetch)', () => {
  it('submits, polls through pending, returns the completed image', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/image/generate')) return jsonResponse({ data: { id: 'gen-1' } });
      if (calls.length === 2) return jsonResponse({ data: { status: 'processing' } });
      return jsonResponse({ data: { status: 'completed', images: [{ url: 'https://cdn.x/out.png' }] } });
    });
    const result = await generateImagineArt({ prompt: 'a cat', aspectRatio: '1:1' }, ENV, fetchFn as any, noSleep);
    expect(result).toEqual({ imageUrl: 'https://cdn.x/out.png', provider: 'imagineart', upstreamId: 'gen-1' });
    expect(calls[0].url).toBe('https://api.imagine.art/v1/image/generate');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      model: 'imagineart-2.0',
      input: { prompt: 'a cat', aspect_ratio: '1:1' },
    });
    expect(calls[1].url).toBe('https://api.imagine.art/v1/generations/gen-1/status');
  });

  it('honours Retry-After on a 429 status poll', async () => {
    let polls = 0;
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/image/generate')) return jsonResponse({ data: { id: 'gen-2' } });
      polls += 1;
      if (polls === 1) return jsonResponse({ message: 'slow down' }, 429, { 'retry-after': '7' });
      return jsonResponse({ data: { status: 'completed', images: [{ url: 'https://cdn.x/out.png' }] } });
    });
    const waits: number[] = [];
    const result = await generateImagineArt({ prompt: 'a cat' }, ENV, fetchFn as any, async (ms: number) => { waits.push(ms); });
    expect(result.imageUrl).toBe('https://cdn.x/out.png');
    expect(waits).toEqual([7000]);
  });

  it('a failed generation surfaces the upstream error', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith('/image/generate')
        ? jsonResponse({ data: { id: 'gen-3' } })
        : jsonResponse({ data: { status: 'failed', error: { message: 'content rejected' } } }),
    );
    await expect(generateImagineArt({ prompt: 'x' }, ENV, fetchFn as any, noSleep)).rejects.toThrow(/content rejected/);
  });

  it('an unknown status fails at once instead of polling to the timeout', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith('/image/generate')
        ? jsonResponse({ data: { id: 'gen-4' } })
        : jsonResponse({ data: { status: 'mystery' } }),
    );
    await expect(generateImagineArt({ prompt: 'x' }, ENV, fetchFn as any, noSleep))
      .rejects.toThrow(/unknown generation status: mystery/);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('a submit error surfaces status and detail, and nothing is polled', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ message: 'invalid api key' }, 401));
    await expect(generateImagineArt({ prompt: 'x' }, ENV, fetchFn as any, noSleep)).rejects.toThrow(/HTTP 401.*invalid api key/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('imagineart registry wiring', () => {
  const SAVED = { ...process.env };
  beforeEach(() => {
    delete process.env.IMAGINE_API_KEY;
    delete process.env.IMAGINE_IMAGE_ENABLED;
  });
  afterEach(() => { process.env = { ...SAVED }; });

  it('is registered, but stays out of the chain without a key', () => {
    expect(listImageProviders().map((p) => p.id)).toContain('imagineart');
    expect(selectProviders({ refCount: 0 }).map((p) => p.id)).not.toContain('imagineart');
  });

  it('joins the chain with a key, and is skipped when refs exceed its declared cap', () => {
    process.env.IMAGINE_API_KEY = 'test-key';
    expect(selectProviders({ refCount: 1 }).map((p) => p.id)).toContain('imagineart');
    expect(selectProviders({ refCount: 2 }).map((p) => p.id)).not.toContain('imagineart');
  });
});
