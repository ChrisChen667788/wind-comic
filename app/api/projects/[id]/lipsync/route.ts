/**
 * /api/projects/[id]/lipsync · v9.6.2 (阶段十六 T1 配音口型)
 *
 * GET 项目级口型规划 —— 从剧本分镜抽对白 → viseme 关键帧轨 + 可对齐度评分 + 整片就绪度
 * (`lib/lipsync-plan`)。只读,供「配音口型」视图驱动嘴部动画预览 + 提示哪些对白镜口型对不上
 * (画外音 / 景别过远 / 台词溢出)。非破坏性,不改任何生成行为。
 *
 * Auth: 与其它项目级只读报告端点(consistency / publish-readiness)一致,要求项目查看权限。
 */
import { readLipReview } from '@/lib/repos/lip-targets';
import { dialogueLinesFromShots, buildLipSyncPlan } from '@/lib/lipsync-plan';
import { NextResponse } from 'next/server';
import { requireProjectAccess } from '@/lib/auth-guard';

export const runtime = 'nodejs';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,
  // 未系统复扫 projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, id, 'view');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });


  const canSpend = (await requireProjectAccess(request,id,'spend')).ok;
  const { shots,targets }=await readLipReview(id);
  const lines = dialogueLinesFromShots(shots);
  const plan = buildLipSyncPlan(lines);

  return NextResponse.json({ projectId: id, plan, targets, canSpend, totalShots: shots.length });
}
