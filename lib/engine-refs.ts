/**
 * lib/engine-refs — 参考图在交给外部引擎之前,统一换成**引擎取得到**的形式(issue #2)。
 *
 * 自部署默认把素材存在本机,用户上传的角色图地址长这样:`/api/serve-file?key=…`。外部引擎打不开它,而出图链路各处
 * 只放行 `http` 开头的参考图 —— 于是角色图在半路被**静默丢掉**,图照出,只是和用户传的角色毫无关系。
 * v12.317 给草图、v12.154 给视频首帧补过转换,角色参考和风格参考一直没补。
 *
 * 这里是唯一入口:本机图读出来转成内嵌图(大图先缩,免得一张 8MB 的照片每镜都原样发一遍),公网图原样;
 * 转不了的如实列出来,由调用方告诉用户,不再悄悄当没有。
 */
import fs from 'fs';
import path from 'path';
import { serveFileToLocalPath, sniffImageMime } from './first-frame';
import { isInlineImage, refsForEngine, type ImageEngine } from './image-router';

/** 超过这个大小的本机图先缩到长边 1536 再内嵌(角色辨认用不着更大,请求体却会大几倍)。 */
const SHRINK_OVER_BYTES = 1_500_000;
const MAX_SIDE = 1536;
const MAX_INLINE_BYTES = 18 * 1024 * 1024;

const cache = new Map<string, string>();   // 同一张角色图每镜都要用,别每次重读重编码
const CACHE_MAX = 24;

/** 图片地址 → 本机文件;不是本机的返回 null。认三种:站内 serve-file(含带着本站域名的)、public/ 下的静态图。 */
export function localImagePath(url: string): string | null {
  const own = /^https?:\/\/[^/]+(\/api\/serve-file\?.*)$/i.exec(url)?.[1];
  if (own || url.startsWith('/api/serve-file')) return serveFileToLocalPath(own || url);
  if (!/^\/(?!\/|api\/)/.test(url)) return null;
  const pub = path.join(process.cwd(), 'public');
  let rel = '';
  try { rel = decodeURIComponent(url.split(/[?#]/)[0]); } catch { return null; }
  const file = path.resolve(pub, `.${rel}`);
  return file.startsWith(pub + path.sep) && fs.existsSync(file) ? file : null;
}

async function inlineFile(file: string, fresh: boolean): Promise<string | null> {
  try {
    const st = fs.statSync(file);
    const key = `${file}|${st.size}|${st.mtimeMs}`;
    const hit = fresh ? undefined : cache.get(key);
    if (hit) return hit;
    const mime = sniffImageMime(file);
    if (!mime) return null;                                  // mp4 / svg 之类,引擎不收
    let buf: Buffer = fs.readFileSync(file);
    let outMime = mime;
    if (buf.length > SHRINK_OVER_BYTES) {
      try {
        const sharp = (await import('sharp')).default;       // 可选依赖:没装就发原图
        const img = sharp(buf).rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true });
        const { hasAlpha } = await sharp(buf).metadata();
        buf = hasAlpha ? await img.png().toBuffer() : await img.jpeg({ quality: 90 }).toBuffer();
        outMime = hasAlpha ? 'image/png' : 'image/jpeg';
      } catch { /* 缩不了就发原图 */ }
    }
    if (buf.length > MAX_INLINE_BYTES) return null;
    const out = `data:${outMime};base64,${buf.toString('base64')}`;
    if (!cache.has(key) && cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, out);
    return out;
  } catch { return null; }
}

/** 一张参考图 → 引擎取得到的形式(公网 URL 原样 / 内嵌图);拿不到返回 null。 */
export async function toEngineRef(url: string | null | undefined, fresh = false): Promise<string | null> {
  const u = (url || '').trim();
  if (!u) return null;
  if (isInlineImage(u)) return u;
  const local = localImagePath(u);
  if (local) { const inline = await inlineFile(local, fresh); if (inline) return inline; }
  if (!/^https?:\/\//i.test(u)) return null;
  return /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|\[::ffff:)/i.test(u) ? null : u;   // 本机回环地址,外面的引擎打不开
}

export interface RefSet { cref?: string; sref?: string; referenceImages?: string[] }

/** 一次出图的全部参考图。lost = 给了但读不出来的原始地址。 */
export async function toEngineRefs<T extends RefSet>(refs: T, { fresh = false } = {}): Promise<{ refs: T; lost: string[] }> {
  const lost: string[] = [];
  // Manual confirmation must re-read files even if an editor preserved size and mtime.
  // Resolve a source just once per request so its role and list entries cannot diverge.
  const pending = new Map<string, Promise<string | null>>();
  const one = async (u?: string) => {
    if (!u) return undefined;
    if (!pending.has(u)) pending.set(u, toEngineRef(u, fresh));
    const r = await pending.get(u);
    if (!r && !lost.includes(u)) lost.push(u);
    return r || undefined;
  };
  const list = refs.referenceImages ? (await Promise.all(refs.referenceImages.map(one))).filter((x): x is string => !!x) : undefined;
  return { refs: { ...refs, cref: await one(refs.cref), sref: await one(refs.sref), referenceImages: list?.length ? [...new Set(list)] : undefined }, lost };
}

const LABEL: Record<ImageEngine, string> = {
  'qwen-image': '千问图像', mj: 'Midjourney', 'minimax-multi': 'MiniMax', 'minimax-single': 'MiniMax', falflux: 'fal FLUX Kontext', kontext: '网关 FLUX', seedream: 'Seedream',
};

/**
 * 这张图的角色参考送到引擎手里了吗?送到了返回 null,没送到返回给用户看的一句话。
 * 修之前「没送到」和「送到了」看起来一模一样:图都出得来。
 */
export function crefMissNotice(engine: ImageEngine, cref: string | undefined, env: Record<string, string | undefined> = process.env): string | null {
  if (!cref) return null;
  if (engine === 'kontext') {
    if (env.KONTEXT_GATEWAY_IMAGE_INPUT === '1' && !isInlineImage(cref)) return null;
    return `${LABEL.kontext} 这个网关接口只收文字,角色参考图没有送到`;
  }
  if (refsForEngine([cref], engine).length) return null;
  return isInlineImage(cref)
    ? `${LABEL[engine]} 只收公网图片地址,而角色参考图存在本机,没有送到(配 S3 存储后可用)`
    : `${LABEL[engine]} 没收到角色参考图`;
}

/**
 * Veo 这条网关只收公网图片地址:分镜图存在本机时,它一张图都拿不到,人物全凭文字 —— 说出来。
 * HappyHorse 收内嵌图(官方 media[].url 收 data:{MIME};base64,…,2026-12-17 核;此前服务层只认 http),
 * 只有分镜图存在本机、又没转成内嵌图(文件不在了、太大)时拿不到 —— 这种也说。
 * MiniMax / 可灵收内嵌图,不受影响。said:说过的引擎(整片每一镜都一样,说一次就够)。
 */
export function textOnlyNotice(engine: string, frame: string | null | undefined, shotNumber?: number, said?: Set<string>): string | null {
  const label = engine === 'veo' ? 'Veo' : engine === 'happyhorse' ? 'HappyHorse' : '';
  if (!label || !frame || /^https?:\/\//i.test(frame) || said?.has(engine)) return null;
  if (engine === 'happyhorse' && isInlineImage(frame)) return null;
  said?.add(engine);
  return engine === 'veo'
    ? `⚠️ 第 ${shotNumber ?? '?'} 镜:${label} 只收公网图片地址,而分镜图存在本机 —— 只按文字生成,没有画面和角色参考(配 S3 存储后可用)`
    : `⚠️ 第 ${shotNumber ?? '?'} 镜:分镜图存在本机、读不出来(文件不在了或太大),${label} 拿不到 —— 只按文字生成,没有画面参考`;
}
