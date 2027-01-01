import type { RefLike } from './refs';

// The explicit array carries the user's image numbers. A role may point at
// the same image. Never reorder it, or continue with a shorter list.
export function orderedEditRefs(input: RefLike, limit: number): string[] {
  const raw = [...(input.referenceImages ?? [])];
  if (input.cref) raw.push(input.cref);
  if (input.sref) raw.push(input.sref);
  const refs = [...new Set(raw)];
  if (refs.length > limit) throw Error('参考图超过本接口上限，请减少到 ' + limit + ' 张或另选引擎。');
  for (const ref of refs) {
    if (typeof ref === 'string' && /^data:image\/(?:jpe?g|png|webp|heic|heif);base64,/.test(ref)) {
      const start = ref.indexOf(',') + 1;
      const size = ref.length - start;
      const padding = ref.endsWith('==') ? 2 : ref.endsWith('=') ? 1 : 0;
      if (size > 1 && size % 4 !== 1 && (!padding || size % 4 === 0)
        && !/[^A-Za-z0-9+/]/.test(ref.slice(start, ref.length - padding))) continue;
    } else if (typeof ref === 'string' && /^https?:\/\//.test(ref)) {
      try {
        const url = new URL(ref);
        if (!url.username && !url.password && url.hostname && !/\s/.test(ref)) continue;
      } catch { /* Return an error without the user URL. */ }
    }
    throw Error('参考图格式不支持，请换成 PNG、JPEG 或 WebP 图片。');
  }
  return refs;
}
