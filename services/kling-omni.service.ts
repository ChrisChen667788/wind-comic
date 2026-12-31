import sharp from 'sharp';
import { trialInputs, type RolePlan, type ElementContent } from '@/lib/omni-cast';
import { readBodyCapped } from '@/lib/asset-storage';
import { requireLiveEngine } from '@/lib/engine-access';
import { classifyPollStatus } from '@/lib/poll-policy';
import { fetchWithTimeout } from '@/lib/fetch-timeout';
import { safeFetch } from '@/lib/ssrf-guard';
import { isProjectAspect } from '@/lib/video-aspect';

// Opt-in, same-frame evaluation only. Never forward a gateway key to another host.
const origin = 'https://api-singapore.klingai.com';
const maxBytes = 30_000_000;
export const omniId = 'kling-4.0';

export function omniConfigured(): boolean {
  const key = process.env.KLING_OMNI_API_KEY?.trim();
  return !!key && !key.startsWith('your_') && !/\s/.test(key);
}

class OmniError extends Error {}
export class InvalidTrialFrame extends OmniError {}
const uncertain = '可灵任务状态未确认，请先在上游核对，避免重复扣费。';
const invalidFrame = '首帧须为有效图片，宽高至少 300 像素，宽高比在 2:5 至 5:2 之间。';

// Re-encode locally to omit metadata, private file paths and signed source URLs.
async function frameBytes(frame: string): Promise<string> {
  let bytes: Buffer | null = null;
  if (/^data:image\/(png|jpeg|webp);base64,/i.test(frame)) {
    if (frame.length > Math.ceil(maxBytes / 3) * 4 + 64) throw new OmniError('首帧超过 30 MB。');
    bytes = Buffer.from(frame.slice(frame.indexOf(',') + 1), 'base64');
  } else if (frame.startsWith('https://')) {
    const result = await safeFetch(frame, { signal: AbortSignal.timeout(15_000) });
    if (result.ok) bytes = await readBodyCapped(result, maxBytes);
  }
  if (!bytes?.length || bytes.length > maxBytes) throw new OmniError('无法安全读取首帧或图片超过 30 MB。');
  const image = sharp(bytes, { limitInputPixels: 32_000_000 });
  const { width, height, format, pages } = await image.metadata();
  if (!width || !height || !format || !['png', 'jpeg', 'webp'].includes(format) || (pages ?? 1) > 1 ||
    Math.min(width, height) < 300 || width / height < 0.4 || width / height > 2.5) throw new OmniError(invalidFrame);
  const output = await image.rotate().png().toBuffer();
  if (output.length > maxBytes) throw new OmniError('首帧转换后超过 30 MB。');
  return output.toString('base64');
}

export function checkOmniInput(prompt: string, aspect: string) {
  if (!isProjectAspect(aspect) || !prompt.trim()) throw new OmniError('请核对画幅和镜头内容。');
  // Conservative limit for mixed scripts. Never truncate the text silently.
  if (prompt.length > 11000) throw new OmniError('对比提示过长，请缩短创意。');
}

const retryQuery = Symbol('retry-query');
async function call(key: string, path: string, body?: object) {
  const response = await fetchWithTimeout(origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: 'Bearer ' + key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, 15_000).catch(() => null);
  if (!body && (!response || classifyPollStatus(response.status) === 'transient')) return retryQuery;
  if (!response?.ok) throw new OmniError(uncertain);
  const raw = await readBodyCapped(response, 1_000_000);
  if (!raw) throw new OmniError(uncertain);
  const result = JSON.parse(raw.toString('utf8'));
  if (result?.code !== 0) throw new OmniError(uncertain);
  return result.data;
}

function resultUrl(outputs: unknown): string {
  const video = Array.isArray(outputs) && outputs.find(item => item?.type === 'video');
  if (typeof video?.url !== 'string') throw new OmniError(uncertain);
  const url = new URL(video.url);
  if (url.protocol !== 'https:' || url.username || url.password) throw new OmniError(uncertain);
  return url.href;
}

export function compareOmni(frame: string, prompt: string, aspect: string) {
  return createTrial(frame, prompt, aspect, []);
}

export async function trialWithCast(frame: string, plan: RolePlan, aspect: string) {
  const { prompt, elements } = trialInputs(plan);
  return createTrial(frame, prompt, aspect, elements);
}

async function createTrial(frame: string, prompt: string, aspect: string, elements: ElementContent[]) {
  requireLiveEngine();
  const key = process.env.KLING_OMNI_API_KEY?.trim();
  if (!key || !omniConfigured()) throw new OmniError('未配置可灵 4.0 专用凭据。');
  checkOmniInput(prompt, aspect);
  let image: string;
  try { image = await frameBytes(frame); }
  catch (error) { throw new InvalidTrialFrame(error instanceof OmniError ? error.message : invalidFrame); }
  const until = Date.now() + 150_000;
  try {
    // One create call. A lost response is not permission to start a second task.
    const created = await call(key, '/omni-video/kling-4.0', {
      contents: [{ type: 'prompt', text: prompt }, { type: 'first_frame', url: image }, ...elements],
      settings: { duration: 5, resolution: '720p', aspect_ratio: aspect },
    });
    const id = created?.id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new OmniError(uncertain);
    if (created.status === 'failed') throw new OmniError('可灵建单失败，请核对上游任务记录。');
    // Retry transient status reads for this ID only. Never retry the paid create.
    for (let poll = 0; poll < 50 && Date.now() < until; poll++) {
      const tasks = await call(key, '/tasks?task_ids=' + encodeURIComponent(id));
      if (tasks === retryQuery) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        continue;
      }
      const matches = Array.isArray(tasks) ? tasks.filter(t => t?.id === id) : [];
      if (matches.length !== 1) throw new OmniError(uncertain);
      const task = matches[0];
      if (task.status === 'succeeded') return resultUrl(task.outputs);
      if (task.status === 'failed') throw new OmniError('可灵任务失败，请在上游核对失败原因和费用。');
      if (!['submitted', 'processing'].includes(task.status)) throw new OmniError(uncertain);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    throw new OmniError(uncertain);
  } catch (error) {
    // Do not echo provider payloads, prompts, transport exceptions or signed URLs.
    throw error instanceof OmniError ? error : new OmniError(uncertain);
  }
}
