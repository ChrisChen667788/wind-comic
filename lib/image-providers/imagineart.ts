/**
 * ImagineArt image provider (opt-in, same shape as gemini-image / minimax-h3).
 *
 * ImagineArt's API is async submit-and-poll, unlike the single-shot providers
 * already here: POST /image/generate returns a generation id, then
 * GET /generations/{id}/status is polled until it completes or fails
 * (https://platform.imagine.art/docs).
 *
 * Reference images: the plain model is text-to-image only; a character
 * reference goes through the `-edit` model, which takes public http(s)
 * image URLs. Inline `data:` refs are not accepted, so this provider does
 * not declare `acceptsInlineRefs` and routing will skip it for locally
 * stored character images instead of silently dropping them. Only one
 * reference is sent, so `maxRefImages` says 1 — declaring more than we
 * actually send would let routing hand us refs we then throw away.
 */
import { registerImageProvider } from './registry';
import { usableRefs, capRefsFor } from './refs';
import type { ImageGenerateInput, ImageGenerateResult, AspectRatio } from './types';

const DEFAULT_BASE = 'https://api.imagine.art/v1';
export const DEFAULT_IMAGINEART_MODEL = 'imagineart-2.0';
const EDIT_MODEL = 'imagineart-2.0-edit';
const MAX_REFS = 1;
const MAX_PROMPT_CHARS = 2000;
const POLL_INTERVAL_MS = 3000;
const POLL_TIMEOUT_MS = 180_000;

/** ImagineArt has no 2.35:1; 21:9 is its nearest declared ratio. */
export function imagineArtAspectRatio(aspect?: AspectRatio): string {
  return aspect === '2.35:1' ? '21:9' : aspect || '16:9';
}

export function hasImagineArt(env: NodeJS.ProcessEnv = process.env): boolean {
  // Same kill switch as gemini-image: a key alone opts in, =0 opts back out.
  if (env.IMAGINE_IMAGE_ENABLED === '0') return false;
  return !!env.IMAGINE_API_KEY;
}

/** Pure request builder so the model switch and ref handling are unit-testable. */
export function buildImagineArtRequest(
  input: ImageGenerateInput,
  env: NodeJS.ProcessEnv = process.env,
): { model: string; input: { prompt: string; aspect_ratio: string; image_urls?: string[] } } {
  if (input.prompt.length > MAX_PROMPT_CHARS) {
    // Throwing lets the chain fall back; truncating would silently change the shot.
    throw new Error(`imagineart prompt is ${input.prompt.length} chars, the API accepts at most ${MAX_PROMPT_CHARS}`);
  }
  const refs = capRefsFor(usableRefs(input), MAX_REFS);
  let model = env.IMAGINE_IMAGE_MODEL || DEFAULT_IMAGINEART_MODEL;
  if (refs.length > 0) {
    if (model === DEFAULT_IMAGINEART_MODEL) {
      model = EDIT_MODEL;
    } else if (!model.endsWith('-edit')) {
      throw new Error(`imagineart model ${model} takes no reference image; unset IMAGINE_IMAGE_MODEL or pick an -edit model`);
    }
  }
  return {
    model,
    input: {
      prompt: input.prompt,
      aspect_ratio: imagineArtAspectRatio(input.aspectRatio),
      ...(refs.length > 0 ? { image_urls: refs } : {}),
    },
  };
}

/** Completed status payload -> first image URL, or '' when there is none. */
export function extractImagineArtImageUrl(data: unknown): string {
  const d = data as { images?: Array<{ url?: string } | string> };
  for (const item of d?.images || []) {
    const url = typeof item === 'string' ? item : item?.url;
    if (typeof url === 'string' && /^https?:\/\//.test(url)) return url;
  }
  return '';
}

type FetchFn = typeof fetch;

async function readEnvelope(res: Response, what: string): Promise<any> {
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || !('data' in body)) {
    const detail = body?.message || body?.error?.message || body?.error || res.statusText;
    throw new Error(`imagineart ${what} failed (HTTP ${res.status}): ${String(detail).slice(0, 160)}`);
  }
  return body.data;
}

export async function generateImagineArt(
  input: ImageGenerateInput,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchFn = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<ImageGenerateResult> {
  const base = (env.IMAGINE_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${env.IMAGINE_API_KEY || ''}`, 'Content-Type': 'application/json' };

  const submit = await fetchFn(`${base}/image/generate`, {
    method: 'POST',
    headers,
    body: JSON.stringify(buildImagineArtRequest(input, env)),
    signal: AbortSignal.timeout(60_000),
  });
  const submitted = await readEnvelope(submit, 'submit');
  const id = submitted?.id;
  if (typeof id !== 'string' || !id) throw new Error('imagineart submit returned no generation id');

  const deadline = Date.now() + POLL_TIMEOUT_MS;
  for (;;) {
    const res = await fetchFn(`${base}/generations/${encodeURIComponent(id)}/status`, {
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : POLL_INTERVAL_MS;
      if (Date.now() + wait > deadline) throw new Error(`imagineart generation ${id} timed out`);
      await sleep(Math.min(wait, 60_000));
      continue;
    }
    const data = await readEnvelope(res, 'status');
    const status = String(data?.status || '').toLowerCase();
    if (status === 'completed') {
      const imageUrl = extractImagineArtImageUrl(data);
      if (!imageUrl) throw new Error('imagineart generation completed without an image URL');
      return { imageUrl, provider: 'imagineart', upstreamId: id };
    }
    if (status === 'failed') {
      const detail = data?.error?.message || data?.error || data?.message || 'no detail given';
      throw new Error(`imagineart generation failed: ${String(detail).slice(0, 160)}`);
    }
    if (status !== 'pending' && status !== 'processing') {
      throw new Error(`imagineart returned an unknown generation status: ${status || '(empty)'}`);
    }
    if (Date.now() >= deadline) throw new Error(`imagineart generation ${id} timed out`);
    await sleep(POLL_INTERVAL_MS);
  }
}

registerImageProvider({
  id: 'imagineart',
  name: 'ImagineArt',
  supportsRefs: true, // one public-URL reference, via the -edit model
  maxRefImages: MAX_REFS,
  priority: 62, // after the existing opt-ins (gemini 55 / gpt-image 60 / minimax-h3 61)
  available: () => hasImagineArt(),
  generate: (input: ImageGenerateInput) => generateImagineArt(input),
});
