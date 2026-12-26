/**
 * /api/u2v/stream  · v4.1.4
 *
 * SSE 版单图生视频. POST { imageUrl(http), prompt, duration, cameraPreset }.
 * 实时推进度: submit → rendering(估算+Kling真实) → done{videoUrl} / error.
 *
 * 对比同步 /api/u2v: done/error 即时到达前端 (不必等阻塞 fetch 整个返回),
 * 进度环从"纯时间估算"升级成"真实生命周期 + Kling 真实 onProgress".
 */
import { videoAdmissionCny, recordU2V } from '@/lib/u2v-cost';
import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { NextRequest } from 'next/server';
import { assertBudget } from '@/lib/budget-enforce';
import { checkPlan, planRejection, requiredTierForVideoDuration } from '@/lib/plan-gate';
import { routeVideoByDuration } from '../route';
import { createSSEResponse } from '@/lib/sse';
import { checkAndSanitize } from '@/lib/prompt-guardrails';
import { enhanceU2VMotionPrompt } from '@/lib/prompt-templates';
import { toPlainPrompt } from '@/lib/midjourney-params';
import { guardPaidEndpoint } from '@/lib/paid-endpoint-guard';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 360;

const EXPECTED: Record<number, number> = { 5: 120, 6: 120, 10: 150, 15: 180 };

export async function POST(request: NextRequest) {
  return withBudgetHold(hold => postWithBudget(request, hold));
}

async function postWithBudget(request: NextRequest, hold: BudgetHold) {
  // v12.232(对抗复检 CRITICAL 补漏):此前**零鉴权零预算** —— Minimax/Kling 图生视频,单次 ¥0.5–3,
  // 匿名循环调用即可持续烧额度。登录 + 预算一并前置,拦下才花钱。
  const _pg = await guardPaidEndpoint(request, { pendingCostCny: 1.8, hold });
  if (!_pg.ok) return _pg.response;
  let body: any = {};
  try { body = await request.json(); } catch {}
  const imageUrl: string = typeof body?.imageUrl === 'string' ? body.imageUrl.trim() : '';
  const rawPrompt: string = typeof body?.prompt === 'string' ? body.prompt : '';
  const duration: number = [5, 6, 10, 15].includes(Number(body?.duration)) ? Number(body.duration) : 5;
  const cameraPreset: string | null = typeof body?.cameraPreset === 'string' ? body.cameraPreset : null;

  // 校验 (与同步路由一致的护栏)
  if (!/^https?:\/\//i.test(imageUrl)) {
    return new Response(JSON.stringify({ error: 'imageUrl 必须是 http(s) (先经 /api/upload 落地)' }), { status: 400 });
  }
  const tier = requiredTierForVideoDuration(duration);
  if (tier !== 'free') {
    const gate = await checkPlan(request, tier);
    if (!gate.ok) return planRejection(gate.current, gate.required);
    const b = await assertBudget({ userId: _pg.userId, pendingCostCny: videoAdmissionCny(duration), hold });
    if (!b.allow) return NextResponse.json({ error: b.guard.message, code: 'budget_exceeded', guard: b.guard }, { status: 402 });
  }
  const verdict = checkAndSanitize(rawPrompt, { task: 'u2v-motion' });
  if (!verdict.ok) {
    return new Response(JSON.stringify({ error: verdict.userMessage, category: verdict.category }), { status: 400 });
  }
  // 镜头语言增强 (与同步路由一致);v13.18:先去掉 MJ 参数语法,同步路由同一处理
  const prompt = enhanceU2VMotionPrompt(toPlainPrompt(verdict.sanitized), cameraPreset || undefined);

  return createSSEResponse(async (send, signal) => hold.run(async () => {
    // v12.239(第五轮对抗复检):客户端断开后此前仍会把 Minimax/Kling 跑完并计费 ——
    // 已登录用户反复「发起→立刻断开」即可堆积付费调用。现在断开即停心跳并提前收手。
    if (signal.aborted) return;
    send({ event: 'progress', data: { phase: 'submit', pct: 4, msg: '提交任务…' } });

    // 服务端时间估算定时器 (minimax/vidu 无原生进度; Kling 会用真实回调覆盖)
    const expected = EXPECTED[duration] || 120;
    const t0 = Date.now();
    let lastRealPct = 0;
    const timer = setInterval(() => {
      if (signal.aborted) { clearInterval(timer); return; } // 断开即停,别再空推帧
      const sec = (Date.now() - t0) / 1000;
      const est = 95 * (1 - Math.exp(-sec / (0.4 * expected)));
      const pct = Math.max(lastRealPct, Math.min(95, est));
      send({ event: 'progress', data: { phase: 'rendering', pct: Math.round(pct), elapsed: Math.round(sec) } });
    }, 1000);

    try {
      const output = await routeVideoByDuration(imageUrl, prompt, duration, (pct) => {
        // Kling 真实进度: 映射到 5-95 区间, 单调不回退
        const mapped = 5 + Math.max(0, Math.min(100, pct)) * 0.9;
        lastRealPct = Math.max(lastRealPct, mapped);
        send({ event: 'progress', data: { phase: 'rendering', pct: Math.round(lastRealPct), real: true } });
      });
      clearInterval(timer);
      const { videoUrl, model } = output;
      if (!videoUrl) throw new Error('视频生成失败');
      await recordU2V(_pg.userId, 'u2v-stream', duration, output);
      if (signal.aborted) {
        console.warn('[u2v/stream] 客户端已断开,结果不再回传(费用已发生,记账照常)');
        return;
      }
      send({ event: 'done', data: { pct: 100, videoUrl, model, duration: output.duration } });
    } catch (e) {
      clearInterval(timer);
      send({ event: 'error', data: { error: '生成失败' } });
    }
  }), { upstreamSignal: request.signal });
}
