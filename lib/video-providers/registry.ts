import { migrateAttempts } from '../video-migration';
import { SubmissionPending, type SubmissionScope } from '@/lib/video-submission';
import { stopOnHardBudget } from '@/lib/production-limit';
/**
 * v3.2 P2 — VideoProvider registry + dispatcher.
 *
 * 设计契约和 image-providers/registry.ts 一致, 差异只在 capability filter 更多.
 * 测试: tests/v3-2-video-provider-registry.test.ts.
 */

import type {
  VideoProvider,
  VideoGenerateInput,
  VideoGenerateResult,
  VideoSelectInput,
} from './types';
import { isProviderHealthy, markProviderDownIfFatal } from '../provider-health-cache';
import { toPlainPrompt } from '../midjourney-params';

const providers = new Map<string, VideoProvider>();

export function registerVideoProvider(p: VideoProvider): void {
  if (!p || !p.id || typeof p.generate !== 'function') {
    throw new Error('[VideoProviders] register: missing required fields (id / generate)');
  }
  if (typeof p.priority !== 'number') {
    throw new Error(`[VideoProviders] register("${p.id}"): priority must be number`);
  }
  if (typeof p.maxDurationSec !== 'number' || p.maxDurationSec <= 0) {
    throw new Error(`[VideoProviders] register("${p.id}"): maxDurationSec must be positive number`);
  }
  if (providers.has(p.id)) {
    console.warn(`[VideoProviders] overriding existing provider "${p.id}"`);
  }
  providers.set(p.id, p);
}

export function clearVideoProviders(): void {
  providers.clear();
}

export function listVideoProviders(): VideoProvider[] {
  return [...providers.values()].sort((a, b) => a.priority - b.priority);
}

export function getVideoProvider(id: string): VideoProvider | undefined {
  return providers.get(id);
}

/**
 * 按调度规则选 provider 链:
 *   1. available() === true
 *   2. 满足请求的 capability (I2V / T2V / FLF / S2V)
 *   3. maxDurationSec >= request durationSec (有传时)
 *   4. 不在 exclude 集合里
 *   5. 按 priority 升序排序
 *   6. 若 prefer 命中, 把它顶到第 1 位 (其他保持原相对顺序)
 */
export function selectProviders(input: VideoSelectInput): VideoProvider[] {
  const wantI2V = input.hasFirstFrame;
  const wantT2V = !input.hasFirstFrame;
  const wantFLF = input.hasLastFrame;
  const wantS2V = input.hasSubjectReference;
  const want = input.durationSec;

  let chain = listVideoProviders().filter((p) => {
    if (!p.available()) return false;
    if (!isProviderHealthy(p.id)) return false; // v12.8.0: 软熔断 —— 冷却中的 provider 跳过
    if (wantI2V && !p.supportsImage2Video) return false;
    if (wantT2V && !p.supportsText2Video) return false;
    if (wantFLF && !p.supportsLastFrame) return false;
    if (wantS2V && !p.supportsSubjectReference) return false;
    if (want != null && p.maxDurationSec < want) return false;
    if (input.exclude && input.exclude.has(p.id)) return false;
    if (input.inlineImages && (wantI2V || wantS2V || wantFLF) && !p.acceptsInlineImages) return false; // 内嵌图它收不了,选了等于没带图
    return true;
  });

  if (input.prefer) {
    const idx = chain.findIndex((p) => p.id === input.prefer);
    if (idx > 0) {
      const [hit] = chain.splice(idx, 1);
      chain = [hit, ...chain];
    }
  }
  return chain;
}

/**
 * v12.422 — 链为空时,**说清楚为什么空**。
 *
 * ## 病象:要 30s,拿到 10s,没人被告知
 * `selectProviders` 会把 `maxDurationSec < 请求时长` 的 provider 全部过滤掉。
 * 于是请求超过全链上限时,链是空的 → `dispatchVideoGenerate` 返回
 * `{ result: null, tried: [] }` —— **`tried` 是空数组**。
 * 上游 `plugin-chain-router` 把 `tried` 拼成原因,拼出来是空串,于是报
 * 「video plugin chain empty / all-failed: **no providers**」,
 * 然后 `runWithPlugin` 静默走 fallback,出一个 8–10s 的片子。
 *
 * 实测确认过:两个 provider(上限 10s / 20s)时请求 30s,链空、result=null、tried=[]。
 *
 * 结果就是:**剧本要 30s,成片是 10s,而决策日志上没有任何一行说时长被降过**。
 * 「no providers」这句话还把人往错的方向引 —— 听起来像没配 key 或者引擎都挂了,
 * 而真因是一个**静态可知**的事实:没有任何引擎支持这个时长。
 *
 * ## 这个函数只解释,不改变选择结果
 * 刻意不改 `selectProviders` 的签名 —— 它有 7 处调用方(含 6 个测试文件),
 * 改返回类型会波及一片,而这里要的只是「拿到空链后能问一句为什么」。
 */
export interface EmptyChainDiagnosis {
  /** 注册表里一共有几个 provider */
  registered: number;
  /** 通过 available() 的有几个 */
  availableCount: number;
  /** 若把时长这一条去掉,能选出几个 —— 大于 0 说明**时长就是唯一原因** */
  wouldMatchIgnoringDuration: number;
  /** 当前可用 provider 里最长能做多少秒(没有可用的则为 0) */
  maxAvailableDurationSec: number;
  /** 请求的时长 */
  requestedSec?: number;
  /** 直接可写进错误信息/决策日志的一句话 */
  reason: string;
}

export function diagnoseEmptyChain(input: VideoSelectInput): EmptyChainDiagnosis {
  const all = listVideoProviders();
  const avail = all.filter((p) => {
    try { return p.available(); } catch { return false; }
  });

  // 把「时长」这一条摘掉再选一次 —— 若这样就有了,那时长就是唯一原因
  const ignoringDuration = selectProviders({ ...input, durationSec: undefined });
  const maxAvail = avail.reduce((m, p) => Math.max(m, p.maxDurationSec), 0);
  const want = input.durationSec;

  let reason: string;
  if (all.length === 0) {
    reason = '注册表里一个 provider 都没有';
  } else if (avail.length === 0) {
    reason = `${all.length} 个 provider 都不可用(available() 为 false —— 通常是没配 key)`;
  } else if (ignoringDuration.length > 0 && want != null) {
    // 这才是本版要治的那一类:能力都在,只是没人做得了这么长
    const caps = avail
      .filter((p) => p.maxDurationSec < want)
      .map((p) => `${p.id} ${p.maxDurationSec}s`)
      .join(' · ');
    reason =
      `请求 ${want}s,但**没有任何可用引擎支持这么长**(当前最长 ${maxAvail}s)。` +
      `各引擎上限:${caps}。这不是「引擎都挂了」——能力都在,只是做不了这么长;` +
      `要么把这一镜的时长降到 ${maxAvail}s 以内,要么接一个支持更长的引擎。`;
  } else {
    reason = `${avail.length} 个可用 provider 都不满足本次请求的能力要求(I2V/T2V/首尾帧/多主体)`;
  }

  return {
    registered: all.length,
    availableCount: avail.length,
    wouldMatchIgnoringDuration: ignoringDuration.length,
    maxAvailableDurationSec: maxAvail,
    requestedSec: want,
    reason,
  };
}

/** dispatch 结果. result 为 null 表示链全 fail. tried 给完整失败日志便于 debug. */
export interface VideoDispatchResult {
  result: VideoGenerateResult | null;
  tried: Array<{ id: string; error: string }>;
}

/**
 * 顺序执行 selectProviders 选出的链, 第一个成功的拿来用.
 * 跨 provider fallback 只在 throw 时触发 — provider 自己返回的 result 必须 imageUrl 合法.
 *
 * 合法 videoUrl 必须以 "http" 或 "data:video" 开头. 任何其他形态 (包括 "<svg>"  / file:// /
 * 空字符串) 都判失败, 跳到下一 provider.
 */
/**
 * v12.63.0 视频瞬时错误判定(纯函数,可测)。
 * 瞬时(值得同 provider 重试一次):引擎侧偶发生成失败(如 `Minimax video-01 error`)、超时、
 * 网络抖动、5xx/过载。**非**瞬时(重试无意义,交给熔断/下家):401/403/402、余额/配额、参数错、
 * 内容审核拒绝、mutually exclusive 等 4xx 语义错误。
 */
export function isTransientVideoError(msg: string): boolean {
  const m = (msg || '').toLowerCase();
  if (/(^|\D)(401|403|402|400|429)(\D|$)/.test(m)) return false; // 鉴权/额度/限流 → 熔断/下家,重试无意义
  if (/invalid[_ ]api[_ ]key|unauthor|forbidden|余额不足|insufficient|quota|配额|exclusive|param|审核|sensitive|policy|no available channel|saturated/i.test(msg)) return false;
  return /video-01 error|minimax-fast error|timeout|timed out|econnreset|socket hang|fetch failed|network|(^|\D)(500|502|504)(\D|$)|internal error|server error/i.test(msg);
}

const VIDEO_TRANSIENT_RETRY_DELAY_MS = 3000;

const isInline = (u?: string) => typeof u === 'string' && u.startsWith('data:image/');

/** 首帧、尾帧或角色正面图是内嵌图 —— 这时只有声明了 acceptsInlineImages 的引擎能带着它出片 */
export function hasInlineImages(input: Pick<VideoGenerateInput, 'firstFrameUrl' | 'lastFrameUrl' | 'subjectReferences'>): boolean {
  return isInline(input.firstFrameUrl) || isInline(input.lastFrameUrl) || (input.subjectReferences || []).some((s) => isInline(s?.imageUrl));
}

/**
 * 交给不收内嵌图的引擎前,把内嵌图都拿掉:首帧 / 尾帧是内嵌的就不给,角色正面图是内嵌的那位整个不给,
 * 附带的内嵌参考图、角度图去掉。公网地址的照给。
 */
function stripInline(input: VideoGenerateInput): VideoGenerateInput {
  const subjects = input.subjectReferences
    ?.filter((s) => !isInline(s?.imageUrl))
    .map((s) => (s.refImageUrls ? { ...s, refImageUrls: s.refImageUrls.filter((u) => !isInline(u)) } : s));
  const refs = input.referenceImages?.filter((u) => !isInline(u));
  return {
    ...input,
    firstFrameUrl: isInline(input.firstFrameUrl) ? undefined : input.firstFrameUrl,
    lastFrameUrl: isInline(input.lastFrameUrl) ? undefined : input.lastFrameUrl,
    subjectReferences: subjects?.length ? subjects : undefined,
    referenceImages: refs?.length ? refs : undefined,
  };
}

export async function dispatchVideoGenerate(
  input: VideoGenerateInput,
  selection?: VideoSelectInput,
  beforeAttempt?: (provider: string) => void,
  scope?: SubmissionScope,
): Promise<VideoDispatchResult> {
  // 演示模式不可因偏好、输入限制或自定义插件优先级转到真实引擎。
  if (process.env.MOCK_ENGINES === '1') {
    const { demoVideo } = await import('../mock-providers');
    return { result: await demoVideo.generate(input), tried: [] };
  }
  const sel: VideoSelectInput = selection ?? {
    hasFirstFrame: !!input.firstFrameUrl,
    hasLastFrame: !!input.lastFrameUrl,
    hasSubjectReference: !!(input.subjectReferences && input.subjectReferences.length > 0),
    durationSec: input.durationSec,
    inlineImages: hasInlineImages(input),
  };
  const chain = migrateAttempts(selectProviders(sel), p => p.id, scope?.migration);

  const tried: VideoDispatchResult['tried'] = [];

  // v12.422:链为空时,`tried` 此前是**空数组** —— 上游据此拼出的原因是空串,
  // 最终报「no providers」。而真因往往是「没有引擎做得了这个时长」,
  // 那是个静态可知的事实,不该让人去猜。空链就把诊断塞进 tried,让它一路传到错误信息里。
  if (chain.length === 0 && !sel.inlineImages) {
    const d = diagnoseEmptyChain(sel);
    tried.push({ id: '(chain-empty)', error: d.reason });
    return { result: null, tried };
  }

  // v12.472:视频提示词常常就是分镜出图提示词(带 `--ar 16:9 --s 250 --no text …`),
  // 而视频引擎的画幅走 aspectRatio 字段 —— 竖屏项目发出去的正文却写着 16:9。
  // 与图像注册表同一处收口:只有声明认 MJ 语法的 provider 收原文,其余转纯文本。
  const plain = { ...input, prompt: toPlainPrompt(input.prompt) };
  const r1 = await runChain(chain, input, plain, tried, '', beforeAttempt, scope);
  if (r1 || !sel.inlineImages) return { result: r1, tried };

  // 首帧 / 角色图是内嵌图、收得下的都没出成(或一个都没有)→ 拿掉内嵌图(公网的照给),让收不了内嵌图的引擎再出一次,并标出来。
  // 与图像注册表 v12.397 的「丢掉参考图再试一轮」同理:有一条没带上这些图的片,好过这一镜没有;但必须说出来。
  const bare = stripInline(input);
  // 这一轮本来就是降级:只按首帧挑(有公网首帧要 I2V,没有要 T2V),不再要求尾帧 / 多主体 —— 剩下的公网角色图收得下的用,收不下的忽略
  const textOnly = migrateAttempts(selectProviders({ ...sel, hasFirstFrame: !!bare.firstFrameUrl, hasLastFrame: false, hasSubjectReference: false, inlineImages: false })
    .filter((p) => !chain.some((c) => c.id === p.id)), p => p.id, scope?.migration);
  if (!textOnly.length) {
    if (!chain.length) tried.push({ id: '(chain-empty)', error: `首帧 / 角色图存在本机(内嵌图),能带着它们出片的引擎一个都没有(要声明 acceptsInlineImages);${diagnoseEmptyChain({ ...sel, inlineImages: false }).reason}` });
    return { result: null, tried };
  }
  const r2 = await runChain(textOnly, bare, { ...bare, prompt: plain.prompt }, tried, '(no-frame)', beforeAttempt, scope);
  if (r2) console.warn(`[VideoDispatch] 能收内嵌图的引擎都没出成,${r2.provider} 没带本机的分镜图 / 角色图出了这一条(它收不了内嵌图)`);
  return { result: r2 ? { ...r2, framesIgnored: true } : null, tried };
}

/** 按链顺序试,第一个成功的返回;失败都记进 tried。suffix 给「不带图那一轮」的记录加标记 */
async function runChain(
  chain: VideoProvider[], input: VideoGenerateInput, plain: VideoGenerateInput, tried: VideoDispatchResult['tried'], suffix = '',
  beforeAttempt?: (provider: string) => void,
  scope?: SubmissionScope,
): Promise<VideoGenerateResult | null> {
  for (const p of chain) {
    // v12.63.0:瞬时错误(引擎偶发生成失败/超时/网络/5xx)同 provider 重试 1 次(3s 后)——
    // 此前一败即跳下家甚至掉光,Minimax video-01 error 这类偶发把 10 分镜拖成 3 成片。
    // 非瞬时(鉴权/额度/限流/参数/审核)不重试,交给熔断 + 下家。
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        beforeAttempt?.(p.id);
        const given = p.acceptsMjParams ? input : plain;
        const generate = () => p.generate(p.acceptsInlineImages ? given : stripInline(given));
        const r = scope ? await (await import('../repos/video-submission-repo')).submitVideoOnce(scope,p.id,attempt,generate) : await generate();
        if (!r || !r.videoUrl) {
          tried.push({ id: p.id + suffix, error: 'empty result' });
          break; // 空结果非瞬时语义,跳下家
        }
        const ok = r.videoUrl.startsWith('http') || r.videoUrl.startsWith('data:video');
        if (!ok) {
          tried.push({ id: p.id + suffix, error: `invalid videoUrl: ${r.videoUrl.slice(0, 40)}` });
          break;
        }
        return r;
      } catch (e) {
        if(e instanceof SubmissionPending) throw e;
        stopOnHardBudget(e);
        const _msg = e instanceof Error ? e.message : String(e);
        tried.push({ id: p.id + suffix, error: _msg });
        if (attempt === 0 && isTransientVideoError(_msg)) {
          console.log(`[VideoDispatch] ${p.id} 瞬时错误,3s 后同引擎重试一次: ${_msg.slice(0, 80)}`);
          await new Promise((res) => setTimeout(res, VIDEO_TRANSIENT_RETRY_DELAY_MS));
          continue;
        }
        markProviderDownIfFatal(p.id, _msg); // v12.8.0: auth/配额/饱和 → 熔断冷却
        break;
      }
    }
  }
  return null;
}

/**
 * 扫一个目录, 把每个 .ts/.mjs/.js/.cjs 文件 dynamic import 一遍.
 * 文件里应该自行调用 registerVideoProvider — 我们只触发副作用.
 *
 * 注意 Next 15 RSC 边界: 这函数只能 server-side 用, 走 require/import 而不是 fetch.
 * 配合 hybrid-orchestrator constructor 末尾 fire-and-forget 即可.
 */
export async function autoDiscoverProviders(dir: string): Promise<number> {
  if (typeof window !== 'undefined') {
    console.warn('[VideoProviders] autoDiscoverProviders called in browser — skipping');
    return 0;
  }
  let imported = 0;
  try {
    const { readdirSync, statSync } = await import('fs');
    const { resolve, join } = await import('path');
    const abs = resolve(dir);
    const before = providers.size;
    const entries = readdirSync(abs).filter((f) =>
      /\.(mjs|js|cjs|ts)$/i.test(f) && !f.endsWith('.d.ts'),
    );
    for (const f of entries) {
      const full = join(abs, f);
      if (!statSync(full).isFile()) continue;
      try {
        await import(full);
      } catch (e) {
        console.warn(`[VideoProviders] auto-import failed for ${f}:`, e instanceof Error ? e.message : e);
      }
    }
    imported = providers.size - before;
  } catch (e) {
    console.warn(`[VideoProviders] autoDiscoverProviders("${dir}") failed:`, e instanceof Error ? e.message : e);
  }
  return imported;
}
