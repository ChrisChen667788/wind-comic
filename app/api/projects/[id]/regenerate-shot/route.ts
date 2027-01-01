import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { NextRequest, NextResponse } from 'next/server';
import { isDemoMode } from '@/services/demo-orchestrator';
import { getDbDriver } from '@/lib/db-driver';
import { requireProjectAccess } from '@/lib/auth-guard';
import { storyboardText } from '@/lib/storyboard-text';
import { getLatestStoryboard } from '@/lib/repos/asset-repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 从资产库取指定镜头的分镜图 URL（storyboard 类型 + shot_number 匹配）
 *  v2.9: 优先拿 persistent_url —— 重生成很可能发生在几天之后,CDN 早过期了
 *  v13.10:同镜多行时取哪一行由 getLatestStoryboard 统一判定(原来各自写 ORDER BY updated_at DESC) */
async function getStoryboardImageUrl(projectId: string, shotNumber: number): Promise<string> {
  try {
    const row = await getLatestStoryboard(projectId, shotNumber);
    if (!row) return '';
    if (row.persistent_url) return row.persistent_url;
    const urls: string[] = JSON.parse(row.media_urls || '[]');
    return urls[0] || '';
  } catch (e) {
    console.warn('[regenerate-shot] failed to load storyboard asset:', e);
    return '';
  }
}

/**
 * v12.337:读这一镜**原本的描述**(最新那行分镜资产的文字,v13.9 起经 storyboardText 取)。
 * 自然语言改单镜必须在它的基础上合并 —— 见 lib/shot-edit-merge 的说明。
 */
async function getStoryboardDescription(projectId: string, shotNumber: number): Promise<string> {
  try {
    const row = await getLatestStoryboard(projectId, shotNumber);
    // v13.9:重生分镜图 / 九宫格选定插入的新行只有 data.prompt,只认 description 时这里读到空串,
    // 「改一镜」就退化成「只按你这句话重画」。两种存法由 storyboardText 统一判定。
    return storyboardText(row?.data);
  } catch (e) {
    console.warn('[regenerate-shot] failed to load shot description:', e);
    return '';
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withBudgetHold(hold => postWithBudget(request, { params }, hold));
}

async function postWithBudget(request: NextRequest, { params }: { params: Promise<{ id: string }> }, hold: BudgetHold) {
  const { id: projectId } = await params;
  const { shotNumber, duration, description, videoProvider, cameraMovement, editNote } = await request.json();

  // v12.312:**此前完全无鉴权**。下面那段预算护栏写的是「有登录态才检查」——
  // 于是匿名请求 uid 为空,**既跳过预算也没有任何归属校验**,可对任意 projectId
  // 循环触发真实付费视频生成(单次 ¥0.5–3),烧平台配额且不计费到任何账户,项目属主毫无感知。
  // 单镜重生属写操作,要 editor 权限。
  const _g = await requireProjectAccess(request, projectId, 'spend');
  if (!_g.ok) return NextResponse.json({ error: _g.message }, { status: _g.status });

  if (!shotNumber) {
    return NextResponse.json({ error: '请指定镜头编号' }, { status: 400 });
  }

  // v12.207:预算护栏 —— 此前本路由(项目页单镜重生)完全绕过 assertBudget,反复重生可无上限烧钱。
  // 有登录态才检查(与全局 /api/regenerate-shot 同哲学);超限返 402,不进 SSE。
  {
    const { getUserFromRequest } = await import('../../../auth/lib');
    const uid = getUserFromRequest(request)?.sub;
    if (uid) {
      const { assertBudget } = await import('@/lib/budget-enforce');
      const { pipelineCostForBudget } = await import('@/lib/mock-cost'); // v13.6:零 key 演示(无可用真引擎)估 0,其余照常估价
      const pending = pipelineCostForBudget({ shotCount: 1, videoShots: 1, videoProvider, secondsPerShot: 8, skipImages: true });
      const b = await assertBudget({ userId: uid, pendingCostCny: pending, hold });
      if (!b.allow) return NextResponse.json({ error: b.guard.message, code: 'budget_exceeded', guard: b.guard }, { status: 402 });
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start: (controller) => hold.run(async () => {
      const send = (type: string, data: any) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, data })}\n\n`));
      };

      try {
        send('status', { message: `正在为您重新生成分镜 ${shotNumber} 的视频，时长设定为 ${duration || 10} 秒。` });

        if (isDemoMode()) {
          // Demo 模式：模拟重生成
          await new Promise(r => setTimeout(r, 2000));
          send('progress', { shotNumber, progress: 50 });
          await new Promise(r => setTimeout(r, 1500));

          const mockUrl = `data:image/svg+xml,${encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs><linearGradient id="rg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#6b21a8"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs><rect width="640" height="360" fill="url(#rg)"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="rgba(255,255,255,0.7)" font-family="system-ui" font-size="24">Shot ${shotNumber} v2 (${duration || 10}s)</text></svg>`
          )}`;

          send('complete', {
            shotNumber,
            videoUrl: mockUrl,
            duration: duration || 10,
            version: 2,
          });
        } else {
          // 真实模式：调用视频生成服务（优先 Veo 3.1）
          const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
          const orchestrator = new HybridOrchestrator();
          orchestrator.setUserId?.(_g.userId);

          // v2.9 + v12.132(issue #2 Bug B):贯通画风 + 角色参考(此前只读 style_id,漏角色参考)
          try {
            const { parseProjectContext, applyProjectContext, PROJECT_CONTEXT_COLUMNS } = await import('@/lib/orchestrator-project-context');
            const row = await getDbDriver().get(`SELECT ${PROJECT_CONTEXT_COLUMNS} FROM projects WHERE id = ?`, [projectId]) as any;
            applyProjectContext(orchestrator, parseProjectContext(row));
          } catch {}

          // 构建分镜数据 —— imageUrl 从资产库取出原分镜图，用于 I2V 首帧锚定
          const imageUrl = await getStoryboardImageUrl(projectId, shotNumber);
          if (imageUrl) {
            console.log(`[regenerate-shot] using stored storyboard frame: ${imageUrl.slice(0, 80)}...`);
          } else {
            console.log(`[regenerate-shot] no stored frame for shot ${shotNumber}, falling back to T2V`);
          }
          // v12.141(P0-1):每镜运镜覆盖 —— preset id/自由文本 → 专业运镜指令拼进视频 prompt
          const { resolveCameraMovementPrompt } = await import('@/lib/prompt-templates');
          const cameraPrompt = resolveCameraMovementPrompt(cameraMovement);
          // v12.337:自然语言改单镜。**只有传了 editNote 才走合并**,老调用方(项目页)
          // 传 description 的路径一字未动 —— 零回归。
          // 陷阱备忘:这里的 prompt **就是整条视频提示词**,若把「改成夜景」当 description
          // 直接传进来,原镜的人物/场景/动作会被整个抹掉,而且会「成功」返回、不报任何错。
          // v13.9:没传 description 时一律回库取这一镜的分镜文字。原来只有带 editNote 才回库 ——
          // 创建页「重试镜头 N」只发 { shotNumber },于是那条重试每次都给视频引擎发空提示词。
          let baseDescription = description || await getStoryboardDescription(projectId, shotNumber);
          let mergeNote = '';
          if (typeof editNote === 'string' && editNote.trim()) {
            const { mergeShotEdit, describeMerge } = await import('@/lib/shot-edit-merge');
            const merged = mergeShotEdit(baseDescription, editNote);
            baseDescription = merged.prompt;
            mergeNote = describeMerge(merged);
            send('status', { message: mergeNote });
            if (merged.mode === 'noteOnly') {
              console.warn(`[regenerate-shot] v12.337 镜 ${shotNumber} 找不到原描述,按 note 单独重画`);
            }
          }
          const storyboard = {
            shotNumber,
            imageUrl,
            prompt: [baseDescription, cameraPrompt].filter(Boolean).join('. '),
          };
          if (cameraPrompt) console.log(`[regenerate-shot] v12.141 运镜覆盖: ${String(cameraMovement).slice(0, 30)}`);

          const provider = videoProvider || 'veo';
          send('progress', { shotNumber, progress: 20, provider });

          const result = await orchestrator.regenerateShot(shotNumber, storyboard, {
            duration: duration || 8,
            videoProvider: provider,
            projectId, // v12.440:让重生读到导演台站位
          });

          // v12.343:生成完必须**落盘 + 落库**。原实现只把 videoUrl 从 SSE 吐出去就完了 ——
          // 而唯一的调用方(create 页「重试镜头 N」)是 `fetch(...).catch(() => {})`,
          // 连响应都不读。于是每次重试都真花钱生成一条视频,然后**没有任何人保存它**:
          // 资产表没有记录、磁盘没有文件、刷新页面就没了。
          // 引擎返回的还是会过期的外链,即便前端存了也只能撑几天(owner 的老素材就是这么没的)。
          // v12.344:编排器在所有引擎都失败时会回落成 Ken Burns animatic(静止分镜图做缓推),
          // 并如实返回 isAnimatic:true —— 但这个标记原来**到 API 边界就被丢掉了**,
          // complete 事件不带它。于是前端和脚本都把「静止图动画」当成真视频,是个假绿。
          const isAnimatic = (result as { isAnimatic?: boolean }).isAnimatic === true;
            // v12.377:降级原因也要过边界。v12.344 让 isAnimatic 走了出来,
            // 但「为什么降级」仍留在 server 的 stdout 里 —— 调用方只能靠
            // 「出现占位片」倒推「额度耗尽」,一次网络抖动就白费一天额度。
            const engineFailures = (result as { engineFailures?: Array<{ engine: string; error: string }> }).engineFailures;
          let savedUrl = result.videoUrl;
          try {
            const { persistAsset } = await import('@/lib/asset-storage');
            const { upsertAsset } = await import('@/lib/repos/asset-repo');
            const persisted = await persistAsset(result.videoUrl).catch(() => null);
            if (persisted?.url) savedUrl = persisted.url;
            else console.warn(`[regenerate-shot] 落盘失败,回退外链(会过期):${String(result.videoUrl).slice(0, 80)}`);
            await upsertAsset({
              projectId, type: 'video', name: `Shot ${shotNumber}`, shotNumber,
              mediaUrls: [savedUrl],
              persistentUrl: persisted?.url || null,
              data: {
                duration: result.duration || 8, provider,
                // 落库也要记 —— 否则下次「续跑」看到盘上有文件就跳过,
                // 占位片会被永久当成成片。
                isAnimatic,
                regenerated: true, regeneratedAt: new Date().toISOString(),
              },
            });
          } catch (e) {
            // 存不下不该让这一镜白跑 —— 至少把 URL 交给调用方
            console.warn('[regenerate-shot] 保存视频资产失败:', e instanceof Error ? e.message : e);
          }

          send('complete', {
            shotNumber,
              engineFailures,   // v12.377:降级时带上各引擎的真实报错
              
            videoUrl: savedUrl,
            duration: result.duration || 8,
            version: 2,
            isAnimatic,
            ...(isAnimatic ? { degradedReason: '所有视频引擎均不可用(额度耗尽/欠费),已用分镜图生成 Ken Burns 动态占位 —— 不是 AI 生成的视频' } : {}),
          });
        }
      } catch (error) {
        send('error', { message: error instanceof Error ? error.message : '重生成失败' });
      }

      controller.close();
    }),
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
