import { SubmissionPaused } from '@/lib/video-submission';
import { checkVideoRequest, canRetryRejectedVideo, beganVideoRequest, acceptedVideoRequest, rejectedVideoRequest } from '@/lib/repos/video-submission-repo';
/**
 * services/seedance-ark — Seedance 2.x 视频,走火山方舟的「视频生成任务」接口(官方方舟或同格式的网关都行)。
 *
 * 接口(docs.volcengine.com/docs/ark/video-generation-tutorial,2026-12-18 核):
 *   POST {base}/contents/generations/tasks   { model, content: [...], resolution, ratio, duration, generate_audio, watermark }
 *        → { id }
 *   GET  {base}/contents/generations/tasks/{id}
 *        → { status: queued|running|succeeded|failed|expired|cancelled, content: { video_url }, usage: { completion_tokens }, error? }
 *   视频地址只保存 24 小时,调用方要及时转存(编排器 / 4K 路由都会 persistAsset)。
 *
 * 两种带图的方式**不能混用**(官方:首帧 / 首尾帧与全模态参考是不同的任务类型):
 *   - 首帧模式:content 里一张 role=first_frame 的图,ratio 必须是 adaptive(画幅跟首帧走)。
 *   - 参考图模式:若干张 role=reference_image(2.0 系最多 9 张、2.5 最多 30 张),画幅按 ratio。
 *     官方说要「严格首帧」只能用首帧模式;参考图模式下可以在提示词里写明「图 1 作为开场画面」来逼近。
 * 所以:这一镜没有角色图 → 首帧模式(分镜图逐像素当第一帧);有角色图 → 参考图模式,分镜图放第 1 张并在
 * 提示词里写明以它开场,后面依次是这一镜每个人的图(PR #88 对同一限制也是这么处理的)。
 * 提示词里按官方规则「素材类型 + 序号」叫图:2.0 教程写「图片1」「首帧为图片1」,2.5 指南写「图片 1」「图片 1 为首帧」;
 * 2.5 系列参考图任务显式发 omni_reference_task_type=reference(只有 2.5 认这个字段,2.0 不发)。
 *
 * 真人脸:官方说 2.x「不支持直接上传含有真人人脸的参考图」,被拒时回 InputImageSensitiveContentDetected.PrivacyInformation;
 * 有的网关参考图只收公网地址(本机图片转成的内嵌图被拒)。这两种都去掉角色图、只用分镜图作首帧再出一次,
 * 结果标 refsDropped(原因),调用方要告诉用户。
 *
 * 图片:公网地址或内嵌图 `data:image/<格式小写>;base64,…`;单张 < 30MB,整个请求 ≤ 64MB。
 * 分辨率:2.5 / 2.0 标准版 480p / 720p / 1080p / 4k;Flash / Fast / Mini 只到 720p。时长:2.0 系 4–15 秒,2.5 系 4–30 秒。
 * generate_audio 官方默认 true —— 主管线自己配音,所以默认发 false,只有要原生音频时才开。
 *
 * 环境变量:SEEDANCE_ARK_API_KEY(或 ARK_API_KEY)、SEEDANCE_ARK_BASE_URL(默认官方方舟北京)、
 * SEEDANCE_ARK_MODEL(默认 doubao-seedance-2-5-260628 —— 接口支持的最新最强一档,维护者 2026-12-18 定)、SEEDANCE_ARK_RESOLUTION(默认 720p)、
 * SEEDANCE_ARK_4K_MODEL(4K 重渲用的型号,默认同 SEEDANCE_ARK_MODEL)。
 */
import { requireLiveEngine } from '@/lib/engine-access';
import { readArkSettings } from '@/lib/ark-settings';
import { safeFetch } from '@/lib/ssrf-guard';
import { fetchWithTimeout } from '@/lib/fetch-timeout';
import { classifyPollStatus, terminalPollMessage } from '@/lib/poll-policy';

export const SEEDANCE_ARK_DEFAULT_BASE = 'https://ark.cn-beijing.volces.com/api/v3';
export const SEEDANCE_ARK_DEFAULT_MODEL = 'doubao-seedance-2-5-260628';

export type ArkResolution = '480p' | '720p' | '1080p' | '4k';

interface ModelSpec { resolutions: readonly ArkResolution[]; maxDuration: number; maxRefs: number; priceYuanPerMTok: Partial<Record<ArkResolution, number>> }
const LOW: readonly ArkResolution[] = ['480p', '720p'];
const ALL: readonly ArkResolution[] = ['480p', '720p', '1080p', '4k'];
/** 官方型号表与价目(输入不含视频,元 / 百万 token;2026-12-18 读 docs.volcengine.com/docs/ark/model-list 与 model-pricing) */
const MODELS: Record<string, ModelSpec> = {
  'doubao-seedance-2-5-260628': { resolutions: ALL, maxDuration: 30, maxRefs: 30, priceYuanPerMTok: { '480p': 70, '720p': 70, '1080p': 77, '4k': 31 } },
  'doubao-seedance-2-5-flash-261115': { resolutions: LOW, maxDuration: 30, maxRefs: 10, priceYuanPerMTok: { '480p': 46, '720p': 46 } },
  'doubao-seedance-2-0-260128': { resolutions: ALL, maxDuration: 15, maxRefs: 9, priceYuanPerMTok: { '480p': 46, '720p': 46, '1080p': 51, '4k': 26 } },
  'doubao-seedance-2-0-fast-260128': { resolutions: LOW, maxDuration: 15, maxRefs: 9, priceYuanPerMTok: { '480p': 37, '720p': 37 } },
  'doubao-seedance-2-0-mini-260615': { resolutions: LOW, maxDuration: 15, maxRefs: 9, priceYuanPerMTok: { '480p': 23, '720p': 23 } },
};
/** 不认识的型号(网关自定义名、以后的新版本)按 2.0 系的保守规格:只到 720p、15 秒、9 张 */
const UNKNOWN: ModelSpec = { resolutions: LOW, maxDuration: 15, maxRefs: 9, priceYuanPerMTok: {} };
export const isListedArkModel = (model: string) => Object.prototype.hasOwnProperty.call(MODELS, model);
export const arkModelSpec = (model: string): ModelSpec => isListedArkModel(model) ? MODELS[model] : UNKNOWN;
/** 2.5 系列(含 flash):提示词叫图带空格,参考图任务认 omni_reference_task_type */
const is25 = (model: string) => /seedance-2-5/.test(model);
/** 官方错误码:输入图片可能包含真人 */
const PRIVACY_RE = /PrivacyInformation/i;
/**
 * 网关的参考图不收内嵌图。官方 2.5 / 2.0 都写了收 Base64,但 2026-12-18 实测一个按方舟格式转发的网关:
 * 参考图模式发内嵌图回 400「base64 image is not supported for video submission; please provide a public image URL」
 * (2.0、2.5 都这样;同一天上午 2.0 还收过),首帧模式发内嵌图照收。自部署默认素材存本机、没有公网地址,
 * 所以遇到这句就去掉角色图、只用分镜图作首帧再出一次,并告诉用户怎么带上(素材放对象存储,有公网地址)。
 */
const NO_INLINE_RE = /base64 image is not supported|provide a public image url/i;

export const ARK_MIN_SECONDS = 4;
export const ARK_RATIOS = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] as const;
const RATIOS = new Set<string>(ARK_RATIOS);
/** 官方请求体上限 64MB;留 1MB 给 JSON 和文字 */
const MAX_BODY_BYTES = 63 * 1024 * 1024;
/** 官方收的图片格式(base64 时格式名必须小写) */
const FORMATS = new Set(['jpeg', 'jpg', 'png', 'webp', 'bmp', 'tiff', 'gif', 'heic', 'heif']);

export function seedanceArkKey(env: Record<string, string | undefined> = process.env): string {
  const k = (env.SEEDANCE_ARK_API_KEY || env.ARK_API_KEY || '').trim();
  return k && !k.startsWith('your_') ? k : '';
}
export function arkConnection(env: Record<string, string | undefined> = process.env) {
  const override = env === process.env ? readArkSettings() : undefined;
  return override ? { ...override, managed: true } : { key: seedanceArkKey(env), base: seedanceArkBase(env), managed: false };
}
export const hasSeedanceArk = (env: Record<string, string | undefined> = process.env) => !!arkConnection(env).key;
export const arkResolution = (env: Record<string, string | undefined> = process.env) =>
  ((env.SEEDANCE_ARK_RESOLUTION || '').trim().toLowerCase() as ArkResolution) || '720p';
export const seedanceArkModel = (env: Record<string, string | undefined> = process.env) => (env.SEEDANCE_ARK_MODEL || '').trim() || SEEDANCE_ARK_DEFAULT_MODEL;
export const seedanceArkBase = (env: Record<string, string | undefined> = process.env) => ((env.SEEDANCE_ARK_BASE_URL || '').trim() || SEEDANCE_ARK_DEFAULT_BASE).replace(/\/+$/, '');

/** 一张图能不能交给方舟:公网地址原样;内嵌图格式名转小写、不在官方格式里就报错(注册表换下一家);别的(站内地址等)返回 undefined */
export function arkImage(u: string | undefined | null): string | undefined {
  if (!u) return undefined;
  if (/^https?:\/\//i.test(u)) return u;
  const m = /^data:image\/([a-zA-Z0-9.+-]+);base64,/.exec(u);
  if (!m) return undefined;
  const fmt = m[1].toLowerCase();
  if (!FORMATS.has(fmt)) throw new Error(`Seedance 不收 ${fmt} 格式的图片(只收 jpeg / png / webp / bmp / tiff / gif / heic / heif)`);
  return `data:image/${fmt};base64,${u.slice(m[0].length)}`;
}

export interface SeedanceArkOptions {
  /** 这一镜的分镜图(首帧);公网地址或内嵌图 */
  firstFrame?: string;
  /** 这一镜的人,按出场顺序;有它们就走参考图模式 */
  subjects?: Array<{ imageUrl: string; name?: string }>;
  /** 场景 / 风格参考,只在参考图模式下随角色一起送 */
  referenceImages?: string[];
  aspectRatio?: string;
  durationSec?: number;
  resolution?: ArkResolution;
  model?: string;
  nativeAudio?: boolean;
}

/** 纯函数:请求体。参考图模式时在提示词前写明每张图是什么 */
export function buildSeedanceArkRequest(prompt: string, o: SeedanceArkOptions = {}, env: Record<string, string | undefined> = process.env): Record<string, unknown> {
  const model = o.model || seedanceArkModel(env);
  const spec = arkModelSpec(model);
  const resolution = o.resolution || arkResolution(env);
  if (!spec.resolutions.includes(resolution)) {
    throw new Error(`Seedance 型号 ${model} 不出 ${resolution}(它只出 ${spec.resolutions.join(' / ')})`);
  }
  const frame = arkImage(o.firstFrame);
  const people = (o.subjects || []).map((s) => ({ url: arkImage(s.imageUrl), name: s.name })).filter((s): s is { url: string; name: string | undefined } => !!s.url);
  const content: Array<Record<string, unknown>> = [];
  const image = (url: string, role: string) => ({ type: 'image_url', image_url: { url }, role });
  // 没给(或给了官方不收的)画幅就不写 ratio,交给上游按这一模式的默认值;首帧模式下面单独定成 adaptive
  let ratio: string | undefined = o.aspectRatio && RATIOS.has(o.aspectRatio) ? o.aspectRatio : undefined;
  let text = prompt;
  let taskType: string | undefined;

  if (people.length) {
    // 参考图模式:分镜图(有的话)放第 1 张,然后是人,最后是场景 / 风格参考;总数不超过这个型号的上限
    const refs: string[] = [];
    const notes: string[] = [];
    const pic = (n: number) => (is25(model) ? `图片 ${n}` : `图片${n}`);
    const sp = is25(model) ? ' ' : '';
    if (frame) {
      refs.push(frame);
      notes.push(`${is25(model) ? `${pic(1)} 为首帧` : `首帧为${pic(1)}`},这一镜从它开场,构图、场景、光线和人物位置都照它`);
    }
    const named: string[] = [];
    const who = (n?: string) => (n && !n.startsWith('__') ? `是「${n}」` : '是片中角色');
    for (const p of people) {
      const at = refs.indexOf(p.url);
      if (at >= 0) { named.push(`${pic(at + 1)}${sp}${who(p.name)}`); continue; }   // 同一张图既是分镜也是这个人:也要写明是谁
      if (refs.length >= spec.maxRefs) continue;
      refs.push(p.url);
      named.push(`${pic(refs.length)}${sp}${who(p.name)}`);
    }
    if (named.length) notes.push(`${named.join('、')},保持这些人物的容貌、发型和服装与参考图一致`);
    for (const r of o.referenceImages || []) {
      const u = arkImage(r);
      if (u && !refs.includes(u) && refs.length < spec.maxRefs) refs.push(u);
    }
    text = `${notes.join(';')}。${prompt}`;
    for (const u of refs) content.push(image(u, 'reference_image'));
    if (is25(model)) taskType = 'reference';
  } else if (frame) {
    content.push(image(frame, 'first_frame'));
    ratio = 'adaptive'; // 官方:首帧模式 ratio 只能是 adaptive,画幅跟首帧
  }
  content.unshift({ type: 'text', text });

  const duration = Math.max(ARK_MIN_SECONDS, Math.min(spec.maxDuration, Math.round(Number(o.durationSec) || 5)));
  return { model, content, resolution, ...(ratio ? { ratio } : {}), duration, generate_audio: !!o.nativeAudio, watermark: false, ...(taskType ? { omni_reference_task_type: taskType } : {}) };
}

/** 按官方价目估这一条的花费(元)。走网关时以网关账单为准(倍率可能不同) */
export function seedanceArkCostCny(model: string, resolution: ArkResolution, completionTokens: number): number | undefined {
  const price = arkModelSpec(model).priceYuanPerMTok[resolution];
  if (!price || !(completionTokens > 0)) return undefined;
  return Math.round((completionTokens * price) / 1e4) / 100;
}

export interface SeedanceArkResult {
  videoUrl: string; taskId: string; model: string; resolution: ArkResolution; completionTokens?: number; estCostCny?: number;
  /** 角色图没带上、只用分镜图出的这一条,和原因:privacy 判含真人脸;inline 网关的参考图不收本机图片(调用方要告诉用户) */
  refsDropped?: RefsDropReason;
}
export type RefsDropReason = 'privacy' | 'inline';

type GenOpts = SeedanceArkOptions & { maxPolls?: number; pollMs?: number; onProgress?: (pct: number, msg?: string) => void };

export class SeedanceArkService {
  private readonly key: string;
  private readonly base: string;
  private readonly managed: boolean;
  private request(url: string, init: RequestInit, ms: number) {
    if (!this.managed) return fetchWithTimeout(url, { ...init, redirect: 'error' }, ms);
    return safeFetch(url, { ...init, signal: AbortSignal.timeout(ms) }, { maxRedirects: 0 });
  }
  constructor(env: Record<string, string | undefined> = process.env) {
    const connection = arkConnection(env);
    this.key = connection.key;
    this.base = connection.base;
    this.managed = connection.managed;
  }

  async generateVideo(prompt: string, o: GenOpts = {}): Promise<SeedanceArkResult> {
    requireLiveEngine();
    if (!this.key) throw new Error('Seedance(方舟接口)未配置:SEEDANCE_ARK_API_KEY');
    // 进度只增不减:被拒后重试那一条从头排队,页面上的进度条不该倒退
    let hi = 0;
    const orig = o.onProgress;
    const onProgress = orig && ((p: number, m?: string) => { hi = Math.max(hi, p); orig(hi, m); });
    o = { ...o, onProgress };
    try {
      return await this.run(prompt, o);
    } catch (e) {
      // 角色图带不上的两种拒绝,各只退一次:去掉角色图 / 场景参考,只用分镜图作首帧再出(首帧模式不受这两条限制)
      //  - 官方:2.x 不收含真人人脸的参考图(InputImageSensitiveContentDetected.PrivacyInformation)
      //  - 网关:参考图只收公网地址,而这次带的是本机图片(内嵌图)
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof SubmissionPaused) throw e;
      const refs = [o.firstFrame, ...(o.subjects || []).map((x) => x.imageUrl), ...(o.referenceImages || [])];
      const hasRefs = !!(o.subjects?.length || o.referenceImages?.length);
      const why: RefsDropReason | undefined = !hasRefs || !canRetryRejectedVideo() ? undefined
        : PRIVACY_RE.test(msg) ? 'privacy'
        : NO_INLINE_RE.test(msg) && refs.some((u) => typeof u === 'string' && u.startsWith('data:')) ? 'inline'
        : undefined;
      if (!why) {
        if (this.managed) throw Error('Seedance 网关生成失败，请核对任务记录及余额');
        throw e;
      }
      console.warn(`[Seedance] 角色图带不上(${why === 'privacy' ? '判含真人脸' : '网关的参考图不收本机图片'}:${this.managed ? "已隐藏" : msg.slice(0, 120)}),只用分镜图再出一次`);
      o.onProgress?.(5, `seedance: 角色图带不上(${why}),改用分镜图作首帧`);
      const r = await this.run(prompt, { ...o, subjects: undefined, referenceImages: undefined }).catch(error => {
        if (error instanceof SubmissionPaused) throw error;
        if (this.managed) throw Error('Seedance 首帧重试失败，请核对任务记录');
        throw error;
      });
      return { ...r, refsDropped: why };
    }
  }

  private async run(prompt: string, o: GenOpts): Promise<SeedanceArkResult> {
    const body = buildSeedanceArkRequest(prompt, o);
    const payload = JSON.stringify(body);
    // 官方:请求体不超过 64MB(内嵌图都算在里面)。超了上游只回一个笼统的错,这里先说清楚
    if (payload.length > MAX_BODY_BYTES) {
      throw new Error(`Seedance 请求体 ${Math.round(payload.length / 1048576)}MB,超过方舟 64MB 上限(内嵌图太大或太多),这一条没发`);
    }
    await checkVideoRequest();
    beganVideoRequest();
    const res = await this.request(`${this.base}/contents/generations/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
      body: payload,
    }, 60_000);
    const created = await res.json().catch(() => ({} as Record<string, unknown>)) as { id?: string; error?: { code?: string; message?: string }; message?: string };
    if (!res.ok || typeof created.id !== 'string' || !created.id.trim()) {
      if (res.status>=400 && res.status<500 && ![408,409].includes(res.status)) rejectedVideoRequest();
      throw new Error(`Seedance 建任务失败(HTTP ${res.status}):${created.error?.code || ''} ${(created.error?.message || created.message || '').slice(0, 300)}`.trim());
    }
    const taskId = created.id;
    await acceptedVideoRequest(taskId);
    o.onProgress?.(5, 'seedance: queued');
    const polls = o.maxPolls ?? 180;
    for (let i = 0; i < polls; i++) {
      await new Promise((r) => setTimeout(r, o.pollMs ?? 5000));
      const q = await this.request(`${this.base}/contents/generations/tasks/${encodeURIComponent(taskId)}`, { headers: { Authorization: `Bearer ${this.key}` } }, 30_000).catch(() => null);
      if (!q) continue;
      const disp = classifyPollStatus(q.status);
      if (disp === 'terminal') throw new Error(terminalPollMessage('Seedance', q.status));
      if (disp === 'transient') continue;
      const d = await q.json().catch(() => ({})) as { status?: string; content?: { video_url?: string }; usage?: { completion_tokens?: number }; error?: { code?: string; message?: string } };
      if (d.status === 'succeeded') {
        const videoUrl = d.content?.video_url;
        if (!videoUrl) throw new Error('Seedance 任务成功但没有视频地址');
        const resolution = body.resolution as ArkResolution;
        const tokens = d.usage?.completion_tokens;
        o.onProgress?.(100, 'seedance: done');
        return { videoUrl, taskId, model: String(body.model), resolution, completionTokens: tokens, estCostCny: tokens ? seedanceArkCostCny(String(body.model), resolution, tokens) : undefined };
      }
      // 官方六种状态:queued / running / succeeded / failed / expired / cancelled(只有排队中的能被取消)
      if (d.status === 'failed' || d.status === 'expired' || d.status === 'cancelled') {
        rejectedVideoRequest();
        const what = d.status === 'expired' ? '过期' : d.status === 'cancelled' ? '被取消' : '失败';
        throw new Error(`Seedance 任务${what}:${d.error?.code || ''} ${(d.error?.message || '').slice(0, 300)}`.trim());
      }
      o.onProgress?.(Math.min(95, 5 + Math.round((i / polls) * 90)), `seedance: ${d.status || 'running'}`);
    }
    throw new Error(`Seedance 任务超时(${Math.round((polls * (o.pollMs ?? 5000)) / 60000)} 分钟)`);
  }
}
