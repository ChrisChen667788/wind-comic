/**
 * lib/inline-image — 出图引擎返回的 base64 内嵌**真图**先落盘、换成站内地址再往下传(issue #11 后续)。
 *
 * GPT Image / Gemini 经图像注册表返回 `data:image/png;base64,…`;而调用方一直拿「data: 开头」判占位图
 * (旧出图路径全挂时返回 `data:image/svg+xml,…` —— 不是 base64)。只认 base64 的 `data:image/…`,占位图原样返回,
 * 调用方的占位判断照旧成立。走 persistAsset(存储适配器:本机返回站内地址,配了 S3 返回公网地址);落盘失败退回原值。
 */
import { persistAsset } from './asset-storage';

const BASE64_IMAGE = /^data:image\/[a-z0-9.+-]+;base64,/i;

export async function persistInlineImage(url: string): Promise<string> {
  if (!url || !BASE64_IMAGE.test(url)) return url;
  const p = await persistAsset(url).catch(() => null);
  return p?.url || url;
}
