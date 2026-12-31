/**
 * v3.2 P1 — 把内置 4 个引擎 (MJ / Minimax / Flux) 也走 plugin registry.
 *
 * 这样:
 *   - orchestrator 的逻辑变成单一: 从 registry 选 chain → 顺序 try.
 *   - 用户加自定义 provider 跟内置无区别, 优先级数字决定谁先跑.
 *   - 内置仍然用 service class (MidjourneyService 等) — 我们只是给它包了个 adapter.
 *
 * 调用方在 orchestrator 启动时 import 此模块一次, 副作用即注册.
 */

import { registerImageProvider } from './registry';
import { usableRefs, capRefsFor } from './refs';

/** flux-2-pro 官方 API 上限 8 张(input_image / input_image_2..N)。2026-09-05 核文档。 */
const KONTEXT_MAX_REFS = 8;

/**
 * Minimax image-01 单次参考图上限。
 * 2026-12 真调:`subject_reference` 带两张及以上 → 2013「传入参数异常」,同一接口只带一张 → 出图成功;
 * 官方字段表只给了一张的示例(「人物主体参考」「请上传单人正面照片」),没写数量上限。
 * 这个数要和 `MinimaxService.generateImageWithRefs` 真发出去的张数一致 ——
 * 声明得比实发多,分派层就会把 2~4 张的请求交给它,它再悄悄只发第一张(tests/v13-20-minimax-ref-capacity)。
 */
const MINIMAX_MAX_REFS = 1;
import type { ImageGenerateInput } from './types';
import '@/lib/mock-providers'; // v10.4.0: mock 三件套常驻注册(MOCK_ENGINES=1 才 available)
// v12.238(issue #11):GPT Image / Nano Banana 走同一套 plugin registry —— 注册即入链,
// 各自的 available() 按 env 门控(未配 key/未开开关就自动不参与,零副作用)。
import '@/lib/image-providers/openai-gpt-image';
import '@/lib/image-providers/gemini-image';
import '@/lib/image-providers/minimax-h3';
import '@/lib/image-providers/wanyou-image';

// ─── Lazy service factory — 避免 server 启动就加载所有 service ────────────
// 因为 service class 在 constructor 里读 API_CONFIG (.env), 这里用 lazy + 缓存
let mjSvc: any = null;
let minimaxSvc: any = null;

async function getMjService() {
  if (mjSvc) return mjSvc;
  const m = await import('@/services/midjourney.service');
  if (!(m as any).hasMidjourney()) return null;
  mjSvc = new (m as any).MidjourneyService();
  return mjSvc;
}

async function getMinimaxService() {
  if (minimaxSvc) return minimaxSvc;
  const m = await import('@/services/minimax.service');
  // hasMinimax 工厂函数判断 key 是否存在
  const hasFn = (m as any).hasMinimax || (() => !!process.env.MINIMAX_API_KEY);
  if (!hasFn()) return null;
  minimaxSvc = new (m as any).MinimaxService();
  return minimaxSvc;
}

// ─── Provider 1: Midjourney ────────────────────────────────────────────────
registerImageProvider({
  id: 'mj',
  name: 'Midjourney (via vectorengine)',
  supportsRefs: true,
  maxRefImages: 2,   // MJ 实际只吃 --cref + --sref = 2
  acceptsMjParams: true, // v12.471:只有它认 `--ar` 这套语法;service 出口会把参数收拾到末尾
  // v6.9: 补全 MJ 但不抢 flux 主位 (维持现状) — 优先级排在 kontext-flux(110) 之后,
  // 作 vectorengine 上的图像兜底 (qingyuntop flux 耗尽时接住).
  priority: 115,
  available: () => {
    try {
      const m = require('@/services/midjourney.service');
      return m.hasMidjourney?.() ?? false;
    } catch { return false; }
  },
  async generate(input: ImageGenerateInput) {
    const svc = await getMjService();
    if (!svc) throw new Error('MJ service unavailable');
    const url = await svc.generateImage(input.prompt, {
      aspectRatio: input.aspectRatio,
      cref: input.cref,
      sref: input.sref,
      cw: input.cw ?? 100,
      ...(input.draft ? { skipUpscale: true } : {}), // 试拍 / 引擎对比:原来直调 MJ 时就跳过放大(省一次放大的时间和钱)
    });
    if (!url || url.startsWith('data:')) throw new Error('MJ returned mock');
    return { imageUrl: url, provider: 'mj' };
  },
});

// ─── Provider 2: Minimax multi-ref ────────────────────────────────────────
registerImageProvider({
  id: 'minimax-multi',
  name: 'Minimax image-01 (subject reference)',
  supportsRefs: true,
  maxRefImages: MINIMAX_MAX_REFS,
  // v12.371:它的 generate 第一行就是「needs at least 1 ref」——
  // 把这个约束**声明出来**,由选路统一执行,而不是靠抛错表达。
  minRefImages: 1,
  acceptsInlineRefs: true,   // 官方:image_file「支持公网 URL 或 Base64 编码的 Data URL」
  priority: 90,   // 只接恰好一张参考图的请求(上限 1);两张起由 MJ / kontext 等声明得下的引擎接
  available: () => {
    try {
      const m = require('@/services/minimax.service');
      const has = m.hasMinimax?.() ?? !!process.env.MINIMAX_API_KEY;
      return has;
    } catch { return false; }
  },
  async generate(input: ImageGenerateInput) {
    const svc = await getMinimaxService();
    if (!svc) throw new Error('Minimax service unavailable');
    // v12.393:口径收敛到 lib/image-providers/refs —— 选路时判的就是这个数
    // v12.424:再按**本引擎**的上限裁一次。全局上限已从 4 提到 8(因为 flux 能吃 8),
    // 而 minimax image-01 只吃 1 张 —— 不裁的话多出来的会一起发过去,
    // 上游要么报错(实测 2013)、要么**静默截断**,而静默截断没人会发现。
    const dedupedRefs = capRefsFor(usableRefs(input, { inline: true }), MINIMAX_MAX_REFS);
    if (dedupedRefs.length === 0) throw new Error('Minimax multi-ref needs at least 1 ref');
    const url = await svc.generateImageWithRefs(input.prompt, dedupedRefs, {
      aspectRatio: input.aspectRatio || '16:9',
    });
    if (!url || url.startsWith('data:')) throw new Error('Minimax returned mock');
    return { imageUrl: url, provider: 'minimax-multi' };
  },
});

// ─── Provider 3: Minimax single (no refs) ─────────────────────────────────
registerImageProvider({
  id: 'minimax-single',
  name: 'Minimax image-01 (T2I)',
  supportsRefs: false,
  maxRefImages: 0,
  priority: 120,
  available: () => {
    try {
      const m = require('@/services/minimax.service');
      const has = m.hasMinimax?.() ?? !!process.env.MINIMAX_API_KEY;
      return has;
    } catch { return false; }
  },
  async generate(input: ImageGenerateInput) {
    const svc = await getMinimaxService();
    if (!svc) throw new Error('Minimax service unavailable');
    const url = await svc.generateImage(input.prompt, {
      aspectRatio: input.aspectRatio || '16:9',
    });
    if (!url || url.startsWith('data:')) throw new Error('Minimax returned mock');
    return { imageUrl: url, provider: 'minimax-single' };
  },
});

// ─── Provider 4: flux.1-kontext-pro (via OpenAI-compat gateway) ──────────
registerImageProvider({
  id: 'kontext',
  name: 'Strong image (IMAGE_MODEL, e.g. flux-2-pro · gateway)',
  supportsRefs: true,
  maxRefImages: KONTEXT_MAX_REFS, // v12.424:官方 8 张,此前按最弱引擎写死 4
  priority: 110,
  available: () => !!process.env.QINGYUNTOP_API_KEY || !!process.env.VEO_API_KEY || !!process.env.OPENAI_API_KEY,
  async generate(input: ImageGenerateInput) {
    // v6.8: 走 OpenAI 兼容 /v1/images/generations 的最强图像模型 (IMAGE_MODEL, 默认 flux.1-kontext-pro).
    // key 与 base 必须配对 (之前 OPENAI_API_KEY 被假定=vectorengine, 现已可指向 qingyuntop → 修正).
    const key = process.env.QINGYUNTOP_API_KEY || process.env.VEO_API_KEY || process.env.OPENAI_API_KEY;
    const base = process.env.QINGYUNTOP_API_KEY
      ? (process.env.QINGYUNTOP_BASE_URL || 'https://api.qingyuntop.top')
      : process.env.VEO_API_KEY
        ? (process.env.VEO_BASE_URL || 'https://api.vectorengine.ai')
        : 'https://api.vectorengine.ai';
    const model = process.env.IMAGE_MODEL || 'flux.1-kontext-pro';
    if (!key) throw new Error('no image gateway key');
    // v12.393:同上。这一处原来**不去重** —— 传三张相同的图会真的发三份给网关,
    // 既浪费带宽也可能被上游当成三张不同的参考图处理。
    // v12.424:参考图此前是被**拼进 prompt 文本**发出去的:
    //   prompt + ' [Reference images: https://… , https://…]'
    // 而文生图模型读到 prompt 里的一串 URL 是**取不到图的** —— 它既不会去下载,
    // 也不知道那是图片地址。于是「角色参考」在这条 provider 上从来没真正生效过,
    // 而且不报错:图照出,只是没参考。又一个「失败长得像成功」。
    //
    // 官方字段表(2026-09-05 核 https://docs.bfl.ai/flux_2/flux2_image_editing):
    // 参考图走 `input_image` / `input_image_2..N` 这组**编号字段**,API 上限 8 张。
    // 网关是 OpenAI 兼容形态,这组字段按同名透传。
    const refUrls = capRefsFor(usableRefs(input), KONTEXT_MAX_REFS);
    const body: Record<string, unknown> = {
      model,
      prompt: input.prompt,
      n: 1,
      size: '1024x1024',
    };
    refUrls.forEach((url, i) => {
      body[i === 0 ? 'input_image' : `input_image_${i + 1}`] = url;
    });
    const res = await fetch(`${base}/v1/images/generations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      throw new Error(`image(${model}) ${res.status}: ${(await res.text()).slice(0, 100)}`);
    }
    const json = await res.json();
    if (json.data?.[0]?.url) return { imageUrl: json.data[0].url, provider: 'kontext' };
    if (json.data?.[0]?.b64_json) {
      return { imageUrl: `data:image/png;base64,${json.data[0].b64_json}`, provider: 'kontext' };
    }
    throw new Error('kontext returned no image');
  },
});

if (process.env.NODE_ENV !== 'test') console.log('[ImageProviders] 4 built-ins registered (mj / minimax-multi / minimax-single / kontext)');
