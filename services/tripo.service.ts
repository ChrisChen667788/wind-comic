/**
 * services/tripo.service — Tripo 3D 生成(v13.36)。文档:developers.tripo3d.ai/en/docs(v3)。
 *
 * ## 提交从不自动重试
 * 提交一次扣一次。网络断在半路时不知道对方收没收到,自动重试就可能扣两次 —— 这种情况如实说「不确定」,
 * 由用户去后台看一眼再决定。查询任务不花钱,轮询失败下次再查就是。
 *
 * ## 一定显式传 pbr
 * 文档:`pbr` 缺省为 true,且会强制带贴图。只写 `texture: false` 想要白模,实际按带贴图收费。
 */
import { requireLiveEngine } from '@/lib/engine-access';
import { fetchWithTimeout } from '@/lib/fetch-timeout';
import { mockEnginesEnabled } from '@/lib/mock-providers';
import { DEFAULT_CNY_PER_CREDIT } from '@/lib/stage-model-generate';
import type { ModelGrade } from '@/lib/stage-models';

type Env = Record<string, string | undefined>;

export const TRIPO_DEFAULT_BASE = 'https://openapi.tripo3d.ai/v3';
export const TRIPO_CN_BASE = 'https://openapi.tripo3d.com/v3';
export const tripoBase = (env: Env = process.env): string => (env.TRIPO_BASE_URL || TRIPO_DEFAULT_BASE).trim().replace(/\/+$/, '');
export const tripoKey = (env: Env = process.env): string => (env.TRIPO_API_KEY || '').trim();
export const tripoModel = (env: Env = process.env): string => (env.TRIPO_MODEL || '').trim() || 'v3.1-20260211';
export const hasTripo = (env: Env = process.env): boolean => { const k = tripoKey(env); return !!k && !k.startsWith('your_'); };
export function cnyPerCredit(env: Env = process.env): number {
  const n = Number(env.TRIPO_CNY_PER_CREDIT);
  return env.TRIPO_CNY_PER_CREDIT && Number.isFinite(n) && n >= 0 ? n : DEFAULT_CNY_PER_CREDIT;
}

/** `submitted`:对方明确拒绝(没扣费)= false;没收到回应,说不准 = 'unknown' */
export class TripoError extends Error {
  constructor(message: string, readonly submitted: false | 'unknown' = false, readonly code?: number) { super(message); }
}

/** 各档位的面数与贴图。白模 2 万面(文档建议不低于它);都远低于素材库 50 万面的上限 */
const PARAMS: Record<ModelGrade, Record<string, unknown>> = {
  white: { texture: false, pbr: false, face_limit: 20_000 },
  rough: { texture: true, pbr: false, texture_quality: 'standard', face_limit: 60_000 },
  fine: { texture: true, pbr: true, texture_quality: 'detailed', face_limit: 200_000 },
};

export interface TripoImage { data: Buffer; contentType: 'image/png' | 'image/jpeg' | 'image/webp' }

export function buildTripoRequest(grade: ModelGrade, source: { prompt: string } | { fileToken: string }, env: Env = process.env): { path: string; body: Record<string, unknown> } {
  const base = { model: tripoModel(env), ...PARAMS[grade] };
  return 'prompt' in source
    ? { path: '/generation/text-to-model', body: { ...base, prompt: source.prompt } }
    : { path: '/generation/image-to-model', body: { ...base, input: source.fileToken } };
}

/** 上游错误换成说得清下一步的话(错误码见 docs/error-handling) */
function explain(code: number | undefined, http: number): string {
  switch (code) {
    case 2010: return 'Tripo 账户积分不足,充值后再生成';
    case 2: case 1002: return `Tripo 不认这个密钥。中国站(tripo3d.com)的密钥要把 TRIPO_BASE_URL 配成 ${TRIPO_CN_BASE}`;
    case 2008: return '描述或图片没通过 Tripo 的内容审核,换个说法再试';
    case 1007: case 2000: return 'Tripo 那边同时在做的任务太多,过一会儿再试';
    case 2003: case 2004: return 'Tripo 读不了这张图,换一张 PNG / JPG / WebP';
    default: return `Tripo 没接受这次请求(HTTP ${http}${code ? `,${code}` : ''})，请检查请求参数`;
  }
}

async function call(path: string, init: RequestInit, timeoutMs: number): Promise<any> {
  requireLiveEngine();
  const key = tripoKey();
  if (!hasTripo()) throw new TripoError('没有配置 TRIPO_API_KEY');
  let res: Response, text: string;
  try {
    res = await fetchWithTimeout(`${tripoBase()}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${key}` } }, timeoutMs);
    text = await res.text();
  } catch (e) {
    throw new TripoError('连不上 Tripo，请检查网络或站点配置', 'unknown');
  }
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* 网关错误页之类 */ }
  if (res.ok && body && (body.code === 0 || body.code === undefined) && body.data) return body.data;
  const code = Number.isSafeInteger(body?.code) ? Number(body.code) : undefined;
  // 仅 403 + 2010 且没有任务号才是明确的积分不足。网关、限流或已有任务号时决不能跨渠道重发。
  if (code === 2010 && (res.status !== 403 || body.task_id || body.data?.task_id || body.id || body.data?.id)) {
    throw new TripoError('Tripo 的受理状态待核实', 'unknown', code);
  }
  // 5xx / 读不懂的 200:不能断定对方没收下
  throw new TripoError(explain(code, res.status), res.status >= 500 || (res.ok && !code) ? 'unknown' : false, code);
}

/** 提交一次生成,返回任务号。会扣费,**只调一次** */
export async function submitTripo(grade: ModelGrade, prompt: string, image?: TripoImage): Promise<string> {
  if (mockEnginesEnabled()) return `mock-${Date.now().toString(36)}`;
  let source: { prompt: string } | { fileToken: string } = { prompt };
  if (image) {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(image.data)], { type: image.contentType }), `ref.${image.contentType.slice(6)}`);
    let up: any;
    // 传图不收费,断了也不会多扣 —— 不能把它报成「不确定有没有扣费」
    try { up = await call('/files', { method: 'POST', body: form }, 60_000); } catch (e) { throw new TripoError(`参考图没传上去:${e instanceof Error ? e.message : e}`); }
    if (typeof up?.file_token !== 'string') throw new TripoError('参考图没传上去:Tripo 没返回图片编号');
    source = { fileToken: up.file_token };
  }
  const { path, body } = buildTripoRequest(grade, source);
  const data = await call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 60_000);
  if (typeof data?.task_id !== 'string') throw new TripoError('Tripo 收下了请求却没返回任务号', 'unknown');
  return data.task_id;
}

export type TripoTask =
  | { status: 'running'; progress: number }
  | { status: 'failed'; error: string }
  | { status: 'success'; modelUrl: string; credits?: number }
  | { status: 'unavailable'; error: string; credits?: number };

/** 查一次任务。不花钱;查询本身失败时抛出,由调用方下次再查 */
export async function queryTripo(taskId: string): Promise<TripoTask> {
  if (taskId.startsWith('mock-')) return { status: 'success', modelUrl: 'mock:', credits: 0 };
  const d = await call(`/tasks/${encodeURIComponent(taskId)}`, { method: 'GET' }, 20_000);
  switch (d.status) {
    case 'success': {
      const url = d.output?.model_url;
      const credits = Number.isSafeInteger(d.credits_consumed) && d.credits_consumed >= 0 ? d.credits_consumed : undefined;
      if (typeof url === 'string' && url) return { status: 'success', modelUrl: url, credits };
      return { status: 'unavailable', credits, error: d.files_expired ? '生成结果已过期(Tripo 只保留 7 天)' : 'Tripo 说完成了,却没给模型文件' };
    }
    case 'failed': return { status: 'failed', error: 'Tripo 没做出来,不扣积分，请调整描述或参考图后重试' };
    case 'cancelled': return { status: 'failed', error: '任务被取消,不扣积分' };
    case 'banned': return { status: 'failed', error: '没通过 Tripo 的内容审核,换个说法再试' };
    case 'expired': return { status: 'failed', error: '任务已过期' };
    default: return { status: 'running', progress: Math.max(0, Math.min(99, Number(d.progress) || 0)) };   // queued / running / 以后新增的中间状态
  }
}

/** 生成的模型最大收多大;比上传的上限宽,已经花了钱的东西先拿下来再说 */
const DOWNLOAD_MAX = 120 * 1024 * 1024;

export async function downloadTripoModel(modelUrl: string, prompt: string): Promise<Buffer> {
  if (modelUrl === 'mock:') return mockModel(prompt);
  const { safeFetch } = await import('@/lib/ssrf-guard');
  const { readBodyCapped } = await import('@/lib/asset-storage');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 120_000);
  try {
    const res = await safeFetch(modelUrl, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await readBodyCapped(res, DOWNLOAD_MAX);
    if (!buf) throw new Error(`文件超过 ${DOWNLOAD_MAX / 1024 / 1024}MB`);
    return buf;
  } finally { clearTimeout(timer); }
}

/** 演示模式:拿一件最像的自带白模当「生成结果」,流程照走、不联网不花钱 */
async function mockModel(prompt: string): Promise<Buffer> {
  const [{ BUILTIN_MODELS, rankModels, suggestForShot }, fs, path] = await Promise.all([import('@/lib/stage-models'), import('node:fs/promises'), import('node:path')]);
  const pick = suggestForShot(prompt, BUILTIN_MODELS, 1)[0] ?? rankModels(BUILTIN_MODELS, { q: prompt })[0] ?? BUILTIN_MODELS.find((m) => m.id === 'builtin:crate')!;
  return fs.readFile(path.join(process.cwd(), 'public', pick.url));
}
