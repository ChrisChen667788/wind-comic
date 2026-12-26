/**
 * lib/engine-frame — 视频引擎的首帧 / 参考图只有两种形态能送出去:公网地址、内嵌图(`data:image/…;base64,…`)。
 *
 * 自部署默认把素材存在本机,编排器会把首帧和角色图转成内嵌图再交给引擎(lib/video-plugin-refs)。
 * 官方写明收内嵌图的引擎,服务层用这里的 `engineFrame` 判断该不该发;各家收的图片格式不同,传白名单。
 * 内嵌图格式不在白名单里时**抛错**,让注册表换下一家 —— 而不是悄悄丢掉首帧、按纯文字出一条对不上分镜的片。
 */

const INLINE = /^data:(image\/[a-z0-9.+-]+);base64,/i;

/** 内嵌图的 MIME(小写);不是内嵌图返回 null */
export function inlineImageMime(u: string | null | undefined): string | null {
  const m = INLINE.exec(u || '');
  return m ? m[1].toLowerCase() : null;
}

export const isPublicUrl = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);

/** 内嵌图去掉 `data:…;base64,` 前缀,只留 base64 正文(有的引擎只收这种) */
export function inlineImageBase64(u: string): string {
  return u.slice(u.indexOf(',') + 1);
}

/**
 * 首帧 / 参考图能不能原样发给这家引擎:
 *   - 公网地址 → 原样返回
 *   - 内嵌图、格式在 `formats` 里 → 原样返回
 *   - 内嵌图、格式不在 `formats` 里 → 抛错(注册表换下一家)
 *   - 其他(空、站内地址、`data:` 但不是图)→ undefined
 */
export function engineFrame(u: string | null | undefined, engine: string, formats: readonly string[]): string | undefined {
  if (isPublicUrl(u)) return u;
  const mime = inlineImageMime(u);
  if (!mime) return undefined;
  if (formats.includes(mime)) return u!;
  throw new Error(`${engine} 官方只收 ${formats.map((f) => f.replace('image/', '')).join(' / ')} 格式的内嵌图,这张是 ${mime}`);
}
