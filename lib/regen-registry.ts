/**
 * lib/regen-registry — 单镜重生也用得上方舟 Seedance(v13.31)。
 *
 * 整片视频在「配了 Seedance、没显式设 PLUGIN_CHAIN_MODE」时先走注册表(lib/plugin-chain-router)。
 * 单镜重生(重拍按钮 / 自动修复,orchestrator.regenerateShot)有自己一条直连 Veo / MiniMax / 可灵 /
 * HappyHorse 的链,从不经过注册表 —— 只配了 Seedance 的人点重拍,拿到的是 Ken Burns 占位片。
 * 这里在那条链上插一档 Seedance:整片先走注册表时它排第一(两条路一致);要首尾帧时排最后
 * (这个接入只做了首帧和角色参考,尾帧交给可灵,可灵不在才轮到它)。
 * 编排器只改一行(< 4500 行的瘦身锁)。MOCK_ENGINES=1 的全封闭在外层(regen-hermetic)照旧生效。
 */
import { videoCharge } from './ark-video-usage';
import { recordCostLog } from './repos/cost-log-repo';
import type { RegenAttempt } from './regen-hermetic';
import { videoChainPrimary } from './plugin-chain-router';
import { getVideoProvider } from './video-providers/registry';
import { lostRefsNotice, noRefsNotice, pluginVideoRefs } from './video-plugin-refs';
import type { VideoGenerateInput } from './video-providers/types';

export interface RegistryRegenCtx {
  billing?: { userId: string; projectId?: string };
  prompt: string;
  frame?: string | null;
  subjects?: ReadonlyArray<{ imageUrl: string; name?: string }>;
  aspectRatio?: string;
  durationSec: number;
  shotNumber?: number;
  /** 要首尾帧(片段重拍锁切镜构图)时 Seedance 排到最后 */
  tailFrame?: boolean;
  /** 给用户看的提示(角色图被拒等) */
  notice?: (text: string) => void;
}

export async function withRegistryRegen(attempts: RegenAttempt[], ctx: RegistryRegenCtx): Promise<RegenAttempt[]> {
  const p = getVideoProvider('seedance-ark');
  if (!p?.available() || !(await videoChainPrimary())) return attempts;
  const seed: RegenAttempt = {
    name: 'seedance-ark',
    gen: async () => {
      // 本机存的图转成内嵌图(Seedance 收);转不了的丢掉,不把站内地址发出去
      const subjects = ctx.subjects || [];
      const pv = await pluginVideoRefs({ firstFrameUrl: ctx.frame || undefined, subjects: subjects.map((s) => s.imageUrl), names: subjects.map((s) => s.name || '') });
      const lost = lostRefsNotice(pv.lost, ctx.shotNumber); if (lost) ctx.notice?.(lost);   // 和整片生成一样:读不出来的角色图要说
      const r = await p.generate({
        prompt: ctx.prompt, firstFrameUrl: pv.firstFrameUrl, subjectReferences: pv.subjectReferences,
        aspectRatio: ctx.aspectRatio as VideoGenerateInput['aspectRatio'], durationSec: ctx.durationSec, label: `regen-shot-${ctx.shotNumber ?? '?'}`,
      });
      if (ctx.billing?.userId && process.env.MOCK_ENGINES !== '1') {
        const charge = videoCharge('seedance-ark', ctx.durationSec, r.arkUsage);
        await recordCostLog({ ...ctx.billing, engine: 'video-seedance-ark', durationSec: ctx.durationSec,
          ...charge, metadata: { ...charge.metadata, shotNumber: ctx.shotNumber, source: 'regenerate' } });
      }
      if (r.refsDropped) ctx.notice?.(noRefsNotice(p.name, ctx.shotNumber, r.refsDropped));
      return r.videoUrl;
    },
  };
  return ctx.tailFrame ? [...attempts, seed] : [seed, ...attempts];
}
