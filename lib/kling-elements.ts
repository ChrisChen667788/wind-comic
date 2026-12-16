/**
 * lib/kling-elements — 可灵「首帧 + 角色图」同送(原 multi-image2video,最多 4 张)。
 *
 * **已失效**:2026-12-16 零成本探测,可灵的 multi-image2video 接口不论型号都返回 1203「This API is no longer available」,
 * 它唯一支持的 kling-v1-6 也已下线。现在总是返回 null,调用方照旧走单图 i2v(首帧是照着角色图画的分镜图)。
 * 可灵要另外带角色图,得接新版 Omni 接口(先用 /v1/general/advanced-custom-elements 建元素、再按 element_id 引用)。
 */
/** 可灵多图元素这条路已经没了 —— 服务层和这里共用这一句 */
export const KLING_ELEMENTS_RETIRED = '可灵多图接口(multi-image2video)和 kling-v1-6 已被可灵下线(2026-12-16 接口返回 1203),KLING_ELEMENTS 不再生效';

let warned = false;

interface KlingLike {
  generateVideoWithElements(images: string[], prompt: string, options?: { duration?: number; aspectRatio?: string; onProgress?: (progress: number, status: string) => void }): Promise<string>;
}

export async function klingWithCharacters(
  _kling: KlingLike,
  _firstFrame: string | undefined,
  _subjects: ReadonlyArray<{ imageUrl: string }>,
  _prompt: string,
  _options: Parameters<KlingLike['generateVideoWithElements']>[2],
  env: Record<string, string | undefined> = process.env,
): Promise<string | null> {
  // 2026-12-16:可灵的多图接口和 kling-v1-6 都已下线(接口返回 1203)。原来开着 KLING_ELEMENTS=1 每一镜都先白发一次、失败了再走单图;
  // 现在直接走单图(首帧就是照着角色图画的分镜图)。可灵要另外带角色图得接新版 Omni 接口。
  if (env.KLING_ELEMENTS === '1' && !warned) { warned = true; console.warn(`[Kling-Elements] ${KLING_ELEMENTS_RETIRED}`); }
  return null;
}
