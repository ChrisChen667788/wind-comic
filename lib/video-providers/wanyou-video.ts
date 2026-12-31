/**
 * Opt-in WanYou (lxmone.xyz) async video generation provider plugin.
 *
 * Strictly gated by `WANYOU_API_KEY`: when unset, `available()` returns `false`
 * and the built-in video provider chain behaves identically to before.
 *
 * Supports both live WanYou async video protocols:
 * - Protocol A (`async-video-videos`): `POST /v1/videos`
 * - Protocol B (`async-video-generations`): `POST /v1/videos/generations`
 * Both protocols poll `GET /v1/videos/{id}` and download via direct URL or
 * `GET /v1/videos/{id}/content`. Failed `POST` submissions are never retried
 * automatically to prevent double-billing.
 */
import {
  hasWanYou,
  redactWanYouSecret,
  wanYouApiKey,
  wanYouBaseUrl,
  wanYouVideoModel,
  wanYouVideoSpec,
} from '@/lib/wanyou-client';
import { registerVideoProvider } from './registry';
import type { VideoGenerateInput } from './types';

const DEFAULT_POLL_INTERVAL_MS = 10_000;
const DEFAULT_MAX_WAIT_MS = 300_000;
const REQUEST_TIMEOUT_MS = 60_000;

const PENDING_STATUSES = new Set(['queued', 'pending', 'processing', 'in_progress', 'running']);
const COMPLETED_STATUSES = new Set(['completed', 'succeeded']);
const FAILED_STATUSES = new Set(['failed', 'error', 'cancelled', 'canceled']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function unwrapTask(body: Record<string, unknown>): Record<string, unknown> {
  if (isRecord(body.task)) return body.task;
  if (isRecord(body.data)) return body.data;
  return body;
}

export function extractWanYouTaskId(body: unknown): string {
  if (!isRecord(body)) return '';
  const target = unwrapTask(body);
  for (const field of ['id', 'task_id', 'request_id'] as const) {
    const val = target[field] ?? body[field];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

export function extractWanYouVideoUrl(body: unknown): string {
  if (!isRecord(body)) return '';
  const target = unwrapTask(body);
  const candidates: unknown[] = [
    target.video_url,
    target.url,
    isRecord(target.content) ? target.content.url : undefined,
    isRecord(target.output) ? target.output.url : undefined,
    isRecord(target.output) ? target.output.video_url : undefined,
    isRecord(target.result) ? target.result.url : undefined,
    isRecord(target.result) ? target.result.video_url : undefined,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && /^https?:\/\//.test(c.trim())) {
      return c.trim();
    }
  }
  return '';
}

function normalizeResolution(resolution?: string, fallback = '720p'): string {
  if (!resolution) return fallback;
  const lower = resolution.trim().toLowerCase();
  if (lower === '480p' || lower === '720p' || lower === '1080p') return lower;
  if (lower.includes('1080')) return '1080p';
  if (lower.includes('480')) return '480p';
  return fallback;
}

function collectReferenceImages(input: VideoGenerateInput, maxRefs: number): string[] {
  const raw: string[] = [];
  if (input.firstFrameUrl) raw.push(input.firstFrameUrl);
  for (const subj of input.subjectReferences || []) {
    if (subj?.imageUrl) raw.push(subj.imageUrl);
    for (const extra of subj?.refImageUrls || []) {
      if (extra) raw.push(extra);
    }
  }
  for (const ref of input.referenceImages || []) {
    if (ref) raw.push(ref);
  }
  const valid = raw.filter(
    (u) => typeof u === 'string' && /^https?:\/\//.test(u),
  );
  return Array.from(new Set(valid)).slice(0, maxRefs);
}

export function buildWanYouVideoRequest(
  input: VideoGenerateInput,
  env: NodeJS.ProcessEnv = process.env,
): { endpoint: string; payload: Record<string, unknown>; durationSec: number; model: string } {
  const model = wanYouVideoModel(env);
  const spec = wanYouVideoSpec(model);
  const requested = input.durationSec ?? spec.defaultSeconds;
  const durationSec = Math.max(spec.minSeconds, Math.min(spec.maxSeconds, Math.round(requested)));
  const prompt =
    input.nativeAudio && spec.audioOutput && input.spokenDialogue
      ? `${input.prompt}. Spoken line: "${input.spokenDialogue}"`
      : input.prompt;

  const payload: Record<string, unknown> = {
    model: spec.id,
    prompt,
    [spec.durationKey]: durationSec,
    resolution: normalizeResolution(input.resolution, spec.defaultResolution),
    aspect_ratio: input.aspectRatio || '16:9',
  };

  const refs = collectReferenceImages(input, spec.maxRefImages);
  if (refs.length > 0) {
    payload.reference_images = refs;
  }
  if (input.nativeAudio && spec.audioOutput) {
    payload.generate_audio = true;
  }

  const endpoint =
    spec.protocol === 'async-video-generations' ? '/v1/videos/generations' : '/v1/videos';
  return { endpoint, payload, durationSec, model: spec.id };
}

export interface WanYouVideoPollOptions {
  pollIntervalMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
}

export async function generateWanYouVideo(
  input: VideoGenerateInput,
  opts: WanYouVideoPollOptions = {},
): Promise<{ videoUrl: string; provider: string; durationSec: number; upstreamId: string }> {
  const env = opts.env ?? process.env;
  const apiKey = wanYouApiKey(env);
  if (!apiKey) throw new Error('WanYou API key is not configured');

  const base = wanYouBaseUrl(env);
  const { endpoint, payload, durationSec } = buildWanYouVideoRequest(input, env);

  // Submit once — never retry POST creation automatically to avoid double-billing.
  const createRes = await fetch(`${base}${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const createBody = await createRes.json().catch(() => null);
  if (!createRes.ok) {
    const rawMsg =
      (createBody as { error?: { message?: string }; message?: string } | null)?.error?.message ||
      (createBody as { message?: string } | null)?.message ||
      createRes.statusText ||
      'submit failed';
    throw new Error(`WanYou video submit HTTP ${createRes.status}: ${redactWanYouSecret(rawMsg, apiKey)}`);
  }

  const taskId = extractWanYouTaskId(createBody);
  if (!taskId) {
    throw new Error('WanYou video submit response missing task ID (id / task_id / request_id)');
  }

  const pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const maxWaitMs = opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + maxWaitMs;

  while (now() < deadline) {
    const pollRes = await fetch(`${base}/v1/videos/${encodeURIComponent(taskId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const pollBody = await pollRes.json().catch(() => null);
    if (!pollRes.ok) {
      const rawMsg =
        (pollBody as { error?: { message?: string }; message?: string } | null)?.error?.message ||
        (pollBody as { message?: string } | null)?.message ||
        pollRes.statusText ||
        'poll failed';
      throw new Error(`WanYou video poll HTTP ${pollRes.status}: ${redactWanYouSecret(rawMsg, apiKey)}`);
    }

    const task = isRecord(pollBody) ? unwrapTask(pollBody) : {};
    const status = typeof task.status === 'string' ? task.status.trim().toLowerCase() : '';

    if (COMPLETED_STATUSES.has(status)) {
      input.onProgress?.(1, 'wanyou-video: done');
      const directUrl = extractWanYouVideoUrl(pollBody);
      if (directUrl) {
        return { videoUrl: directUrl, provider: 'wanyou-video', durationSec, upstreamId: taskId };
      }

      const contentRes = await fetch(`${base}/v1/videos/${encodeURIComponent(taskId)}/content`, {
        method: 'GET',
        redirect: 'manual',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (contentRes.status >= 300 && contentRes.status < 400) {
        const loc = contentRes.headers.get('location')?.trim();
        if (loc && /^https?:\/\//.test(loc)) {
          return { videoUrl: loc, provider: 'wanyou-video', durationSec, upstreamId: taskId };
        }
      }
      if (!contentRes.ok) {
        throw new Error(`WanYou video content HTTP ${contentRes.status}`);
      }
      const contentType = contentRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const jsonUrl = extractWanYouVideoUrl(await contentRes.json().catch(() => null));
        if (jsonUrl) {
          return { videoUrl: jsonUrl, provider: 'wanyou-video', durationSec, upstreamId: taskId };
        }
        throw new Error('WanYou video content response missing video URL');
      }
      const mime = contentType.split(';')[0].trim() || 'video/mp4';
      const bytes = Buffer.from(await contentRes.arrayBuffer());
      if (bytes.byteLength === 0) {
        throw new Error('WanYou video content returned empty payload');
      }
      return {
        videoUrl: `data:${mime};base64,${bytes.toString('base64')}`,
        provider: 'wanyou-video',
        durationSec,
        upstreamId: taskId,
      };
    }

    if (status === 'unverified') {
      throw new Error(
        `WanYou video task ${taskId} returned unverified status; do not resubmit automatically`,
      );
    }

    if (FAILED_STATUSES.has(status)) {
      const errObj = isRecord(task.error) ? task.error : undefined;
      const rawMsg =
        typeof errObj?.message === 'string'
          ? errObj.message
          : typeof task.message === 'string'
            ? task.message
            : `task ${status}`;
      throw new Error(`WanYou video failed (${status}): ${redactWanYouSecret(rawMsg, apiKey)}`);
    }

    if (!PENDING_STATUSES.has(status)) {
      throw new Error(`WanYou video returned unknown status: ${status || 'empty'}`);
    }

    const progress = typeof task.progress === 'number' && Number.isFinite(task.progress)
      ? Math.max(0, Math.min(0.95, task.progress > 1 ? task.progress / 100 : task.progress))
      : 0.5;
    input.onProgress?.(progress, `wanyou-video: ${status}`);
    await sleep(pollIntervalMs);
  }

  throw new Error(`WanYou video timed out after ${Math.round(maxWaitMs / 1000)}s (task ${taskId})`);
}

registerVideoProvider({
  id: 'wanyou-video',
  name: 'WanYou Video (lxmone.xyz)',
  priority: 64,
  supportsImage2Video: true,
  supportsText2Video: true,
  supportsLastFrame: false,
  supportsSubjectReference: true,
  get maxDurationSec() {
    return wanYouVideoSpec(wanYouVideoModel()).maxSeconds;
  },
  get supportsNativeAudio() {
    return wanYouVideoSpec(wanYouVideoModel()).audioOutput;
  },
  available: () => hasWanYou(),
  async generate(input: VideoGenerateInput) {
    return generateWanYouVideo(input);
  },
});
