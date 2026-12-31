/**
 * Opt-in WanYou (lxmone.xyz) image generation provider plugin.
 *
 * Strictly gated by `WANYOU_API_KEY`: when unset, `available()` returns `false`
 * and the built-in image provider chain behaves identically to before.
 *
 * - Text-to-image: `POST {WANYOU_BASE_URL}/v1/images/generations`
 * - Reference editing (up to 8 refs, http(s) or inline data URI):
 *   `POST {WANYOU_BASE_URL}/v1/images/edits` (multipart/form-data)
 */
import {
  hasWanYou,
  redactWanYouSecret,
  wanYouApiKey,
  wanYouBaseUrl,
  wanYouImageModel,
} from '@/lib/wanyou-client';
import { registerImageProvider } from './registry';
import { capRefsFor, usableRefs } from './refs';
import type { AspectRatio, ImageGenerateInput } from './types';

const WANYOU_IMAGE_MAX_REFS = 8;
const WANYOU_IMAGE_TIMEOUT_MS = 120_000;

export function wanYouImageSize(aspect?: AspectRatio): string {
  switch (aspect) {
    case '9:16':
      return '720x1280';
    case '3:4':
      return '864x1152';
    case '1:1':
      return '1024x1024';
    case '4:3':
      return '1152x864';
    case '2.35:1':
      return '1680x720';
    default:
      return '1280x720';
  }
}

export function extractWanYouImageUrl(data: unknown): string {
  const payload = data as { data?: Array<{ url?: string; b64_json?: string }> };
  const first = payload?.data?.[0];
  if (!first) return '';
  if (typeof first.url === 'string' && /^https?:\/\//.test(first.url)) {
    return first.url;
  }
  if (typeof first.b64_json === 'string' && first.b64_json.trim()) {
    return `data:image/png;base64,${first.b64_json.trim()}`;
  }
  return '';
}

async function loadRefBlob(refUrl: string): Promise<{ blob: Blob; ext: string }> {
  const dataMatch = refUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (dataMatch) {
    const mime = dataMatch[1].toLowerCase();
    const bytes = Buffer.from(dataMatch[2], 'base64');
    const ext = mime.includes('webp') ? 'webp' : mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : 'png';
    return { blob: new Blob([bytes], { type: mime }), ext };
  }

  const res = await fetch(refUrl, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch reference image (HTTP ${res.status})`);
  }
  const contentType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
  const bytes = Buffer.from(await res.arrayBuffer());
  const ext = contentType.includes('webp') ? 'webp' : contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 'png';
  return { blob: new Blob([bytes], { type: contentType }), ext };
}

registerImageProvider({
  id: 'wanyou-image',
  name: 'WanYou Image (lxmone.xyz)',
  supportsRefs: true,
  maxRefImages: WANYOU_IMAGE_MAX_REFS,
  acceptsInlineRefs: true,
  priority: 62, // Opt-in plugin tier: after openai-gpt-image (60) & minimax-h3 (61), ahead of built-ins
  available: () => hasWanYou(),
  async generate(input: ImageGenerateInput) {
    const apiKey = wanYouApiKey();
    if (!apiKey) throw new Error('WanYou API key is not configured');

    const base = wanYouBaseUrl();
    const model = wanYouImageModel();
    const size = wanYouImageSize(input.aspectRatio);
    const refs = capRefsFor(usableRefs(input, { inline: true }), WANYOU_IMAGE_MAX_REFS);

    let res: Response;
    if (refs.length > 0) {
      const form = new FormData();
      form.set('model', model);
      form.set('prompt', input.prompt);
      form.set('size', size);
      form.set('n', '1');
      form.set('response_format', 'url');
      const blobs = await Promise.all(refs.map((url) => loadRefBlob(url)));
      blobs.forEach(({ blob, ext }, index) => {
        form.append('image', blob, `reference-${index}.${ext}`);
      });
      res = await fetch(`${base}/v1/images/edits`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(WANYOU_IMAGE_TIMEOUT_MS),
      });
    } else {
      res = await fetch(`${base}/v1/images/generations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          prompt: input.prompt,
          size,
          n: 1,
          response_format: 'url',
        }),
        signal: AbortSignal.timeout(WANYOU_IMAGE_TIMEOUT_MS),
      });
    }

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const rawMsg =
        (body as { error?: { message?: string }; message?: string } | null)?.error?.message ||
        (body as { message?: string } | null)?.message ||
        res.statusText ||
        'request failed';
      throw new Error(`WanYou image HTTP ${res.status}: ${redactWanYouSecret(rawMsg, apiKey)}`);
    }

    const imageUrl = extractWanYouImageUrl(body);
    if (!imageUrl) {
      throw new Error('WanYou image returned no image URL or base64 payload');
    }
    const upstreamId = typeof (body as { id?: unknown; request_id?: unknown } | null)?.request_id === 'string'
      ? (body as { request_id: string }).request_id
      : undefined;
    return {
      imageUrl,
      provider: 'wanyou-image',
      ...(upstreamId ? { upstreamId } : {}),
    };
  },
});
