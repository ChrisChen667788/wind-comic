import { normalizeBaseURL } from '@/lib/base-url';

export const WANYOU_DEFAULT_BASE_URL = 'https://lxmone.xyz';
export const WANYOU_CATALOG_PATH = '/api/v1/docs/model-catalog';
export const DEFAULT_WANYOU_IMAGE_MODEL = 'gpt-image-2.6-flare';
export const DEFAULT_WANYOU_VIDEO_MODEL = 'seedance-2.5-flash';

export type WanYouVideoProtocol = 'async-video-videos' | 'async-video-generations';
export type WanYouDurationKey = 'duration' | 'seconds' | 'duration_seconds';

export interface WanYouVideoModelSpec {
  id: string;
  protocol: WanYouVideoProtocol;
  durationKey: WanYouDurationKey;
  minSeconds: number;
  maxSeconds: number;
  defaultSeconds: number;
  defaultResolution: string;
  maxRefImages: number;
  audioOutput: boolean;
}

export interface WanYouCatalogModel {
  name: string;
  description?: string;
  description_en?: string;
  family?: string;
  purpose?: 'video' | 'image' | 'language' | 'audio' | string;
  billing_mode?: string;
  available: boolean;
  protocol_id?: string;
  capabilities?: {
    resolutions?: string[];
    min_seconds?: number;
    max_seconds?: number;
    fixed_seconds?: number[];
    aspect_ratios?: string[];
    reference_images?: boolean;
    reference_videos?: boolean;
    reference_audios?: boolean;
    audio_output?: boolean;
    max_reference_images?: number;
  };
}

/** Verified live fallback video model specs from lxmone.xyz/api/v1/docs/model-catalog. */
export const WANYOU_VIDEO_MODEL_SPECS: Record<string, WanYouVideoModelSpec> = {
  'seedance-2.5-flash': {
    id: 'seedance-2.5-flash',
    protocol: 'async-video-videos',
    durationKey: 'duration',
    minSeconds: 4,
    maxSeconds: 30,
    defaultSeconds: 5,
    defaultResolution: '720p',
    maxRefImages: 10,
    audioOutput: false,
  },
  'seedance-2.0': {
    id: 'seedance-2.0',
    protocol: 'async-video-videos',
    durationKey: 'duration',
    minSeconds: 4,
    maxSeconds: 15,
    defaultSeconds: 5,
    defaultResolution: '720p',
    maxRefImages: 9,
    audioOutput: false,
  },
  'kling-4.0-flash': {
    id: 'kling-4.0-flash',
    protocol: 'async-video-videos',
    durationKey: 'duration',
    minSeconds: 4,
    maxSeconds: 10,
    defaultSeconds: 5,
    defaultResolution: '720p',
    maxRefImages: 10,
    audioOutput: false,
  },
  'wan3.0-video': {
    id: 'wan3.0-video',
    protocol: 'async-video-videos',
    durationKey: 'duration',
    minSeconds: 4,
    maxSeconds: 30,
    defaultSeconds: 5,
    defaultResolution: '720p',
    maxRefImages: 10,
    audioOutput: false,
  },
  'minimax-h3-8s': {
    id: 'minimax-h3-8s',
    protocol: 'async-video-videos',
    durationKey: 'seconds',
    minSeconds: 2,
    maxSeconds: 8,
    defaultSeconds: 8,
    defaultResolution: '720p',
    maxRefImages: 8,
    audioOutput: false,
  },
  'pixverse-v7': {
    id: 'pixverse-v7',
    protocol: 'async-video-videos',
    durationKey: 'duration',
    minSeconds: 4,
    maxSeconds: 60,
    defaultSeconds: 5,
    defaultResolution: '720p',
    maxRefImages: 10,
    audioOutput: true,
  },
  'grok-imagine-video-1.5': {
    id: 'grok-imagine-video-1.5',
    protocol: 'async-video-videos',
    durationKey: 'duration',
    minSeconds: 1,
    maxSeconds: 15,
    defaultSeconds: 6,
    defaultResolution: '720p',
    maxRefImages: 10,
    audioOutput: false,
  },
  'seedance-2-5-hc': {
    id: 'seedance-2-5-hc',
    protocol: 'async-video-generations',
    durationKey: 'duration_seconds',
    minSeconds: 1,
    maxSeconds: 30,
    defaultSeconds: 5,
    defaultResolution: '480p',
    maxRefImages: 10,
    audioOutput: true,
  },
  'minimax-h3-b': {
    id: 'minimax-h3-b',
    protocol: 'async-video-generations',
    durationKey: 'duration_seconds',
    minSeconds: 1,
    maxSeconds: 15,
    defaultSeconds: 5,
    defaultResolution: '720p',
    maxRefImages: 9,
    audioOutput: false,
  },
};

function isPlaceholderKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('your_') || lower === 'sk-xxx' || lower === 'changeme';
}

export function wanYouApiKey(env: NodeJS.ProcessEnv = process.env): string {
  const key = (env.WANYOU_API_KEY || '').trim();
  if (!key || isPlaceholderKey(key)) return '';
  return key;
}

export function hasWanYou(env: NodeJS.ProcessEnv = process.env): boolean {
  return wanYouApiKey(env).length > 0;
}

export function wanYouBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const normalized = normalizeBaseURL(env.WANYOU_BASE_URL || WANYOU_DEFAULT_BASE_URL, {
    stripApiVersion: true,
  });
  const url = normalized || WANYOU_DEFAULT_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid WANYOU_BASE_URL: ${url}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`WANYOU_BASE_URL must use http(s): ${url}`);
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function wanYouImageModel(env: NodeJS.ProcessEnv = process.env): string {
  return (env.WANYOU_IMAGE_MODEL || '').trim() || DEFAULT_WANYOU_IMAGE_MODEL;
}

export function wanYouVideoModel(env: NodeJS.ProcessEnv = process.env): string {
  return (env.WANYOU_VIDEO_MODEL || '').trim() || DEFAULT_WANYOU_VIDEO_MODEL;
}

export function wanYouVideoSpec(modelId: string): WanYouVideoModelSpec {
  const key = modelId.trim();
  const known = WANYOU_VIDEO_MODEL_SPECS[key];
  if (known) return known;
  // Protocol B heuristic for custom/unlisted -hc or minimax-h3-b/c IDs.
  const isProtocolB = key.endsWith('-hc') || /^minimax-h3-[a-e]$/i.test(key);
  return {
    id: key || DEFAULT_WANYOU_VIDEO_MODEL,
    protocol: isProtocolB ? 'async-video-generations' : 'async-video-videos',
    durationKey: isProtocolB ? 'duration_seconds' : 'duration',
    minSeconds: 4,
    maxSeconds: 15,
    defaultSeconds: 5,
    defaultResolution: '720p',
    maxRefImages: 8,
    audioOutput: false,
  };
}

export function redactWanYouSecret(message: string, apiKey: string): string {
  const sanitized = message.replace(/[\r\n\t]+/g, ' ').slice(0, 240);
  return apiKey ? sanitized.replaceAll(apiKey, '[redacted]') : sanitized;
}

/**
 * Fetches live available models from WanYou's public catalog endpoint
 * (`GET /api/v1/docs/model-catalog`).
 */
export async function fetchWanYouCatalog(opts: {
  env?: NodeJS.ProcessEnv;
  purpose?: 'video' | 'image' | 'language' | 'audio';
  timeoutMs?: number;
} = {}): Promise<WanYouCatalogModel[]> {
  const base = wanYouBaseUrl(opts.env);
  const res = await fetch(`${base}${WANYOU_CATALOG_PATH}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });
  if (!res.ok) {
    throw new Error(`WanYou catalog HTTP ${res.status}`);
  }
  const body = (await res.json()) as { data?: { models?: unknown[] }; models?: unknown[] };
  const raw = Array.isArray(body?.data?.models)
    ? body.data.models
    : Array.isArray(body?.models)
      ? body.models
      : null;
  if (!raw) {
    throw new Error('WanYou catalog response missing models array');
  }
  return raw.filter((item): item is WanYouCatalogModel => {
    if (!item || typeof item !== 'object') return false;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name !== 'string' || !rec.name.trim()) return false;
    if (rec.available !== true) return false;
    if (opts.purpose && rec.purpose !== opts.purpose) return false;
    return true;
  });
}
