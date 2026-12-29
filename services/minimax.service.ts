import { miniMaxSubjectLimit } from '@/lib/ref-capability';
import { requireLiveEngine } from '@/lib/engine-access';
import {
  apiVersionFor, buildCreateRequest, pollPath, parsePollResponse,
  defaultVideoModel, isModelUnavailableError, LEGACY_VIDEO_MODEL,
  hasRealImage,
  videoCreatePath,
  type MinimaxApiVersion,
} from '@/lib/minimax-video-api';
import { isH3KnownUnavailable, markH3Unavailable, h3UnavailableReason } from '@/lib/h3-availability';
import { planH3RefImages, withRefVideoHint, type RefVideoOutcome } from '@/lib/ref-video';
import { toEngineImage } from '@/lib/first-frame';
import { refsForEngine } from '@/lib/image-router';
import { API_CONFIG, DEFAULT_MINIMAX_TTS_MODEL } from '@/lib/config';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { classifyEmotion } from '@/lib/emotion-tag';

/**
 * v12.363:把「判不出情绪」这件事**变成可观测的**。
 *
 * 旧实现里「判定为中性」与「判不出」都返回 neutral,调用方无从区分 ——
 * 拿 owner 的 223 个真实镜头实测,**63% 属于后者**,而没有任何一条日志。
 * 词表补全后降到 40%,但剩下的是「暗涌」「毁灭与献祭交织的崇高感」这类文学化描述,
 * **关键词表覆盖不了**。既然覆盖不了,至少要让它**看得见**,而不是继续静默退化。
 */
function _resolveEmotion(raw: string): string {
  const r = classifyEmotion(raw);
  if (!r.matched) console.warn(`[emotion] 无法归类「${String(raw).slice(0, 24)}」→ 退回 neutral(情感 TTS 对这一句不生效)`);
  return r.emotion;
}
import fs from 'fs';
import os from 'os';
import path from 'path';

/** 带超时的 fetch —— 防止 API 无响应时无限挂起 */
// v12.304:本地那份 fetchWithTimeout 已收口到 lib/fetch-timeout(两处曾是一字不差的复制)

/**
 * 敏感词净化器 —— Minimax 1026 (input new_sensitive) 的通用改写层
 * 将常见触发词替换为语义相近但安全的表达；用于图像/视频 prompt 初清洗
 */
const SENSITIVE_REPLACEMENTS: Array<[RegExp, string]> = [
  // v12.372:**原来每条都用 `\b` 包着中文词 —— 整个净化器对中文是空操作。**
  //
  // JS 的 `\b` 是「`[A-Za-z0-9_]` 与非词字符之间的边界」,而**中文字符不是词字符**,
  // 所以 `\b血腥\b` 在纯中文里永远匹配不上。实测 5 条典型 prompt:**0 条被改动**。
  // 后果:1026 敏感词的「用净化后的 prompt 重试一次」拿的是**逐字节相同的原文**,
  // 那个重试机制从写出来那天起就是死的 —— 白白多打一次上游、白白多等一轮。
  //
  // 改法上避开刚清理过的两个坑(v12.358~v12.366):
  //   · **不用单字**(原表里的裸 `枪` 会命中「水枪/枪法/长枪短炮」);
  //   · **长的备选排前面** —— JS 交替是 leftmost-**first** 不是 longest,
  //     `枪|手枪` 会先命中 `枪` 把「手枪」切成「手+能量装置」。
  // 暴力/血腥
  [/(血腥场面|血腥|鲜血|流血|血迹|血泊)/g, '红色液体'],
  [/(死尸|尸体|遗体)/g, '倒下的身影'],
  [/(砍杀|斩杀|屠杀|杀戮|杀害|杀死)/g, '击败'],
  [/(狂揍|毒打|殴打|暴力)/g, '激烈对抗'],
  [/(冲锋枪|机关枪|机枪|步枪|手枪|猎枪)/g, '能量装置'],
  [/(子弹|炮弹|弹药)/g, '能量光束'],
  [/(核弹|炸弹|炸药|爆炸)/g, '能量迸发'],
  // 裸露/色情
  [/(全裸|赤裸|半裸|裸露|裸体)/g, '身披薄纱'],
  [/(淫秽|淫荡|淫欲|色情)/g, '浪漫'],
  [/(极度性感|性感至极)/g, '优雅'],
  // 政治敏感(地名/人名通常已在 LLM 层过滤,此处兜底删词)
  [/(习近平|毛泽东|普京|特朗普|拜登)/g, ''],
  [/(台独|港独|藏独|疆独)/g, ''],
  // 毒品/自残
  // `大麻` 是「大麻烦」的子串 —— **多字词也不保险**,它可以是更长词的一部分。
  // 这条是本版自己的测试抓出来的(「大麻烦来了」→「神秘物质烦来了」)。
  [/(海洛因|冰毒|大麻(?!烦)|毒品)/g, '神秘物质'],
  [/(自杀|自尽|自残)/g, '情绪崩溃'],
];

export function sanitizePromptForMinimax(prompt: string): string {
  let out = prompt;
  for (const [re, rep] of SENSITIVE_REPLACEMENTS) {
    out = out.replace(re, rep);
  }
  // 连续空格 / 多余标点清理
  return out.replace(/\s{2,}/g, ' ').replace(/,\s*,/g, ',').trim();
}

/** 判断错误是否为 Minimax 1026 敏感词错误 */
function isSensitiveContentError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /1026|new_sensitive|sensitive/i.test(msg);
}

/**
 * Minimax T2A / 音乐接口把音频数据以 **hex 字符串** 形式返回（data.data.audio）
 * 此处把 hex 写入本地 tmp 文件，返回 /api/serve-file?path=... URL 供 composer / 浏览器消费
 */
function persistHexAudioToFile(hex: string, ext: 'mp3' | 'wav' = 'mp3'): string {
  // v12.124:落 data/media/audio 持久目录(旧 os.tmpdir()/qf-audio 会被 macOS GC → recompose 配音 404)
  const { persistentMediaDir } = require('@/lib/media-persist') as typeof import('@/lib/media-persist');
  const dir = persistentMediaDir('audio');
  const filename = `mnx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const fullPath = path.join(dir, filename);
  const buf = Buffer.from(hex, 'hex');
  fs.writeFileSync(fullPath, buf);
  return `${serveFilePathUrl(fullPath)}`;
}

// v2.17 P0.2: API 用量追踪 — 失败时落 api_usage_events + 升级 quota alerts
import { recordApiCall as _trackApiCall } from '@/lib/api-usage-tracker';
import { fetchWithTimeout } from '@/lib/fetch-timeout';

/** 私有: 从 Minimax 错误消息里提取业务码 (如 "Minimax video-01 error (1008): xxx") */
function _extractMinimaxStatusCode(msg: string): number | undefined {
  const m = msg.match(/\((\d+)\)/);
  return m ? parseInt(m[1], 10) : undefined;
}

/** 私有: 落一条失败记录 — 监控用, 失败时不能反过来炸业务 */
function _trackMinimaxError(error: unknown, model: string, method: string): void {
  const msg = error instanceof Error ? error.message : String(error);
  _trackApiCall({
    provider: 'minimax',
    model,
    method,
    success: false,
    statusCode: _extractMinimaxStatusCode(msg),
    errorMessage: msg,
  });
}

/**
 * v7.0.2: 判断是否「标准版视频日额度用尽」类错误 — 用于自动路由到 Fast 版(独立额度).
 * MiniMax 额度耗尽常见 status_code 2056「usage limit reached」, 也兜各种 quota/额度 文案.
 * 纯函数, 可单测.
 */
/**
 * v12.448:从 generateVideo 的 try 块里递归出去的调用,失败时打个标记 ——
 * 那次调用已经走完了它自己的全部兜底,外层 catch 见到标记就原样上抛,不要再兜第二遍。
 */
const NESTED_DONE = Symbol.for('wind-comic.minimax.nested-done');
async function nestedAttempt<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e && typeof e === 'object') (e as any)[NESTED_DONE] = true;
    throw e;
  }
}
function isNestedDone(e: unknown): boolean {
  return !!(e && typeof e === 'object' && (e as any)[NESTED_DONE]);
}

export function isMinimaxVideoQuotaError(message: string): boolean {
  return /\b2056\b|\b1008\b|usage limit|limit reached|insufficient|quota|exceeded|额度|用尽|超出|余额/i.test(message || '');
}

/**
 * v12.48 S2V-01 参考图组装(纯函数,可测)。S2V-01 与 first_frame_image 互斥(API 报
 * "model S2V-01 and param 'first_frame_image' are mutually exclusive")—— 首帧图不能进
 * first_frame_image,改作为 reference_images 锚点;与额外参考图合并、去重、过滤非 http、上限 3。
 */
export function buildS2VRefImages(firstFrameImage?: string, referenceImages?: string[]): string[] {
  const isHttp = (u?: string): u is string => !!u && /^https?:\/\//.test(u);
  return Array.from(new Set([
    ...(isHttp(firstFrameImage) ? [firstFrameImage] : []),
    ...((referenceImages || []).filter(isHttp)),
  ])).slice(0, 3);
}

export class MinimaxService {
  private apiKey: string;
  private baseURL: string;
  /** 视频/图片接口是否可用：仅当 baseURL 指向真正的 minimaxi.com / minimax.io 时为 true。
   *  qingyuntop 等聚合网关根本不存在 /v1/video_generation 和 /v1/image_generation 路径，
   *  会回 "Invalid URL (404)"，这里提前拦截，避免每次浪费 30s timeout。 */
  private videoEndpointAvailable: boolean;
  private imageEndpointAvailable: boolean;

  constructor() {
    this.apiKey = API_CONFIG.minimax.apiKey;
    this.baseURL = API_CONFIG.minimax.baseURL;
    const isOfficialEndpoint = /minimaxi?\.(com|io)/i.test(this.baseURL);
    this.videoEndpointAvailable = isOfficialEndpoint;
    this.imageEndpointAvailable = isOfficialEndpoint;
    if (!isOfficialEndpoint) {
      console.warn(
        `[Minimax] baseURL "${this.baseURL}" 不是官方 minimaxi.com 端点 — ` +
        `视频/图片接口将被跳过 (聚合网关通常不暴露 /v1/video_generation & /v1/image_generation)`
      );
    }
  }

  /** 视频接口是否真正可用（供 orchestrator 决定是否把 Minimax 加入引擎链） */
  isVideoAvailable(): boolean {
    return this.videoEndpointAvailable;
  }

  /** 图片接口是否真正可用 */
  isImageAvailable(): boolean {
    return this.imageEndpointAvailable;
  }

  /**
   * 生成视频（支持文生视频和图生视频）
   * 使用 video-01 模型，支持 first_frame_image 作为首帧锚定
   */
  async generateVideo(imageUrl: string, prompt: string, options?: {
    duration?: number;
    /** v12.14.0 横竖屏:'16:9'|'9:16'|'1:1'。I2V 跟首帧比例;T2V(无首帧)兜底用它 */
    aspectRatio?: string;
    /** 角色参考图URL —— 如果提供，自动升级为 S2V-01 角色一致性模式 */
    subjectReferenceUrl?: string;
    /**
     * v2.8: 多主体参考 — 每个主要角色一个条目,S2V-01 可同时锁定多个主体。
     * 如果传了此字段且长度 > 0,将优先走 S2V-01 多主体模式;否则走单 subjectReferenceUrl。
     */
    subjectReferences?: Array<{ type?: string; imageUrl: string; name?: string; refImageUrls?: string[] }>;
    /** v2.8: 辅助参考图(场景/风格),经过 S2V-01 的 reference_images 字段 */
    referenceImages?: string[];
    /** v12.9.1(#2):S2V 专用 prompt(去掉角色外观描述,身份由 subject_reference 给)。
     *  仅 S2V 路径用;Hailuo 兜底无参考图仍用完整 prompt。不传则两者都用 prompt。 */
    s2vPrompt?: string;
    /** 内部重试用,勿传 */
    _retryCount?: number;
    /** v7.0.2: 内部用 — 已尝试过 Fast 兜底, 防重入 */
    _noFastFallback?: boolean;
    /** v12.402: 内部用 — 套餐不支持 H3 时回落到 legacy 模型,防重入 */
    _forceModel?: string;
    /** v12.448:动作参考视频(引擎可取形态,由 lib/shot-ref-video-store 给)。有它 → 先试 H3「参考生视频」 */
    referenceVideoUrl?: string;
    /** v12.448:参考视频的结局回报 —— 发出去了,还是被忽略了(忽略时本镜去掉参考视频照常出片) */
    onRefOutcome?: (o: RefVideoOutcome) => void;
  }): Promise<string> {
    requireLiveEngine();
    // 快速失败:聚合网关上 Minimax 视频路径不存在,直接抛错让 orchestrator 跳到下一引擎
    if (!this.videoEndpointAvailable) {
      // 参考视频的结局照样要回报 —— 不然这一镜换了引擎,用户却不知道参考视频没用上(对抗复查第三轮挖出)
      if (options?.referenceVideoUrl) options.onRefOutcome?.({ status: 'ignored', reason: 'MiniMax 视频接口在当前 MINIMAX_BASE_URL(非官方端点)上不可用,参考视频只能走 MiniMax H3;本镜交给下一个引擎' });
      throw new Error(
        `Minimax video endpoint unavailable on baseURL "${this.baseURL}" — ` +
        `gateway does not expose /v1/video_generation, skipping`
      );
    }

    // v12.448:参考视频 → H3「参考生视频」。它与首帧、与 S2V-01 都互斥,所以最先单独判;
    // 用不了(已知套餐不支持)就当场如实回报,去掉参考视频按原流程重出 —— 不能因为参考视频丢掉这一镜。
    let refPlan: { images: string[]; dropped: number } | null = null;
    if (options?.referenceVideoUrl && !options._forceModel) {
      if (isH3KnownUnavailable()) {
        options.onRefOutcome?.({ status: 'ignored', reason: `参考视频只能走 MiniMax H3(只能按量付费),当前账号用不了(${h3UnavailableReason().slice(0, 80) || '套餐不支持'});本镜按原流程出片` });
        return this.generateVideo(imageUrl, prompt, { ...options, referenceVideoUrl: undefined, onRefOutcome: undefined, _retryCount: undefined });
      }
      refPlan = planH3RefImages({ frame: imageUrl, subjects: options.subjectReferences, extras: options.referenceImages, videoUrl: options.referenceVideoUrl }, toEngineImage);
    }

    // S2V-01 多主体角色一致性引擎 — v2.8 Seedance 2.0 同款多参考图打包
    const hasMultiSubject = options?.subjectReferences && options.subjectReferences.length > 0;
    if (!refPlan && (hasMultiSubject || options?.subjectReferenceUrl)) {
      try {
        return await this.generateVideoS2V(
          options?.s2vPrompt || prompt, // v12.9.1(#2):S2V 用去外观版 prompt(身份由 subject_reference 给)
          options?.subjectReferenceUrl || '',
          {
            firstFrameImage: imageUrl,
            duration: options?.duration,
            subjectReferences: options?.subjectReferences,
            referenceImages: options?.referenceImages,
          }
        );
      } catch (e) {
        console.warn(`[Minimax] S2V-01 failed, fallback to I2V/Hailuo:`, e instanceof Error ? e.message : e);
        // 降级到 I2V-01/Hailuo-2.3（角色一致性靠 prompt 描述来保持）
      }
    }

    const retryCount = options?._retryCount ?? 0;
    const effectivePrompt = retryCount === 0 ? prompt : sanitizePromptForMinimax(prompt);

    try {
      // 判断是否有有效的图片 URL（非 data URI mock）
      // v2.13.5 修复: 之前只接受 startsWith('http') 的绝对 URL,
      // 但 /api/u2v 端点把本地上传转成的相对 URL "/api/serve-file?key=xxx"
      // 不满足该条件 → hasRealImage=false → 模型选成 Hailuo-2.3 文生视频,
      // 用户上传的参考图被静默丢掉。这里改成"非 data:、非空"即认为有图,
      // 让本地上传也能走 I2V-01 真图生视频。
      // v12.402:模型 → 接口版本 → 请求体,全部由 `lib/minimax-video-api.ts` 单点决定。
      // v1 与 V2 的请求体/轮询路径/状态字面量/取片方式四处都不一样,写成 if/else
      // 就是这个项目反复栽的那个形态:同一语义两份实现。
      // v12.448:参考模式必走 H3(哪怕 MINIMAX_VIDEO_MODEL 设成了 legacy);否则已知 H3 不可用就直接 legacy,
      // 不再每镜白发一次必败请求(lib/h3-availability)。
      const dflt = defaultVideoModel();
      const model = refPlan ? (apiVersionFor(dflt) === 'v2' ? dflt : 'MiniMax-H3')
        : options?._forceModel || (isH3KnownUnavailable() && apiVersionFor(dflt) === 'v2' ? LEGACY_VIDEO_MODEL : dflt);
      const req = buildCreateRequest({
        model,
        prompt: refPlan ? withRefVideoHint(effectivePrompt) : effectivePrompt,
        imageUrl,
        aspectRatio: options?.aspectRatio,
        duration: options?.duration,
        ...(refPlan ? { referenceImageUrls: refPlan.images, referenceVideoUrls: [options!.referenceVideoUrl!] } : {}),
      });

      const mode = hasRealImage(imageUrl) ? 'image-to-video' : 'text-to-video';
      console.log(`[Minimax] Generating video (${model} · ${req.version} · ${mode})`);
      console.log(`[Minimax] Prompt: ${prompt.slice(0, 100)}...`);

      const response = await fetchWithTimeout(`${this.baseURL}${req.path}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(req.body),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(`Minimax API error (${response.status}): ${JSON.stringify(data)}`);
      }

      // Minimax 返回格式: { task_id, base_resp: { status_code, status_msg } }
      // 检查 base_resp 业务错误（HTTP 200 但实际失败）
      if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
        const code = data.base_resp.status_code;
        const msg = data.base_resp.status_msg || 'unknown';
        // 1026 敏感词 — 用净化后的 prompt 自动重试一次
        if (code === 1026 && retryCount === 0) {
          console.warn('[Minimax] video 1026 sensitive content — retrying with sanitized prompt');
          return await nestedAttempt(() => this.generateVideo(imageUrl, prompt, { ...options, _retryCount: 1 }));
        }
        throw new Error(`Minimax video-01 error (${code}): ${msg}`);
      }

      const taskId = data.task_id;
      if (!taskId) {
        // v12.360:MiniMax 有一种**假成功**:HTTP 200 + `base_resp.status_code: 0`(success)
        // + `metadata.failed_count: 1 / success_count: 0`,却不给 task_id。
        // 实测那是**内容过滤静默拒绝** —— 触发的角色描述里有「无实体服饰,身体由数据流光纹缠绕」。
        // 原来一律报「no task_id in response」+ 整个 JSON,看的人无从判断该改 prompt 还是重试。
        const meta = (data as { metadata?: { failed_count?: string | number; success_count?: string | number } }).metadata;
        const failed = Number(meta?.failed_count || 0);
        const succeeded = Number(meta?.success_count || 0);
        if (failed > 0 && succeeded === 0) {
          throw new Error(
            'Minimax 内容过滤静默拒绝(接口报 success 但 failed_count=' + failed + '、无 task_id)——' +
            '通常是 prompt 里有被判敏感的措辞(如「无实体服饰」「裸」等),改写该处描述后重试',
          );
        }
        throw new Error(`Minimax: no task_id in response: ${JSON.stringify(data)}`);
      }

      console.log(`[Minimax] Task created: ${taskId}`);

      // 轮询结果(版本决定路径与状态解析)
      const videoUrl = await this.pollResult(taskId, undefined, req.version);
      if (refPlan) options?.onRefOutcome?.({ status: 'sent', engine: 'minimax-h3', imagesSent: refPlan.images.length, imagesDropped: refPlan.dropped });
      return videoUrl;
    } catch (error) {
      // v12.448:上面 try 里递归出去的那次调用**已经做完了它自己的全部兜底**(回落 / Fast / 去掉参考视频重出),
      // 它失败了就是失败了 —— 这里再兜一遍会重复请求、重复回报(v12.402 起的 legacy 回落与 Fast 兜底同样会被重复)。
      if (isNestedDone(error)) throw error;
      // v12.448:参考模式失败 → 如实回报并去掉参考视频按原流程重出(原流程自带敏感词重试 / 回落 / Fast 兜底)。
      // 重出是一条全新的路径,敏感词重试次数清零 —— 否则参考模式里用掉的那一次会让重出少一次机会。
      if (refPlan) {
        const rmsg = error instanceof Error ? error.message : String(error);
        const planBlocked = isModelUnavailableError(rmsg);
        // 记下「H3 不可用」;新记下的那一刻打一次总告警 —— 之后原流程直接走 legacy,不会再经过下面的回落分支
        if (planBlocked && markH3Unavailable(rmsg)) console.warn(`[Minimax] ⚠️ 当前套餐用不了 H3(只能按量付费),30 分钟内直接用 legacy 的 ${LEGACY_VIDEO_MODEL}。原始错误:${rmsg.slice(0, 120)}`);
        options?.onRefOutcome?.({ status: 'ignored', reason: planBlocked
          ? '参考视频只能走 MiniMax H3(只能按量付费),当前账号用不了;本镜按原流程出片'
          : `H3 参考生视频失败(${rmsg.slice(0, 120)});本镜去掉参考视频按原流程重出` });
        return await this.generateVideo(imageUrl, prompt, { ...options, referenceVideoUrl: undefined, onRefOutcome: undefined, _retryCount: undefined });
      }
      if (isSensitiveContentError(error) && retryCount === 0) {
        console.warn('[Minimax] video sensitive content caught — retrying sanitized');
        return await this.generateVideo(imageUrl, prompt, { ...options, _retryCount: 1 });
      }
      // v7.0.2: 标准版日额度用尽 (2/天) → 自动路由到 Fast 版 (768P/6s, 独立 2/天 额度).
      // 覆盖 base_resp 业务错误 (如 2056 usage limit) 与 HTTP 层配额错误两种来源.
      const emsg = error instanceof Error ? error.message : String(error);
      // v12.402:**套餐不支持该模型** → 回落到 legacy 并大声记日志。
      // 与「额度用尽」严格区分:额度用尽换模型没用(要换 Fast 那条独立额度),
      // 套餐不支持换模型才有用。默认已翻到官方推荐的 H3,但账号不一定开通 ——
      // 历史上 I2V-01 就报过 2061 "your current token plan not support model"。
      // **不静默替换**:静默替换会让人以为自己在用 H3,而实际不是。
      if (!options?._forceModel && isModelUnavailableError(emsg)) {
        const attempted = defaultVideoModel();
        if (attempted !== LEGACY_VIDEO_MODEL) {
          // v12.448:记下来,之后 30 分钟内直接走 legacy(不再每镜白打一次 H3)。大声告警只在新记下时打一次,
          // 其余(并发的几镜同时撞到)打一行普通日志 —— 仍不静默:每次都看得见「这次用的不是 H3」。
          if (!markH3Unavailable(emsg)) console.log(`[Minimax] H3 仍不可用(套餐不支持),本次回落 ${LEGACY_VIDEO_MODEL}`);
          else console.warn(
            `[Minimax] ⚠️ 当前套餐用不了 ${attempted} —— 本次回落到 legacy 的 ${LEGACY_VIDEO_MODEL}。` +
            `注意 2.3 系列已被官方降为 legacy,随时可能像 Music API 那样被无预告停掉;` +
            // v12.446:原文案让人「去控制台开通 H3」—— 但 Token Plan(订阅)与积分**都开不了 H3**,
            // 官方文档写明 H3 只走按量付费。照原文案去找会白找一圈。
            `H3 只支持按量付费(Token Plan 订阅与积分都不行):要用 H3 需换成按量付费的 key;` +
            `不打算用就设 MINIMAX_VIDEO_MODEL=${LEGACY_VIDEO_MODEL} 省掉这次必败的请求并消除本条告警。原始错误:${emsg.slice(0, 120)}`,
          );
          return await this.generateVideo(imageUrl, prompt, { ...options, _forceModel: LEGACY_VIDEO_MODEL });
        }
      }

      if (!options?._noFastFallback && isMinimaxVideoQuotaError(emsg)) {
        console.warn(`[Minimax] 标准版视频额度用尽 — 自动路由到 Fast 版 (独立额度): ${emsg.slice(0, 80)}`);
        try {
          return await this.generateVideoFast(prompt, { duration: options?.duration, firstFrameImage: imageUrl || undefined });
        } catch (fastErr) {
          console.warn('[Minimax] Fast 版兜底也失败:', fastErr instanceof Error ? fastErr.message : fastErr);
        }
      }
      console.error('[Minimax] Video generation error:', error);
      _trackMinimaxError(error, 'video', 'generateVideo');
      throw error;
    }
  }

  /**
   * ═══════════════════════════════════════════════════════
   * v2.12: Hailuo-2.3-Fast (768P) 兜底
   *
   * Hailuo-2.3-Fast 是 Minimax 的低质快速版,**额度独立计算**(与 Hailuo-2.3
   * 标准版不共享日额度)。当 Hailuo-2.3 / Veo / Kling 等主用引擎额度耗尽时,
   * orchestrator 会拿这个当 Pass-B 的最后一站,保证至少能产出可看的视频
   * 而不是直接降级到 Ken Burns 静帧。
   *
   * 模型名通过 MINIMAX_FAST_VIDEO_MODEL env 可改;不设默认走
   * 'MiniMax-Hailuo-2.3-Fast'(纯文生,不支持 first_frame)。
   * ═══════════════════════════════════════════════════════
   */
  async generateVideoFast(prompt: string, options?: { duration?: number; _retryCount?: number; firstFrameImage?: string }): Promise<string> {
    requireLiveEngine();
    if (!this.videoEndpointAvailable) {
      throw new Error(
        `Minimax video endpoint unavailable on baseURL "${this.baseURL}" — ` +
        `Fast model (Hailuo-2.3-Fast) skipped`
      );
    }

    const retryCount = options?._retryCount ?? 0;
    const effectivePrompt = retryCount === 0 ? prompt : sanitizePromptForMinimax(prompt);
    const model = process.env.MINIMAX_FAST_VIDEO_MODEL || 'MiniMax-Hailuo-2.3-Fast';

    try {
      console.log(`[Minimax-Fast] T2V ${model} (separate daily quota)`);
      console.log(`[Minimax-Fast] Prompt: ${effectivePrompt.slice(0, 100)}...`);

      const response = await fetchWithTimeout(`${this.baseURL}${videoCreatePath(model)}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          prompt: effectivePrompt,
          prompt_optimizer: true,
          // v12.148:平台已把 Hailuo-2.3-Fast 改为 i2v-only(纯文生报 2013 invalid params)
          // —— 有首帧必带;没有仍发纯文生(留给未来 t2v 模型,当前会诚实失败进下一档)。
          ...(options?.firstFrameImage ? { first_frame_image: options.firstFrameImage } : {}),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(`Minimax-Fast API error (${response.status}): ${JSON.stringify(data).slice(0, 200)}`);
      }
      if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
        const code = data.base_resp.status_code;
        const msg = data.base_resp.status_msg || 'unknown';
        // 1026 敏感词 — 自动重试一次净化版
        if (code === 1026 && retryCount === 0) {
          console.warn('[Minimax-Fast] 1026 sensitive content — retrying sanitized');
          return await nestedAttempt(() => this.generateVideoFast(prompt, { ...options, _retryCount: 1 }));
        }
        // 1008 余额不足 — 直接抛,让 orchestrator 进 Ken Burns 兜底
        throw new Error(`Minimax-Fast error (${code}): ${msg}`);
      }
      const taskId = data.task_id;
      if (!taskId) throw new Error(`Minimax-Fast: no task_id`);
      console.log(`[Minimax-Fast] Task created: ${taskId}`);
      return await this.pollResult(taskId, undefined, apiVersionFor(model));
    } catch (error) {
      // 与 generateVideo 同一个坑:上面净化重试那次自己失败了,这里不能再发第三次(对抗复查第三轮挖出)
      if (isNestedDone(error)) throw error;
      if (isSensitiveContentError(error) && retryCount === 0) {
        return await this.generateVideoFast(prompt, { ...options, _retryCount: 1 });
      }
      console.error('[Minimax-Fast] generation error:', error);
      _trackMinimaxError(error, 'Hailuo-2.3-Fast', 'generateVideoFast');
      throw error;
    }
  }

  /**
   * ═══════════════════════════════════════════════════════
   * S2V-01 角色一致性视频生成（Subject-to-Video）
   *
   * 业界最佳实践："首帧锚定 + 角色参考" 双保险模式
   * - subject_reference: 角色参考图 → 锁定面部/服装/体型
   * - first_frame_image: 场景参考图 → 锁定构图/背景/氛围
   *
   * API: https://platform.minimax.io/docs/api-reference/video-generation-s2v
   * ═══════════════════════════════════════════════════════
   */
  async generateVideoS2V(prompt: string, characterRefUrl: string, options?: {
    firstFrameImage?: string;
    duration?: number;
    /**
     * v2.8 (Seedance 2.0 同款): 多主体参考 — 每个角色一个条目,锁定
     * 面部/服装/体型。如果传了此字段,会覆盖 characterRefUrl。
     * S2V-01 API 支持 subject_reference[] 数组,每个条目是一个独立
     * 主体(角色/道具/生物等),最大 3 个条目。
     */
    subjectReferences?: Array<{ type?: string; imageUrl: string; name?: string }>;
    /** 可选:额外的参考图(非主体类,如场景/风格样图),放到 reference_images */
    referenceImages?: string[];
  }): Promise<string> {
    requireLiveEngine();
    if (!this.videoEndpointAvailable) {
      throw new Error(
        `Minimax S2V endpoint unavailable on baseURL "${this.baseURL}", skipping`
      );
    }

    // 站内 serve-file 地址对方打不开(原来原样发过去,整个 S2V 必然失败、退回没有角色参考的模式)→ 转成内嵌图
    const firstFrame = toEngineImage(options?.firstFrameImage);
    const hasFirstFrame = !!firstFrame;

    // 构建 subject_reference 数组:
    //   1) 如果传了 options.subjectReferences,优先使用
    //   2) 否则退回单角色模式,用 characterRefUrl
    // v12.9.0 一致性优化(官方实测):S2V-01「尚未为多主体优化」(not yet optimized for
    // multi-subject scenarios),传 2 个 subject 会让两个角色身份都不稳。默认只锁**首个(主)角色**
    // —— 锁好一个 > 两个都飘。需要时 MINIMAX_S2V_MAX_SUBJECTS=2 试多主体。
    const maxSubjects = miniMaxSubjectLimit();
    const subjectList = (options?.subjectReferences || [])
      .map((s) => ({ ...s, imageUrl: toEngineImage(s?.imageUrl) || '' }))
      .filter((s) => s.imageUrl)
      .slice(0, maxSubjects);
    const single = toEngineImage(characterRefUrl);

    const subjectReferenceArray = subjectList.length > 0
      ? subjectList.map((s) => ({
          type: s.type || 'character',
          image: [s.imageUrl],
        }))
      : single
        ? [{ type: 'character', image: [single] }]
        : [];

    if (subjectReferenceArray.length === 0) {
      throw new Error('Minimax S2V: 至少需要一张有效的角色参考图');
    }

    // v12.9.0:S2V 模式末尾固定一句「身份/服装锚点」—— 官方建议用 consistent/unchanged 明确告诉模型
    // 跨帧不要变形人脸/发型/服装(prompt_optimizer 关了才会被字面执行)。
    const S2V_IDENTITY_ANCHOR = ' Keep the character’s facial features, hairstyle, and outfit strictly consistent and unchanged throughout.';
    const anchoredPrompt = prompt.includes('strictly consistent') ? prompt : `${prompt.trimEnd()}${S2V_IDENTITY_ANCHOR}`;

    const S2V_MODEL = 'S2V-01';
    const body: Record<string, any> = {
      model: S2V_MODEL,
      prompt: anchoredPrompt,
      // v12.9.0 一致性优化(官方实测):prompt_optimizer=true 会「改写」prompt,把锁材质/服装的
      // 锚点句改掉 → 跨镜服装/外观漂移(头号一致性杀手)。结构化 prompt 必须关。可 env 覆盖。
      prompt_optimizer: process.env.MINIMAX_PROMPT_OPTIMIZER === '1',
      subject_reference: subjectReferenceArray,
    };

    // v12.48 修:S2V-01 与 first_frame_image 互斥(API 报错)—— 绝不给 S2V body 传
    // first_frame_image。首帧图改进 reference_images(见 buildS2VRefImages),身份靠 subject_reference。
    const refPool = buildS2VRefImages(firstFrame || undefined, (options?.referenceImages || []).map((u) => toEngineImage(u) || '').filter(Boolean));
    if (refPool.length > 0) {
      body.reference_images = refPool;
    }

    console.log(`[Minimax-S2V] 多主体一致性视频生成`);
    console.log(`[Minimax-S2V] Subjects: ${subjectReferenceArray.length} (${subjectList.map((s) => s.name || s.type || '?').join(', ') || 'single'})`);
    console.log(`[Minimax-S2V] FirstFrame: ${hasFirstFrame ? 'YES' : 'NO'}`);
    console.log(`[Minimax-S2V] ExtraRefs: ${body.reference_images?.length || 0}`);
    console.log(`[Minimax-S2V] Prompt: ${prompt.slice(0, 100)}...`);

    const response = await fetchWithTimeout(`${this.baseURL}${videoCreatePath(S2V_MODEL)}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(`Minimax S2V API error (${response.status}): ${JSON.stringify(data)}`);
    }

    // 检查 base_resp 错误（如 status_code 2061 = plan not support model）
    if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
      throw new Error(`Minimax S2V error (${data.base_resp.status_code}): ${data.base_resp.status_msg || 'unknown'}`);
    }

    const taskId = data.task_id;
    if (!taskId) {
      if (data.base_resp?.status_code === 1008) {
        throw new Error('Minimax账户余额不足');
      }
      throw new Error(`Minimax S2V: no task_id: ${JSON.stringify(data)}`);
    }

    console.log(`[Minimax-S2V] Task created: ${taskId}`);
    return await this.pollResult(taskId, undefined, apiVersionFor(S2V_MODEL));
  }

  // 轮询结果
  // v12.105.0:上限 env 可配(MINIMAX_VIDEO_POLL_TIMEOUT_MS,默认 10min)。实测坑:Hailuo 队列
  // 慢时段任务实际在跑,5min(60×5s)就放弃 = 任务费照扣却丢镜,还连累整片掉兜底。
  private async pollResult(taskId: string, maxAttempts?: number, version: MinimaxApiVersion = 'v1'): Promise<string> {
    const timeoutMs = Number(process.env.MINIMAX_VIDEO_POLL_TIMEOUT_MS) || 10 * 60_000;
    const attempts = maxAttempts ?? Math.max(12, Math.round(timeoutMs / 5000));
    for (let i = 0; i < attempts; i++) {
      await this.sleep(5000);

      const response = await fetchWithTimeout(`${this.baseURL}${pollPath(version, taskId)}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Minimax query error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      // v12.402:状态字面量两版完全不同(v1 'Success'/'Fail' vs V2 'succeeded'/'failed'/'cancelled'),
      // 取片方式也不同(v1 可能只给 file_id 要再换一次,V2 直接给 content.url)。全部由单点模块判定。
      const poll = parsePollResponse(version, data);

      console.log(`[Minimax] Poll #${i + 1} (${version}): status=${poll.rawStatus || 'unknown'}`);

      if (poll.state === 'success') {
        if (poll.videoUrl) return poll.videoUrl;
        if (poll.fileId) return await this.getFileUrl(poll.fileId);
        throw new Error(`Minimax: success but no video URL in response: ${JSON.stringify(data).slice(0, 300)}`);
      }

      if (poll.state === 'failed') {
        throw new Error(`Minimax video generation failed: ${poll.error || 'unknown'}`);
      }

      // pending(v1 Processing/Queueing · V2 queued/running)— 继续等待
    }

    const mins = Math.round(((Number(process.env.MINIMAX_VIDEO_POLL_TIMEOUT_MS) || 10 * 60_000)) / 60000);
    throw new Error(`Minimax video generation timeout (${mins} min, task=${taskId} 仍可能在跑 — 可调 MINIMAX_VIDEO_POLL_TIMEOUT_MS)`);
  }

  // 通过 file_id 获取文件下载 URL
  private async getFileUrl(fileId: string): Promise<string> {
    const response = await fetchWithTimeout(`${this.baseURL}/v1/files/retrieve?file_id=${fileId}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
      },
    });

    if (!response.ok) {
      throw new Error(`Minimax file retrieve error: ${response.status}`);
    }

    const data = await response.json();
    const downloadUrl = data.file?.download_url || data.download_url;
    if (!downloadUrl) {
      throw new Error(`Minimax: no download_url for file ${fileId}`);
    }
    return downloadUrl;
  }

  // 生成图片（文生图）
  async generateImage(prompt: string, options?: {
    aspectRatio?: string;
    /** 内部重试用,勿传 */
    _retryCount?: number;
  }): Promise<string> {
    requireLiveEngine();
    // 快速失败：聚合网关上 Minimax 图片路径不存在，直接抛错让 orchestrator 跳到下一引擎
    if (!this.imageEndpointAvailable) {
      throw new Error(
        `Minimax image endpoint unavailable on baseURL "${this.baseURL}" — ` +
        `gateway does not expose /v1/image_generation, skipping`
      );
    }

    const retryCount = options?._retryCount ?? 0;
    // 第 1 次尝试用原始 prompt；后续重试自动净化
    let effectivePrompt = retryCount === 0 ? prompt : sanitizePromptForMinimax(prompt);

    // v2.18.6: Minimax image-01 硬限制 prompt < 1500 字符. 我们的 character / scene
    // prompt 把 McKee 6 维特征 + 视觉锚点 + 服装 + 风格关键词全堆进去, 经常 > 1500 →
    // 上游 2013 报错 → 角色图直接没生成. 这里硬截到 1400 (留 100 字 buffer 给 prompt_optimizer).
    const MAX_PROMPT_LEN = 1400;
    if (effectivePrompt.length > MAX_PROMPT_LEN) {
      const original = effectivePrompt.length;
      effectivePrompt = effectivePrompt.slice(0, MAX_PROMPT_LEN);
      // 尝试切在最近一个标点处, 避免截在词中间
      const cutAt = Math.max(
        effectivePrompt.lastIndexOf('. '),
        effectivePrompt.lastIndexOf(', '),
        effectivePrompt.lastIndexOf('; '),
      );
      if (cutAt > MAX_PROMPT_LEN * 0.7) effectivePrompt = effectivePrompt.slice(0, cutAt);
      console.warn(`[Minimax] prompt too long (${original}>${MAX_PROMPT_LEN}), truncated to ${effectivePrompt.length}`);
    }

    try {
      console.log(`[Minimax] Generating image ${retryCount > 0 ? '(sanitized retry) ' : ''}with prompt (${effectivePrompt.length}chars): ${effectivePrompt.slice(0, 100)}...`);

      const body: Record<string, any> = {
        model: 'image-01',
        prompt: effectivePrompt,
        prompt_optimizer: true,
      };

      // 设置宽高比
      if (options?.aspectRatio) {
        const ratioMap: Record<string, { width: number; height: number }> = {
          '1:1': { width: 1024, height: 1024 },
          '16:9': { width: 1344, height: 768 },
          '9:16': { width: 768, height: 1344 },
          '4:3': { width: 1152, height: 896 },
          '3:4': { width: 896, height: 1152 },
        };
        const size = ratioMap[options.aspectRatio] || ratioMap['1:1'];
        body.width = size.width;
        body.height = size.height;
      }

      const response = await fetchWithTimeout(`${this.baseURL}/v1/image_generation`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }, 120_000); // image-01 复杂 prompt 可能需要 60-90 秒

      const data = await response.json();

      if (!response.ok) {
        throw new Error(`Minimax API error (${response.status}): ${JSON.stringify(data)}`);
      }

      // 检查 base_resp 业务错误（HTTP 200 但含敏感词等）
      if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
        const code = data.base_resp.status_code;
        const msg = data.base_resp.status_msg || 'unknown';
        const err = new Error(`Minimax image-01 error (${code}): ${msg}`);
        // 1026 敏感词 — 用净化后的 prompt 自动重试一次
        if (code === 1026 && retryCount === 0) {
          console.warn('[Minimax] 1026 sensitive content — retrying with sanitized prompt');
          return await this.generateImage(prompt, { ...options, _retryCount: 1 });
        }
        throw err;
      }

      // 检查是否直接返回了图片URL（新版API）
      if (data.data?.image_urls && Array.isArray(data.data.image_urls) && data.data.image_urls.length > 0) {
        console.log(`[Minimax] Image generated directly: ${data.data.image_urls[0]}`);
        return data.data.image_urls[0];
      }

      // 旧版API：需要轮询
      const taskId = data.task_id;
      if (!taskId) {
        // v12.360:MiniMax 有一种**假成功**:HTTP 200 + `base_resp.status_code: 0`(success)
        // + `metadata.failed_count: 1 / success_count: 0`,却不给 task_id。
        // 实测那是**内容过滤静默拒绝** —— 触发的角色描述里有「无实体服饰,身体由数据流光纹缠绕」。
        // 原来一律报「no task_id in response」+ 整个 JSON,看的人无从判断该改 prompt 还是重试。
        const meta = (data as { metadata?: { failed_count?: string | number; success_count?: string | number } }).metadata;
        const failed = Number(meta?.failed_count || 0);
        const succeeded = Number(meta?.success_count || 0);
        if (failed > 0 && succeeded === 0) {
          throw new Error(
            'Minimax 内容过滤静默拒绝(接口报 success 但 failed_count=' + failed + '、无 task_id)——' +
            '通常是 prompt 里有被判敏感的措辞(如「无实体服饰」「裸」等),改写该处描述后重试',
          );
        }
        throw new Error(`Minimax: no task_id in response: ${JSON.stringify(data)}`);
      }

      console.log(`[Minimax] Image task created: ${taskId}`);

      // 轮询结果
      const imageUrl = await this.pollImageResult(taskId);
      return imageUrl;
    } catch (error) {
      // 1026 也可能从其他抛出路径冒出来 — 统一兜底一次
      if (isSensitiveContentError(error) && retryCount === 0) {
        console.warn('[Minimax] sensitive content caught on throw — retrying sanitized');
        return await this.generateImage(prompt, { ...options, _retryCount: 1 });
      }
      console.error('[Minimax] Image generation error:', error);
      _trackMinimaxError(error, 'image-01', 'generateImage');
      throw error;
    }
  }

  /** image-01 accepts one character image. Preserve the caller's identity-first order. */
  async generateImageWithRefs(prompt: string, refs: string[], options?: {
    aspectRatio?: string;
    _retryCount?: number;
  }): Promise<string> {
    requireLiveEngine();
    if (!this.imageEndpointAvailable) {
      throw new Error(`Minimax image endpoint unavailable on baseURL "${this.baseURL}"`);
    }
    // v12.463:也收内联图(本地存储下的草图)—— 官方:image_file「支持公网 URL 或 Base64 编码的 Data URL」,< 10MB
    // image-01 accepts exactly one subject_reference; callers put character identity first.
    const validRefs = refsForEngine(refs, 'minimax-multi').slice(0, 1);
    if (validRefs.length === 0) {
      // 没有效 refs — 直接降级到普通 generateImage, 不浪费一个 multi-ref 请求
      return this.generateImage(prompt, options);
    }

    const retryCount = options?._retryCount ?? 0;
    let effectivePrompt = retryCount === 0 ? prompt : sanitizePromptForMinimax(prompt);
    const MAX_PROMPT_LEN = 1400;
    if (effectivePrompt.length > MAX_PROMPT_LEN) {
      effectivePrompt = effectivePrompt.slice(0, MAX_PROMPT_LEN);
      const cutAt = Math.max(
        effectivePrompt.lastIndexOf('. '),
        effectivePrompt.lastIndexOf(', '),
        effectivePrompt.lastIndexOf('; '),
      );
      if (cutAt > MAX_PROMPT_LEN * 0.7) effectivePrompt = effectivePrompt.slice(0, cutAt);
    }

    try {
      // v12.465:image_file 是**字符串**(官方示例 `"image_file": "https://…"`)。v2.20 起这里一直传数组 →
      // 每次都是 2013「传入参数异常」,带参考图的 MiniMax 出图从没成功过、静默退到下一个引擎(真调撞到)
      const subjectArr = validRefs.map((url) => ({ type: 'character', image_file: url }));
      const body: Record<string, any> = {
        model: 'image-01',
        prompt: effectivePrompt,
        prompt_optimizer: true,
        subject_reference: subjectArr,
      };
      if (options?.aspectRatio) {
        const ratioMap: Record<string, { width: number; height: number }> = {
          '1:1': { width: 1024, height: 1024 },
          '16:9': { width: 1344, height: 768 },
          '9:16': { width: 768, height: 1344 },
          '4:3': { width: 1152, height: 896 },
          '3:4': { width: 896, height: 1152 },
        };
        const size = ratioMap[options.aspectRatio] || ratioMap['1:1'];
        body.width = size.width;
        body.height = size.height;
      }

      console.log(`[Minimax-multi] generating with ${validRefs.length} subject refs, prompt ${effectivePrompt.length}chars`);
      const response = await fetchWithTimeout(`${this.baseURL}/v1/image_generation`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }, 120_000);

      const data = await response.json();
      if (!response.ok) {
        throw new Error(`Minimax multi-ref API error (${response.status}): ${JSON.stringify(data).slice(0, 200)}`);
      }
      if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
        const code = data.base_resp.status_code;
        const msg = data.base_resp.status_msg || 'unknown';
        if (code === 1026 && retryCount === 0) {
          console.warn('[Minimax-multi] 1026 sensitive content — sanitized retry');
          return await this.generateImageWithRefs(prompt, refs, { ...options, _retryCount: 1 });
        }
        throw new Error(`Minimax multi-ref (${code}): ${msg}`);
      }

      // 直接返 url 模式
      if (data.data?.image_urls && Array.isArray(data.data.image_urls) && data.data.image_urls.length > 0) {
        console.log(`[Minimax-multi] ✅ ${data.data.image_urls[0]}`);
        return data.data.image_urls[0];
      }
      // 异步 task_id 模式
      const taskId = data.data?.task_id || data.task_id;
      if (taskId) {
        return await this.pollImageResult(taskId);
      }
      throw new Error(`Minimax multi-ref: no url or task_id in response`);
    } catch (error) {
      console.warn(`[Minimax-multi] failed, caller should fallback:`, error instanceof Error ? error.message : error);
      _trackMinimaxError(error, 'image-01', 'generateImageWithRefs');
      throw error;
    }
  }

  // 轮询图片生成结果
  private async pollImageResult(taskId: string, maxAttempts = 60): Promise<string> {
    for (let i = 0; i < maxAttempts; i++) {
      await this.sleep(3000);

      const response = await fetchWithTimeout(`${this.baseURL}/v1/query/image_generation?task_id=${taskId}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Minimax query error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      const status = data.status;
      const fileId = data.file_id;

      console.log(`[Minimax] Image poll #${i + 1}: status=${status}, file_id=${fileId || 'none'}`);

      if (status === 'Success' || status === 'success') {
        // 检查各种可能的URL字段
        if (data.image_url) return data.image_url;
        if (data.output?.image_url) return data.output.image_url;
        if (data.result?.image_url) return data.result.image_url;

        if (fileId) {
          return await this.getFileUrl(fileId);
        }

        throw new Error(`Minimax: success but no image URL in response: ${JSON.stringify(data).slice(0, 300)}`);
      }

      if (/^fail(ed)?$/i.test(status || '')) { // v12.122:实测网关返回 'Fail'(无 -ed),旧 ===Failed 永不命中
        throw new Error(`Minimax image generation failed: ${data.error || data.base_resp?.status_msg || 'unknown'}`);
      }
    }

    throw new Error('Minimax image generation timeout (3 min)');
  }

  // 生成配乐/音乐
  async generateMusic(prompt: string, options?: {
    duration?: number;
    style?: string;
  }): Promise<string> {
    requireLiveEngine();
    try {
      const musicPrompt = options?.style
        ? `${options.style} style background music: ${prompt}`
        : `cinematic background music: ${prompt}`;

      console.log(`[Minimax] Generating music: ${musicPrompt.slice(0, 100)}...`);

      const body: Record<string, any> = {
        model: 'music-2.6',
        prompt: musicPrompt,
        lyrics: '##\n[Music]\n##', // music-2.6 需要 lyrics 字段，纯音乐用占位符
        audio_setting: {
          sample_rate: 44100,
          bitrate: 256000,
          format: 'mp3',
        },
        ...(options?.duration && { duration: Math.min(options.duration, 120) }),
      };

      const response = await fetchWithTimeout(`${this.baseURL}/v1/music_generation`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }, 180_000); // 音乐生成通常 60-120s

      const data = await response.json();

      if (!response.ok) {
        throw new Error(`Minimax Music API error (${response.status}): ${JSON.stringify(data)}`);
      }

      // base_resp 业务错误
      if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
        throw new Error(`Minimax Music error (${data.base_resp.status_code}): ${data.base_resp.status_msg || 'unknown'}`);
      }

      // ═══ Minimax music_generation 同步响应 ═══
      // 同 T2A:data.data.audio 是 hex 字符串
      const audioField = data.data?.audio;
      if (typeof audioField === 'string' && audioField.length > 100 && /^[0-9a-fA-F]+$/.test(audioField.slice(0, 64))) {
        const url = persistHexAudioToFile(audioField, 'mp3');
        console.log(`[Minimax] Music saved hex audio → ${url}`);
        return url;
      }

      // 直接返回音频URL
      if (data.data?.audio_url) {
        console.log(`[Minimax] Music generated directly`);
        return data.data.audio_url;
      }
      if (data.audio_url) {
        return data.audio_url;
      }

      // 异步模式：需要轮询
      const taskId = data.task_id;
      if (!taskId) {
        // v12.139(用户实测抓获):严禁再用 speech-02 念 prompt 冒充 BGM ——
        // TTS 没有环境音能力,产出=男声朗读 prompt,与旁白叠成「重叠人声」。
        // 直接抛错,上游(orchestrator)落「无 BGM + audioWarnings」诚实降级,成片干净。
        throw new Error(`Minimax music 生成未返回音频/任务ID: ${JSON.stringify(data).slice(0, 160)}`);
      }

      console.log(`[Minimax] Music task created: ${taskId}`);
      return await this.pollMusicResult(taskId);
    } catch (error) {
      console.error('[Minimax] Music generation error:', error);
      _trackMinimaxError(error, 'music-2.6', 'generateMusic');
      // v12.139:不再回退「TTS 念 prompt」——那不是音乐是念稿(用户实测重叠人声根因)。
      throw error;
    }
  }

  // 轮询音乐生成结果
  private async pollMusicResult(taskId: string, maxAttempts = 60): Promise<string> {
    for (let i = 0; i < maxAttempts; i++) {
      await this.sleep(3000);

      const response = await fetchWithTimeout(`${this.baseURL}/v1/query/music_generation?task_id=${taskId}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Minimax music query error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      const status = data.status;

      console.log(`[Minimax] Music poll #${i + 1}: status=${status}`);

      if (status === 'Success' || status === 'success') {
        // hex 音频
        const audioField = data.data?.audio || data.audio;
        if (typeof audioField === 'string' && audioField.length > 100 && /^[0-9a-fA-F]+$/.test(audioField.slice(0, 64))) {
          return persistHexAudioToFile(audioField, 'mp3');
        }
        const audioUrl = data.audio_url || data.data?.audio_url || data.output?.audio_url;
        if (audioUrl) return audioUrl;
        if (data.file_id) return await this.getFileUrl(data.file_id);
        throw new Error(`Minimax: music success but no audio URL`);
      }

      if (/^fail(ed)?$/i.test(status || '')) { // v12.122:实测网关返回 'Fail'(无 -ed),旧 ===Failed 永不命中
        throw new Error(`Minimax music generation failed: ${data.error || 'unknown'}`);
      }
    }
    throw new Error('Minimax music generation timeout (3 min)');
  }

  // 使用语音合成API作为配乐后备方案
  // ═══ AI 配音（TTS 语音合成）═══
  // 使用 MiniMax Speech-02 模型生成角色配音/旁白
  async generateSpeech(text: string, options?: {
    voiceId?: string;    // 音色ID: 参见 MiniMax 文档
    speed?: number;      // 语速 0.5~2.0，默认1.0
    vol?: number;        // 音量 0~1，默认0.8
    pitch?: number;      // 音调 -12~12，默认0
    emotion?: string;    // 情绪关键词（用于自动选择合适的音色）
    gender?: 'male' | 'female';  // 性别偏好
  }): Promise<string> {
    requireLiveEngine();
    try {
      // 根据情绪和性别自动选择音色
      const voiceId = options?.voiceId || this.selectVoiceByEmotion(
        options?.emotion || '平静',
        options?.gender || 'male'
      );

      console.log(`[Minimax] TTS: voice=${voiceId}, text="${text.slice(0, 50)}..."`);

      const body = {
        model: process.env.MINIMAX_TTS_MODEL || DEFAULT_MINIMAX_TTS_MODEL, // v12.211:升情感版
        text: text,
        stream: false,
        voice_setting: {
          voice_id: voiceId,
          speed: options?.speed ?? 1.0,
          vol: options?.vol ?? 0.8,
          pitch: options?.pitch ?? 0,
          ...(options?.emotion && { emotion: _resolveEmotion(options.emotion) }), // v12.211 中文情绪→枚举 / v12.363 记录判不出的
        },
        audio_setting: {
          sample_rate: 32000,
          bitrate: 128000,
          format: 'mp3',
          channel: 1,
        },
      };

      const response = await fetchWithTimeout(`${this.baseURL}/v1/t2a_v2`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }, 60_000);

      const data = await response.json();
      if (!response.ok) {
        throw new Error(`Minimax TTS error (${response.status}): ${JSON.stringify(data)}`);
      }

      // base_resp 业务错误（HTTP 200 但失败）
      if (data.base_resp?.status_code && data.base_resp.status_code !== 0) {
        throw new Error(`Minimax TTS error (${data.base_resp.status_code}): ${data.base_resp.status_msg || 'unknown'}`);
      }

      // ═══ Minimax 官方 T2A v2 非流式响应 ═══
      // 格式:{ data: { audio: "<HEX_STRING>", status: 2 }, extra_info: {...}, trace_id: "..." }
      // audio 字段是 **十六进制编码的 MP3 字节**,不是 base64、也不是 URL
      const audioField = data.data?.audio;
      if (typeof audioField === 'string' && audioField.length > 100) {
        // 快速判定是否像 hex(偶数长度,仅 0-9a-f)
        if (/^[0-9a-fA-F]+$/.test(audioField.slice(0, 64))) {
          const url = persistHexAudioToFile(audioField, 'mp3');
          console.log(`[Minimax] TTS saved hex audio → ${url}`);
          return url;
        }
      }

      // 兼容其他可能的格式:直接 URL
      const audioUrl = data.data?.audio?.audio_url || data.audio_url || data.data?.audio_url;
      if (audioUrl) return audioUrl;

      // base64 data
      if (data.data?.audio?.data) {
        return `data:audio/mp3;base64,${data.data.audio.data}`;
      }

      // 异步任务
      if (data.task_id) {
        return await this.pollTTSResult(data.task_id);
      }

      throw new Error(`Minimax TTS: no audio in response: ${JSON.stringify(data).slice(0, 300)}`);
    } catch (error) {
      console.error('[Minimax] TTS error:', error);
      _trackMinimaxError(error, 'speech-02-hd', 'generateSpeech');
      throw error;
    }
  }

  // 批量生成多段配音（用于角色对白）
  async generateSpeechBatch(items: Array<{
    text: string;
    character?: string;
    emotion?: string;
    gender?: 'male' | 'female';
  }>): Promise<Array<{ text: string; audioUrl: string }>> {
    requireLiveEngine();
    const results: Array<{ text: string; audioUrl: string }> = [];
    for (const item of items) {
      if (!item.text || item.text.trim().length === 0) continue;
      try {
        const audioUrl = await this.generateSpeech(item.text, {
          emotion: item.emotion,
          gender: item.gender,
        });
        results.push({ text: item.text, audioUrl });
      } catch (e) {
        console.error(`[Minimax] TTS batch item failed: "${item.text.slice(0, 30)}"`, e);
      }
    }
    return results;
  }

  // 根据情绪自动选择合适的音色
  private selectVoiceByEmotion(emotion: string, gender: 'male' | 'female'): string {
    // MiniMax 预置音色映射（根据情绪和性别选择最合适的音色）
    const maleVoices: Record<string, string> = {
      '默认': 'male-qn-qingse',
      '温暖': 'male-qn-qingse',
      '悲伤': 'male-qn-jingying',
      '愤怒': 'male-qn-badao',
      '紧张': 'male-qn-jingying',
      '搞笑': 'male-qn-qingse',
      '深沉': 'male-qn-jingying',
      '旁白': 'presenter_male',
    };
    const femaleVoices: Record<string, string> = {
      '默认': 'female-shaonv',
      '温暖': 'female-yujie',
      '悲伤': 'female-shaonv',
      '愤怒': 'female-yujie',
      '紧张': 'female-shaonv',
      '搞笑': 'female-shaonv',
      '深沉': 'female-yujie',
      '旁白': 'presenter_female',
    };

    const voiceMap = gender === 'female' ? femaleVoices : maleVoices;
    // 尝试匹配情绪关键词
    for (const [key, voice] of Object.entries(voiceMap)) {
      if (emotion.includes(key)) return voice;
    }
    return voiceMap['默认'];
  }

  // 轮询 TTS 异步结果
  private async pollTTSResult(taskId: string, maxAttempts = 30): Promise<string> {
    for (let i = 0; i < maxAttempts; i++) {
      await this.sleep(2000);
      const response = await fetchWithTimeout(`${this.baseURL}/v1/query/t2a?task_id=${taskId}`, {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${this.apiKey}` },
      });
      if (!response.ok) throw new Error(`TTS poll error: ${response.status}`);
      const data = await response.json();
      if (data.status === 'Success' || data.status === 'success') {
        const audioField = data.data?.audio || data.audio;
        if (typeof audioField === 'string' && audioField.length > 100 && /^[0-9a-fA-F]+$/.test(audioField.slice(0, 64))) {
          return persistHexAudioToFile(audioField, 'mp3');
        }
        const url = data.audio_url || data.data?.audio_url || data.data?.audio?.audio_url;
        if (url) return url;
        if (data.file_id) return await this.getFileUrl(data.file_id);
        throw new Error('TTS success but no audio URL');
      }
      if (/^fail(ed)?$/i.test(data.status || '')) { // v12.122:同上,兼容 Fail/Failed
        throw new Error(`TTS failed: ${data.error || 'unknown'}`);
      }
    }
    throw new Error('TTS timeout (60s)');
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
