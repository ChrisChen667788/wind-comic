/**
 * fal.ai FLUX Kontext Service — 角色一致性图片生成
 *
 * 接口名与参数以 fal 自己公开的接口描述为准(2026-12-16 核,逐个取
 * `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<接口名>`):
 *   fal-ai/flux-pro/v1.1-ultra          纯文字出图
 *   fal-ai/flux-pro/kontext/max         照**一张**参考图出图 / 改图,字段 `image_url`(必填)
 *   fal-ai/flux-pro/kontext/max/multi   照**多张**参考图出图,字段 `image_urls`(必填)
 * 画幅是 `aspect_ratio`;`guidance_scale` 只有 Kontext 两个接口有;都没有 image_size / num_inference_steps / enable_safety_checker 这几个字段。
 *
 * ⚠️ 这里从第一次公开发布(v2.12)起写的是 `fal-ai/flux-kontext/max` —— 没有这个接口,上面那个地址对它返回 404,
 * 和随手编的名字一样。于是用 fal 的人**只要带了角色参考图就必然失败**、换到下一个引擎去按文字画(issue #2)。
 * 图片字段收 base64 内嵌图(各接口文档页 Files 一节),本机存储的角色图可以直接发。
 *
 * 环境变量:
 *   FAL_KEY=your_fal_ai_key
 */

import { requireLiveEngine } from '@/lib/engine-access';
import { API_CONFIG } from '@/lib/config';

const FAL_KEY = process.env.FAL_KEY || '';
const FAL_BASE_URL = 'https://queue.fal.run';

/** 带超时的 fetch —— 防止 API 无响应时无限挂起 */
function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

export function hasFalFlux(): boolean {
  return !!FAL_KEY && !FAL_KEY.startsWith('your_');
}

interface FalFluxOptions {
  /** 参考图 URL 列表（最多4张，用于角色一致性） */
  referenceImages?: string[];
  /** 宽高比 */
  aspectRatio?: '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
  /** 引导强度 (1-20, 默认 3.5) */
  guidanceScale?: number;
}

/** 带几张参考图 → 用哪个接口(名字的出处见文件头)。 */
export function falModelFor(refCount: number): string {
  return refCount === 0 ? 'fal-ai/flux-pro/v1.1-ultra' : refCount === 1 ? 'fal-ai/flux-pro/kontext/max' : 'fal-ai/flux-pro/kontext/max/multi';
}

const FAL_ASPECTS = ['21:9', '16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16', '9:21'];
/** 画幅 → fal 认的取值;2.35:1 归到最接近的 21:9,不认识的返回 undefined(由对方用缺省)。 */
export function falAspect(ratio?: string): string | undefined {
  if (!ratio) return undefined;
  return FAL_ASPECTS.includes(ratio) ? ratio : /^2\.3\d?:1$/.test(ratio) ? '21:9' : undefined;
}

interface FalSubmitResponse {
  request_id: string;
  status?: string;
  status_url?: string;
  response_url?: string;
}

interface FalResultResponse {
  images: Array<{
    url: string;
    width: number;
    height: number;
    content_type: string;
  }>;
  seed: number;
  has_nsfw_concepts: boolean[];
  prompt: string;
}

interface FalStatusResponse {
  status: 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
  response_url?: string;
  logs?: Array<{ message: string; timestamp: string }>;
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

export class FalFluxService {
  private apiKey: string;

  constructor(apiKey?: string) {
    this.apiKey = apiKey || FAL_KEY;
  }

  /**
   * 使用 FLUX Kontext 生成图片（支持角色参考图一致性）
   *
   * @param prompt 图片描述提示词
   * @param options.referenceImages 参考图URL列表（角色三视图等）
   * @returns 生成的图片URL
   */
  async generateImage(prompt: string, options?: FalFluxOptions): Promise<string> {
    requireLiveEngine();
    const model = falModelFor(options?.referenceImages?.length ?? 0);

    console.log(`[FalFlux] Using model: ${model}`);
    console.log(`[FalFlux] Prompt: ${prompt.slice(0, 120)}...`);
    if (options?.referenceImages?.length) {
      console.log(`[FalFlux] Reference images: ${options.referenceImages.length}`);
    }

    // 构建请求体
    const body = this.buildRequestBody(prompt, options);

    // 提交到队列
    const submitRes = await fetchWithTimeout(`${FAL_BASE_URL}/${model}`, {
      method: 'POST',
      headers: {
        'Authorization': `Key ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!submitRes.ok) {
      const err = await submitRes.text();
      throw new Error(`fal.ai submit failed (${submitRes.status}): ${err}`);
    }

    const submitData: FalSubmitResponse = await submitRes.json();
    const requestId = submitData.request_id;

    if (!requestId) {
      // 同步返回（小模型可能直接返回）
      const syncData = submitData as any;
      if (syncData.images?.[0]?.url) {
        return syncData.images[0].url;
      }
      throw new Error('fal.ai: no request_id in response');
    }

    console.log(`[FalFlux] Queued: ${requestId}`);

    // 轮询结果
    return await this.pollResult(model, submitData);
  }

  /**
   * 使用 FLUX Kontext 编辑图片（保持角色一致性的同时改变场景/动作）
   * 适合：给同一个角色换场景、换姿势、换表情
   */
  async editImage(
    sourceImageUrl: string,
    editPrompt: string,
    options?: Omit<FalFluxOptions, 'referenceImages'>
  ): Promise<string> {
    requireLiveEngine();
    const model = falModelFor(1);
    console.log(`[FalFlux] Edit mode: transforming source image`);

    const body: Record<string, any> = {
      prompt: editPrompt,
      image_url: sourceImageUrl,
      guidance_scale: options?.guidanceScale ?? 3.5,
    };

    const ratio = falAspect(options?.aspectRatio);
    if (ratio) body.aspect_ratio = ratio;

    const submitRes = await fetchWithTimeout(`${FAL_BASE_URL}/${model}`, {
      method: 'POST',
      headers: {
        'Authorization': `Key ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!submitRes.ok) {
      const err = await submitRes.text();
      throw new Error(`fal.ai edit failed (${submitRes.status}): ${err}`);
    }

    const submitData = await submitRes.json();
    if (submitData.images?.[0]?.url) {
      return submitData.images[0].url;
    }

    const requestId = submitData.request_id;
    if (!requestId) throw new Error('fal.ai edit: no request_id');

    return await this.pollResult(model, submitData);
  }

  // ═══════════════════════════════════════
  // 内部方法
  // ═══════════════════════════════════════

  private buildRequestBody(prompt: string, options?: FalFluxOptions): Record<string, any> {
    const refs = options?.referenceImages || [];
    return {
      prompt,
      num_images: 1,
      ...(refs.length ? { guidance_scale: options?.guidanceScale ?? 4.0 } : {}), // 只有 Kontext 有这个字段;比默认 3.5 稍高,跟得紧一些
      aspect_ratio: falAspect(options?.aspectRatio) || '16:9',
      ...(refs.length === 1 ? { image_url: refs[0] } : refs.length > 1 ? { image_urls: refs } : {}),
    };
  }

  private async pollResult(model: string, submitted: FalSubmitResponse, maxAttempts = 120): Promise<string> {
    // 用提交时返回的地址轮询;只认 fal 自己的域名(带着密钥去取,不能被响应指到别处)
    const own = (u?: string) => (u && u.startsWith(`${FAL_BASE_URL}/`) ? u : '');
    const base = `${FAL_BASE_URL}/${model}/requests/${submitted.request_id}`;
    const statusUrl = own(submitted.status_url) || `${base}/status`;
    const resultUrl = own(submitted.response_url) || base;

    for (let i = 0; i < maxAttempts; i++) {
      await sleep(2000);

      try {
        // 检查状态
        const statusRes = await fetchWithTimeout(statusUrl, {
          headers: { 'Authorization': `Key ${this.apiKey}` },
        });

        if (!statusRes.ok) {
          console.warn(`[FalFlux] Status check failed: ${statusRes.status}`);
          continue;
        }

        const statusData: FalStatusResponse = await statusRes.json();
        console.log(`[FalFlux] Poll #${i + 1}: ${statusData.status}`);

        if (statusData.status === 'COMPLETED') {
          // 获取结果
          const resultRes = await fetchWithTimeout(resultUrl, {
            headers: { 'Authorization': `Key ${this.apiKey}` },
          });

          if (!resultRes.ok) {
            throw new Error(`fal.ai result fetch failed: ${resultRes.status}`);
          }

          const resultData: FalResultResponse = await resultRes.json();
          if (resultData.images?.[0]?.url) {
            console.log(`[FalFlux] Done: ${resultData.images[0].url.slice(0, 80)}...`);
            return resultData.images[0].url;
          }
          throw new Error('fal.ai: completed but no image URL');
        }

        if (statusData.status === 'FAILED') {
          throw new Error('fal.ai generation failed');
        }

        // IN_QUEUE / IN_PROGRESS — 继续等待
      } catch (e) {
        if (i === maxAttempts - 1) throw e;
        console.warn(`[FalFlux] Poll error (will retry): ${e}`);
      }
    }

    throw new Error('fal.ai timeout (4 min)');
  }
}
