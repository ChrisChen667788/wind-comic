/**
 * /api/projects/[id]/lipsync/render · v9.7.0 (阶段十六 T1 口型真渲染)
 *
 * GET  → 口型引擎状态(是否配置 + 可用 provider 列表)。
 * POST → 把某镜「真渲染口型」:解析 说话人脸(分镜图)+ 配音音频 + viseme 轨 → 经
 *        lipsync-providers 调度引擎(wav2lip/SadTalker/...)产出对口型视频。
 *
 * 引擎未配置(无 LIPSYNC_API_URL)→ 200 `{configured:false}`(优雅,不报错,UI 提示如何启用)。
 * 素材或授权缺失 → 422 `{ok:false, message}`(可执行提示)。真实渲染消耗算力,留用户环境实测。
 */
import { NextResponse } from 'next/server';
import { readLipReview } from '@/lib/repos/lip-targets';
import { matchesApproval } from '@/lib/lip-targets';
import { createAsset } from '@/lib/repos/asset-repo';
import { persistAsset } from '@/lib/asset-storage';
import { recordCostLog, estimateLipsyncCostCny } from '@/lib/repos/cost-log-repo';
import { dialogueLinesFromShots, planVisemes } from '@/lib/lipsync-plan';
import {
  lipSyncEngineConfigured, listLipSyncProviders, dispatchLipSyncGenerate,
} from '@/lib/lipsync-providers';
import { requireUser, requireProjectAccess } from '@/lib/auth-guard';
import { recordPluginEvent } from '@/lib/plugin-chain-telemetry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SETUP_HINT = '口型引擎未配置 —— 设置 LIPSYNC_API_URL 指向自托管 wav2lip/SadTalker/MuseTalk 服务即可启用(可选 LIPSYNC_API_KEY 鉴权)';

export async function GET(request: Request) {
  // v12.230:只返回引擎能力信息(无项目数据),故不需要项目作用域守卫;
  // 但与 v12.218 给 health/providers 的处理一致 —— 要求登录,避免匿名探测基础设施配置。
  const _g = requireUser(request);
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });
  const configured = lipSyncEngineConfigured();
  const providers = listLipSyncProviders().map((p) => ({ id: p.id, name: p.name, available: (() => { try { return p.available(); } catch { return false; } })() }));
  return NextResponse.json({ configured, providers, hint: configured ? undefined : SETUP_HINT });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!lipSyncEngineConfigured()) {
    return NextResponse.json({ configured: false, ok: false, message: SETUP_HINT });
  }

  const body = (await request.json().catch(() => ({}))) as {
    shotNumber?: number; approval?: unknown; faceUrl?: string; audioUrl?: string;
    visemes?: Array<{ t: number; viseme: string; mouthOpen: number }>;
  };

  // v12.233(对抗复检收尾):此前身份解析失败赋 '__no_auth__' **然后继续执行** ——
  // 即匿名请求照样调用外部 Lipsync 服务(wav2lip/SadTalker)并计费。
  // GET 要登录而 POST 裸奔,读写鉴权不对称。POST 是写操作 + 花钱 → edit 级守卫。
  const _g = await requireProjectAccess(request, id, 'spend');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });
  const userId = _g.userId;

  if (!body || !Number.isSafeInteger(body.shotNumber) || body.faceUrl !== undefined || body.audioUrl !== undefined)
    return NextResponse.json({ok:false, message:'请选择项目内当前分镜和配音，不能替换已审核素材。'}, {status:400});
  const {shots,targets}=await readLipReview(id);
  const target=targets.find(t=>t.shot===body.shotNumber);
  if (!target?.face || !target.audio || target.problems.length)
    return NextResponse.json({ok:false, message:target?.problems.join(' ') || '镜头或台词已变化，请重新核对。'}, {status:422});
  if(!matchesApproval(target,body.approval))
    return NextResponse.json({ok:false, message:'请重新核对当前镜头的单人脸、台词和发送授权。'}, {status:409});
  const faceUrl=target.face, audioUrl=target.audio, faceIsVideo=false;
  const line=dialogueLinesFromShots(shots).find(l=>l.shotNumber===body.shotNumber)!;
  const visemes=Array.isArray(body.visemes) && body.visemes.length ? body.visemes : planVisemes(line);

  // v12.352:口型这一路**一条遥测都没有** —— admin 的 plugin-stats 面板上
  // image/video/tts 三条曲线都在,lipsync 是空的,运维看不到它的成功率与耗时。
  //
  // 为什么不套 `withLipSyncPlugin`(迭代方案里那条):这里**没有「orchestrator 老路径」
  // 可作 fallback** —— lipsync 本来就是走注册表调度的,plugin 与 fallback 会是同一条,
  // 模式(off/shadow/primary)因此毫无意义;而且默认 mode 是 `off`,套上去连遥测都不产生。
  // 光加 wrapper 是花架子,真正缺的是**在真实调用点落账**,与 plugin mode 无关。
  const _lsT0 = Date.now();
  const { result, tried } = await dispatchLipSyncGenerate({ faceUrl, audioUrl, visemes, shotNumber: body.shotNumber, faceIsVideo });
  void recordPluginEvent({
    kind: 'lipsync',
    mode: 'primary',
    outcome: result ? 'primary_hit' : 'primary_fallback',
    provider: result?.provider || tried.find((t) => t.ok)?.id || null,
    latencyMs: Date.now() - _lsT0,
    error: result ? null : tried.map((t) => t.error).filter(Boolean).join(' | ').slice(0, 200),
  });
  if (!result) {
    return NextResponse.json({ configured: true, ok: false, message: '口型渲染失败(引擎链全失败)', tried }, { status: 502 });
  }

  // v9.7.2 写回成片管线:落盘 + 存为该镜 video 资产(新 updated_at → 时间线/分镜自动取最新口型版)。
  let videoUrl = result.videoUrl;
  let writtenBack = false;
  if (typeof body.shotNumber === 'number') {
    try {
      const p = await persistAsset(result.videoUrl, { ext: '.mp4', contentType: 'video/mp4' });
      if (p) videoUrl = p.url;
      await createAsset({
        projectId: id, type: 'video', name: `口型 · 镜 ${body.shotNumber}`,
        data: { source: 'lipsync', speaker: target.speaker, reviewedRevision: target.revision, provider: result.provider, audioUrl, faceUrl, upstreamId: result.upstreamId },
        mediaUrls: [videoUrl], shotNumber: body.shotNumber, version: 1,
      });
      writtenBack = true;
    } catch { /* 写回失败不影响返回渲染结果 */ }
  }

  // v9.7.2 成本记账(T3 自动归类 lipsync);失败不阻断
  await recordCostLog({
    userId, projectId: id, engine: `lipsync-${result.provider}`,
    durationSec: result.durationSec,
    costCny: estimateLipsyncCostCny(result.estCostCny, result.durationSec),
    metadata: { kind: 'lipsync-render', shotNumber: body.shotNumber, provider: result.provider },
  });

  return NextResponse.json({ configured: true, ok: true, shotNumber: body.shotNumber, ...result, videoUrl, writtenBack, tried });
}
