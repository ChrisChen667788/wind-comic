/**
 * lib/kling-elements — 可灵「首帧 + 角色图」同送(multi-image2video,最多 4 张)。
 *
 * 整片管线和单镜重生共用。只在 KLING_ELEMENTS=1 时用(要 kling-v1-6 的 Elements 套餐,账号没开会直接报错);
 * 没开、没有角色图、或失败,都返回 null —— 调用方接着走单图 i2v。
 * 角色图存在本机时先转成内嵌图(issue #2:原来原样传 `/api/serve-file`,被可灵服务层的过滤悄悄丢掉)。
 */
import { toEngineRef } from './engine-refs';

interface KlingLike {
  generateVideoWithElements(images: string[], prompt: string, options?: { duration?: number; aspectRatio?: string; onProgress?: (progress: number, status: string) => void }): Promise<string>;
}

export async function klingWithCharacters(
  kling: KlingLike,
  firstFrame: string | undefined,
  subjects: ReadonlyArray<{ imageUrl: string }>,
  prompt: string,
  options: Parameters<KlingLike['generateVideoWithElements']>[2],
  env: Record<string, string | undefined> = process.env,
): Promise<string | null> {
  if (env.KLING_ELEMENTS !== '1' || !subjects.length) return null;
  const people = (await Promise.all(subjects.map((s) => toEngineRef(s.imageUrl)))).filter((u): u is string => !!u);
  if (!people.length) return null;
  try {
    return await kling.generateVideoWithElements([...new Set([...(firstFrame ? [firstFrame] : []), ...people])], prompt, options);
  } catch (e) {
    console.warn('[Kling-Elements] 失败退回单图 i2v:', e instanceof Error ? e.message.slice(0, 80) : e);
    return null;
  }
}
