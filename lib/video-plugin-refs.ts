/**
 * lib/video-plugin-refs — 整片生成交给视频引擎链(插件链)的首帧和角色图,先换成引擎取得到的形式(issue #2 后续)。
 *
 * 原来首帧存在本机时先被转成内嵌图,紧接着一句「是不是 http 开头」又把它判成「没有首帧」,
 * 于是整条链 —— 包括用户自己接的视频引擎 —— 都按纯文字出片;角色图则原样传 `/api/serve-file?…`,外面打不开。
 * 现在首帧和角色图都转好再交;谁收得下内嵌图,由注册表按 `acceptsInlineImages` 挑(lib/video-providers/registry)。
 */
import { toEngineRef } from './engine-refs';

/** 首帧能交给引擎吗:公网地址或内嵌图(编排器已经用 toEngineImage 转过一遍) */
export const isEngineFrame = (u: string | null | undefined): u is string => !!u && /^(https?:\/\/|data:image\/)/.test(u);

/** 公网地址原样;本机的图读出来转内嵌图;转不了返回 null */
const engineForm = async (u: string): Promise<string | null> => (/^https?:\/\//.test(u) ? u : toEngineRef(u));

export async function pluginVideoRefs(input: {
  firstFrameUrl?: string;
  subjects: readonly string[];
  names: readonly string[];
  referenceImages?: readonly string[];
}): Promise<{
  firstFrameUrl?: string;
  subjectReferences?: Array<{ imageUrl: string; name?: string }>;
  referenceImages?: string[];
  /** 给了、但读不出来的角色图 / 参考图张数 */
  lost: number;
}> {
  let lost = 0;
  const subjects: Array<{ imageUrl: string; name?: string }> = [];
  for (let i = 0; i < input.subjects.length; i++) {
    const u = await engineForm(input.subjects[i]);
    if (u) subjects.push({ imageUrl: u, name: input.names[i] });
    else lost++;
  }
  const refs: string[] = [];
  for (const r of input.referenceImages || []) {
    const u = await engineForm(r);
    if (u) refs.push(u);
    else lost++;
  }
  return {
    firstFrameUrl: isEngineFrame(input.firstFrameUrl) ? input.firstFrameUrl : undefined,
    subjectReferences: subjects.length ? subjects : undefined,
    referenceImages: refs.length ? refs : undefined,
    lost,
  };
}

/** 引擎链里谁出的片;不带图那一轮出的带 `(no-frame)` 标记,角色图被上游拒掉的带 `(no-refs:原因)` */
export function splitNoFrame(provider: string): { provider: string; noFrame: boolean; noRefs: boolean; noRefsWhy?: string } {
  let p = provider;
  const m = /\(no-refs(?::([a-z]+))?\)$/.exec(p);
  if (m) p = p.slice(0, m.index);
  const noFrame = p.endsWith('(no-frame)'); if (noFrame) p = p.slice(0, -'(no-frame)'.length);
  return { provider: p, noFrame, noRefs: !!m, ...(m?.[1] ? { noRefsWhy: m[1] } : {}) };
}

/** 给用户看的一句话:角色图被上游拒了,这一镜只按分镜图出。why:privacy 判含真人脸;inline 网关的参考图只收公网地址 */
export function noRefsNotice(provider: string, shotNumber: number | undefined, why?: string): string {
  const head = `⚠️ 第 ${shotNumber ?? '?'} 镜:${provider} 拒收这一镜的角色图`;
  const tail = '改成只用分镜图作首帧出片 —— 人物长相以分镜图为准,可能和角色图有出入。';
  if (why === 'inline') return `${head}(它的参考图只收公网地址,本机存的图片带不上),${tail}素材放到对象存储(配 S3 等,图片有公网地址)后可以带上`;
  return `${head}(判为含真人人脸,官方不收真人脸参考图),${tail}换成插画 / 非写实风格的角色图可以带上`;
}

/** 给用户看的一句话:这一镜没带上存在本机的分镜图 / 角色图 */
export function noFrameNotice(provider: string, shotNumber: number | undefined): string {
  return `⚠️ 第 ${shotNumber ?? '?'} 镜:能收内嵌图的视频引擎都没出成,改由 ${provider} 出片 —— 存在本机的分镜图 / 角色图它收不了(没声明能收内嵌图),这一镜没带上,画面和人物可能对不上分镜`;
}

/** 给用户看的一句话:有几张角色图 / 参考图读不出来 */
export function lostRefsNotice(lost: number, shotNumber: number | undefined): string | null {
  return lost > 0 ? `⚠️ 第 ${shotNumber ?? '?'} 镜:有 ${lost} 张角色图 / 参考图读不出来(文件不在了或不是图片),这一镜没带上它们` : null;
}
