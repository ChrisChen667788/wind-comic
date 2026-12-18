/**
 * lib/preview-frame — 试拍 / 视频引擎对比出那一张首帧(issue #11 后续)。
 *
 * 原来两处都写死 Midjourney:没配 MJ 就 422,配了 GPT Image / Gemini / MiniMax / FLUX 也用不上。
 * 现在走图像注册表(配了哪家用哪家,和季封面、角色三视图同一入口);GPT Image / Gemini 返回的
 * base64 内嵌图先落盘换成站内地址。提示词由调用方先转纯文本再拼 —— MJ 参数夹在模板句子中间会被 MJ 读错。
 */
import { persistAsset } from './asset-storage';
import type { ImageGenerateInput } from './image-providers/types';

export async function generatePreviewFrame(prompt: string, aspect: string): Promise<{ imageUrl: string; provider: string }> {
  await import('./image-providers/builtins');
  const { dispatchImageGenerate } = await import('./image-providers/registry');
  const { result, tried } = await dispatchImageGenerate({ prompt, aspectRatio: aspect as ImageGenerateInput['aspectRatio'], draft: true }, { refCount: 0 });
  if (!result?.imageUrl) {
    throw new Error(tried.map((t) => `${t.id}: ${t.error}`).join(' | ').slice(0, 300) || '没有可用的出图引擎(配一家出图服务的密钥)');
  }
  let imageUrl = result.imageUrl;
  if (imageUrl.startsWith('data:')) imageUrl = (await persistAsset(imageUrl, { ext: '.png' }).catch(() => null))?.url || imageUrl;
  return { imageUrl, provider: result.provider };
}
