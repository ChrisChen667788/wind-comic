/**
 * POST /api/projects/[id]/regenerate-shot-4k · v2.16 P1.3
 *
 * 真 4K per-shot 重新渲染,而不是 export 路径的 ffmpeg 上采样。v13.31 起配了方舟 Seedance 就用它(2.0 / 2.5 标准版出 4K,
 * 分镜图作开场画面 + 这一镜每个人的图);没配才用可灵 kling-v3 的 4k 档(只收首帧)。见 lib/regen-4k-engine。
 * v13.30:原来发的是已下线的 kling-v1-6 + 可灵不认的 mode 'professional',这条路从没出过片(见 kling.service)。
 * 首帧 = 这一镜的分镜图(照着用户的角色图画的);本机存储时转成内嵌图再发(原来原样发站内地址,可灵打不开)。
 *
 * 入参: { shotNumber, prompt?, duration? }
 *   - shotNumber: 必须, 1-based
 *   - prompt: 可选, 不传则用现有 storyboard prompt
 *   - duration: 可选, 默认 5, 上限 10
 *
 * Plan-gate: pro+ (4K 单镜头 60-90s, 比 1080p 贵 3-5x; 不让 free/creator 用)
 *
 * 出参 (SSE 流):
 *   { type: 'status', data: { message } }
 *   { type: 'progress', data: { progress } }   - 0..100
 *   { type: 'completed', data: { videoUrl, model, durationSec } }
 *   { type: 'error', data: { error } }
 */

import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { NextRequest } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { updateAssetBySelector, getLatestStoryboard } from '@/lib/repos/asset-repo';
import { KlingService } from '@/services/kling.service';
import { API_CONFIG } from '@/lib/config';
import { checkPlan, planRejection } from '@/lib/plan-gate';
import { requireProjectAccess } from '@/lib/auth-guard';
import { NextResponse } from 'next/server';
import { normalizeVideoAspect } from '@/lib/video-aspect';
import { parseProjectAspect } from '@/lib/orchestrator-project-context';
import { storyboardText } from '@/lib/storyboard-text';
import { toPlainPrompt } from '@/lib/midjourney-params';
import { toEngineImage } from '@/lib/first-frame';
import { noRefsNotice } from '@/lib/video-plugin-refs';
import { SeedanceArkService } from '@/services/seedance-ark.service';
import { estimate4kCostCny, pick4kEngine, seedance4kModel, seedance4kNotice, shotPeopleFor4k } from '@/lib/regen-4k-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 900; // 15 分钟 — 4K 单镜头慢

async function getStoryboardForShot(
  projectId: string,
  shotNumber: number,
): Promise<{ imageUrl: string; prompt: string } | null> {
  try {
    // v13.10:同镜多行时取哪一行由 getLatestStoryboard 统一判定(原来自己写 ORDER BY updated_at DESC)
    const row = await getLatestStoryboard(projectId, shotNumber);
    if (!row) return null;
    const urls: string[] = JSON.parse(row.media_urls || '[]');
    const imageUrl = row.persistent_url || urls[0] || '';
    if (!imageUrl) return null;
    // v13.9:原来取的是资产名(「镜头 3」)—— 4K 重渲发给可灵的运动提示词就只有这几个字,
    // 而上面注释一直写着「不传则用现有 storyboard prompt」。分镜文字有两种存法,统一由 storyboardText 取;
    // 资产名只在一个字都读不到时兜底。
    return { imageUrl, prompt: storyboardText(row.data) || row.name || `Shot ${shotNumber}` };
  } catch (e) {
    console.warn('[regen-4k] DB read failed:', e);
    return null;
  }
}

/** v12.467:项目画幅 → 视频引擎三档(读不到按 16:9,与编排器默认一致) */
async function projectVideoAspect(projectId: string): Promise<'16:9' | '9:16' | '1:1'> {
  try {
    const row = await getDbDriver().get('SELECT aspect FROM projects WHERE id = ?', [projectId]) as { aspect?: string | null } | undefined;
    return normalizeVideoAspect(parseProjectAspect(row?.aspect));
  } catch {
    return '16:9';
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withBudgetHold(hold => postWithBudget(request, { params }, hold));
}

async function postWithBudget(request: NextRequest, { params }: { params: Promise<{ id: string }> }, hold: BudgetHold) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'spend');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });


  // Plan-gate 必须 pro+ — 4K 重渲是高价位功能
  const gate = await checkPlan(request, 'pro');
  if (!gate.ok) {
    console.warn(`[regen-4k] plan-gate blocked: user=${gate.userId} tier=${gate.current}`);
    return planRejection(gate.current, gate.required);
  }

  let body: any = {};
  try { body = await request.json(); } catch { /* swallow */ }

  const shotNumber = Number(body?.shotNumber);
  if (!Number.isInteger(shotNumber) || shotNumber < 1) {
    return new Response(JSON.stringify({ error: 'shotNumber 必须是 ≥1 的整数' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const customPrompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 500) : '';
  const duration = body?.duration === 10 ? 10 : 5;

  const storyboard = await getStoryboardForShot(projectId, shotNumber);
  if (!storyboard) {
    return new Response(
      JSON.stringify({ error: `第 ${shotNumber} 镜的分镜图找不到, 无法 4K 重渲 (建议先跑通该镜分镜)` }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // v13.31:配了方舟 Seedance 就用它(出 4K、还收角色图);没配才用可灵(只收首帧)
  const engine = pick4kEngine(process.env, API_CONFIG.keling.apiKey);
  if (!engine) {
    return new Response(
      JSON.stringify({ error: '4K 重渲要配 SEEDANCE_ARK_API_KEY(方舟 Seedance,带角色图)或 KELING_API_KEY(可灵 kling-v3,只带首帧)' }),
      { status: 422, headers: { 'Content-Type': 'application/json' } },
    );
  }
  const ark4k = seedance4kModel();
  if (engine === 'seedance' && !ark4k.ok) {
    return new Response(
      JSON.stringify({ error: `Seedance 型号 ${ark4k.model} 不出 4K —— 把 SEEDANCE_ARK_4K_MODEL 设成 2.0 或 2.5 标准版` }),
      { status: 422, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 单次 4K 几块到二十几块钱:和别的花钱接口一样先过预算(原来这条不查也不记账)
  const est4k = estimate4kCostCny(engine, duration, ark4k.model);
  if (_g.userId) {
    const { assertBudget } = await import('@/lib/budget-enforce');
    const b = await assertBudget({ userId: _g.userId, pendingCostCny: est4k, hold });
    if (!b.allow) return NextResponse.json({ error: b.guard.message, code: 'budget_exceeded', guard: b.guard }, { status: 402 });
  }

  // 本机存的分镜图外面打不开 —— 读出来转成内嵌图(公网地址原样)
  const engineFrame = toEngineImage(storyboard.imageUrl);
  if (!engineFrame) {
    return new Response(
      JSON.stringify({ error: `第 ${shotNumber} 镜的分镜图读不出来(文件不在了或不是图片),无法 4K 重渲` }),
      { status: 422, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start: (controller) => hold.run(async () => {
      const send = (type: string, data: any) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, data })}\n\n`));
      };

      try {
        const t0 = Date.now();
        // v12.440:4K 重渲绕开编排器直调引擎,同样要带导演台站位(与单镜重生同一注入口)
        const { withStageDirective } = await import('@/lib/stage-scene-store');
        // v13.9:分镜文字是给 MJ 出图写的(`--ar 16:9 --no text …`),视频引擎只收纯文本 —— 与单镜重生同一处理
        const videoPrompt = await withStageDirective(projectId, shotNumber, toPlainPrompt(customPrompt || storyboard.prompt));
        const onProgress = (progress: number, status?: string) => { send('progress', { progress, status, shotNumber }); };
        let videoUrl: string;
        let engineLabel: string;
        let costCny = est4k;
        let completionTokens: number | undefined;
        if (engine === 'seedance') {
          const { people, lost } = await shotPeopleFor4k(projectId, shotNumber);
          send('status', { message: seedance4kNotice(shotNumber, duration, people, lost) });
          const r = await new SeedanceArkService().generateVideo(videoPrompt, {
            firstFrame: engineFrame, subjects: people, aspectRatio: await projectVideoAspect(projectId), durationSec: duration,
            // 轮询总时长要短于这条路由的 maxDuration(900 秒),否则路由先断、片子出来了也存不进库(实测 2.5 的 4K 约 5.5 分钟)
            resolution: '4k', model: ark4k.model, maxPolls: Math.floor((maxDuration - 60) / 5), onProgress,
          });
          videoUrl = r.videoUrl;
          engineLabel = `seedance-4k:${r.model}`;
          if (r.refsDropped) send('status', { message: noRefsNotice('Seedance', shotNumber, r.refsDropped) });
          costCny = r.estCostCny ?? est4k;
          completionTokens = r.completionTokens;
        } else {
          send('status', {
            message: `🎬 第 ${shotNumber} 镜 4K 重渲启动(可灵 kling-v3 · 4K · ${duration}s,要几分钟)。首帧用这一镜的分镜图 —— 它是照着你的角色图画的;可灵这个接口不另收角色图`,
          });
          videoUrl = await new KlingService().regenerateShotAt4K(engineFrame, videoPrompt, {
            duration,
            aspectRatio: await projectVideoAspect(projectId), // v12.467:9:16 项目 4K 重渲也要竖屏
            onProgress,
          });
          engineLabel = 'kling-v3-4k';
        }

        const elapsedMs = Date.now() - t0;
        if (_g.userId) {
          const { recordCostLog } = await import('@/lib/repos/cost-log-repo');
          await recordCostLog({ userId: _g.userId, projectId, engine: `video-${engineLabel}`, resolution: '4k', durationSec: duration, costCny, metadata: { shotNumber, completionTokens } });
        }
        console.log(`[regen-4k] shot ${shotNumber} done in ${elapsedMs}ms → ${videoUrl.slice(0, 80)}`);

        // v12.347:注释写「持久化」,做的却是把**可灵返回的外链**直接当 persistentUrl 存。
        // 4K 重渲是收费的高成本操作,产物反而是最不该几天后 403 的那一份。
        const { persistAsset } = await import('@/lib/asset-storage');
        const p4k = await persistAsset(videoUrl).catch(() => null);
        if (!p4k) console.warn(`[regen-4k] 落盘失败,回退外链(会过期):${String(videoUrl).slice(0, 80)}`);
        try {
          await updateAssetBySelector(
            projectId, { type: 'video', shotNumber },
            { mediaUrls: [p4k?.url || videoUrl], persistentUrl: p4k?.url || null, data: { quality: '4k', engine: engineLabel, regeneratedAt: new Date().toISOString() } },
          );
        } catch (e) {
          console.warn('[regen-4k] DB update failed (non-fatal):', e);
        }

        send('completed', {
          videoUrl,
          shotNumber,
          model: engineLabel,
          quality: '4k',
          durationSec: duration,
          elapsedMs,
        });
        controller.close();
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : String(e);
        console.error(`[regen-4k] shot ${shotNumber} failed:`, errMsg);
        send('error', { error: errMsg, shotNumber });
        controller.close();
      }
    }),
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}
