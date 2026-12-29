/**
 * lib/regen-4k-engine — 单镜 4K 重渲用哪家、带上哪些角色图(v13.31)。
 *
 * 可灵 kling-v3 的 4k 档只收首帧,不另收角色图;方舟 Seedance 2.0 / 2.5 标准版也出 4K,而且收角色图(参考图模式,
 * 见 services/seedance-ark.service.ts)。所以配了方舟 Seedance 就用它:分镜图作开场画面 + 这一镜每个人的图;
 * 没配才用可灵。REGEN_4K_ENGINE=kling 可强制用可灵。
 */
import { hasSeedanceArk, seedanceArkModel, arkModelSpec } from '@/services/seedance-ark.service';
import { visualCast } from './screen-pair';
import { loadProjectCast, subjectReferencesFor } from './character-refs';
import { toEngineRef } from './engine-refs';

export type Regen4kEngine = 'seedance' | 'kling';

export function pick4kEngine(env: Record<string, string | undefined> = process.env, klingKey?: string): Regen4kEngine | null {
  if (hasSeedanceArk(env) && (env.REGEN_4K_ENGINE || '').trim().toLowerCase() !== 'kling') return 'seedance';
  if (klingKey && !klingKey.startsWith('your_')) return 'kling';
  return null;
}

/** 4K 用的 Seedance 型号:SEEDANCE_ARK_4K_MODEL > SEEDANCE_ARK_MODEL;只有 2.0 / 2.5 标准版出 4K */
export function seedance4kModel(env: Record<string, string | undefined> = process.env): { model: string; ok: boolean } {
  const model = (env.SEEDANCE_ARK_4K_MODEL || '').trim() || seedanceArkModel(env);
  return { model, ok: arkModelSpec(model).resolutions.includes('4k') };
}

/**
 * 这一镜的人(规则同单镜重生:按剧本出场的人分配,用户传的图优先于定妆图),转成引擎取得到的形式。
 * lost = 有图但读不出来的人。读不到项目 / 剧本时 people 为空,照样按首帧出。
 */
export async function shotPeopleFor4k(projectId: string, shotNumber: number): Promise<{ people: Array<{ imageUrl: string; name: string }>; lost: string[] }> {
  const { cast, shots } = await loadProjectCast(projectId);
  const shot = shots?.find((s) => Number(s?.shotNumber) === Number(shotNumber));
  const names = visualCast(shot);
  const { loadStoryLooks } = await import('./repos/series-look-repo');
  const looks = (await loadStoryLooks(projectId))(shotNumber, names, shot?.shotId);
  const people: Array<{ imageUrl: string; name: string }> = [];
  const lost: string[] = [];
  // 知道这一镜是谁就只给他们;不知道(老项目没存剧本)给全部锁定角色 —— 与单镜重生同一规则
  for (const s of subjectReferencesFor(names?.length ? names : undefined, looks ? { ...cast, looks } : cast)) {
    const u = await toEngineRef(s.imageUrl);
    if (u) people.push({ imageUrl: u, name: s.name });
    else lost.push(s.name);
  }
  return { people, lost };
}

/** 给用户看的一句:这次 4K 带上了谁 */
export function seedance4kNotice(shotNumber: number, duration: number, people: ReadonlyArray<{ name: string }>, lost: readonly string[]): string {
  const shown = people.map((p) => (p.name.startsWith('__') ? '主角' : p.name));
  const who = shown.length ? `分镜图作开场画面,并带上这一镜 ${shown.length} 个角色的图(${shown.join('、')})` : '这一镜没有角色图,用分镜图作首帧';
  const miss = lost.length ? `;${lost.map((n) => (n.startsWith('__') ? '主角' : n)).join('、')}的图读不出来,没带上` : '';
  return `🎬 第 ${shotNumber} 镜 4K 重渲启动(Seedance · 4K · ${duration}s,要几分钟)。${who}${miss}`;
}

/**
 * 4K 一条大概花多少(元),出片前过预算、出片后记账用。Seedance 按官方价目:4K 每秒约 19.4 万 token
 * (3840×2160×24/1024)× 这个型号的 4K 单价;可灵 4K 按 v12.215 实测 ¥6 / 5 秒。走网关时以网关账单为准。
 */
export function estimate4kCostCny(engine: Regen4kEngine, durationSec: number, model?: string): number {
  if (engine === 'kling') return Math.round(durationSec * 1.2 * 100) / 100;
  const price = arkModelSpec(model || '').priceYuanPerMTok['4k'] || 31;
  return Math.round(((durationSec * 3840 * 2160 * 24) / 1024) * price / 1e4) / 100;
}
