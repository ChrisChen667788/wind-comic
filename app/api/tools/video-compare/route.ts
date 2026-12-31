import { NextRequest, NextResponse } from 'next/server';
import { getUserFromRequest } from '@/app/api/auth/lib';
import { MinimaxService } from '@/services/minimax.service';
import { API_CONFIG } from '@/lib/config';
import { persistAsset } from '@/lib/asset-storage';
import { operatorAccess } from '@/lib/operator-access';
import { checkOmniInput, compareOmni, omniConfigured, omniId } from '@/services/kling-omni.service';
import { toPlainPrompt } from '@/lib/midjourney-params';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Local configuration only. No upstream probe, even with valid credentials.
export async function GET(request: NextRequest) {
  const status = await operatorAccess(request);
  if (status !== 200) return NextResponse.json({ error: 'Admin only' }, { status });
  return NextResponse.json({
    model: omniId, configured: omniConfigured(), demo: process.env.MOCK_ENGINES === '1',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

/**
 * v12.59.0 — 视频引擎「同首帧对比」工具(veo vs minimax vs kling)。
 * 出图一次(共享首帧,隔离变量)→ 每个引擎在同一首帧上各生成一遍 → persistAsset 落 serve-file
 * (dev server 可达上游 CDN,产物变本地 serve URL,便于取回/展示)。仿真人 prompt 内联(禁 3D/CGI)。
 * POST { idea, style?, aspect?, providers?: ['veo','minimax','kling'] }
 */
export async function POST(request: NextRequest) {
  const payload = getUserFromRequest(request);
  if (!payload) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => ({} as any));
  // Do not silently drop a requested cast on the older, mixed-provider endpoint.
  if (body && typeof body === 'object' && ['roles', 'elements', 'element_list', 'element_id', 'contents', 'plan'].some(k => Object.hasOwn(body, k))) {
    return NextResponse.json({ message: '角色主体请使用可灵单镜试拍，不能混入多引擎对比。' }, { status: 400 });
  }
  const idea: string = typeof body?.idea === 'string' ? body.idea.trim() : '';
  const style: string = (body?.style || 'cinematic commercial').toString().slice(0, 80);
  const aspect: string = ['9:16', '16:9', '1:1'].includes(body?.aspect) ? body.aspect : '9:16';
  const providers: string[] = Array.isArray(body?.providers) && body.providers.length
    ? Array.from(new Set<string>(body.providers.filter((p: string) => ['veo', 'minimax', 'kling', omniId].includes(p))))
    : ['veo', 'minimax'];
  if (idea.length < 10) return NextResponse.json({ message: 'idea 至少 10 字' }, { status: 400 });

  if (!providers.length) return NextResponse.json({ message: '请选择支持的对比引擎。' }, { status: 400 });
  const useOmni = providers.includes(omniId);
  if (useOmni) {
    const status = await operatorAccess(request);
    if (status !== 200) return NextResponse.json({ message: '可灵 4.0 对比仅供管理员使用。' }, { status });
    if (process.env.MOCK_ENGINES === '1' || !omniConfigured()) {
      return NextResponse.json({ message: '请核对演示模式和可灵 4.0 专用配置。' }, { status: 409 });
    }
    if (request.headers.get('X-Confirm-Paid-Probes') !== 'yes' || request.headers.get('sec-fetch-site') === 'cross-site') {
      return NextResponse.json({ message: '首帧和视频对比可能分别收费，请先明确确认。' }, { status: 409 });
    }
    if (body.aspect !== undefined && body.aspect !== aspect) {
      return NextResponse.json({ message: '请选择 16:9、9:16 或 1:1。' }, { status: 400 });
    }
  }

  // 仿真人硬 prompt(禁 3D/CGI/octane)
  // v13.9:原来写死 `vertical ${aspect}` —— 横屏 / 方形请求的提示词写着「vertical 16:9」,与画幅字段相反
  const orientation = aspect === '16:9' ? 'horizontal' : aspect === '1:1' ? 'square' : 'vertical';
  const visualFor = (ideaText: string, styleText: string) =>
    `${ideaText}. ${styleText}, ${orientation} ${aspect}. photorealistic, shot on ARRI/RED cinema camera, ` +
    `real human skin with visible pores and fine hair, natural film grain, true-to-life lighting, ` +
    `ultra-detailed, advertising photography. NO 3d render, NO CGI, NO cartoon, NO anime, NO octane render, NO illustration.`;
  // v13.18:Veo / MiniMax / 可灵都不认 MJ 参数语法,用户写的 idea / style 先转纯文本再拼模板 ——
  // 拼好再转,style 里的 `--no blur` 会把后面的「vertical 9:16」当成它的值,改写成「no vertical 9:16」。出图那句原来没转(夹在句中发给 MJ),现在一起转
  const visualPrompt = visualFor(toPlainPrompt(idea), toPlainPrompt(style));
  const motionPrompt =
    `${visualPrompt}\n\nCamera: subtle slow push-in, smooth ease-in-out. ` +
    `Maintain photographic realism, preserve lighting/color of the input image. Avoid morphing, face distortion, hand mutation.`;

  if (useOmni) {
    try { checkOmniInput(motionPrompt, aspect); }
    catch { return NextResponse.json({ message: '请核对画幅和创意长度。' }, { status: 400 }); }
  }

  // ── 出图一次(共享首帧;走图像注册表,issue #11 后续:原来写死 MJ,没配 MJ 就 422)──
  let imageUrl = '';
  try {
    const { generatePreviewFrame } = await import('@/lib/preview-frame');
    imageUrl = (await generatePreviewFrame(visualPrompt, aspect)).imageUrl;
  } catch (e) {
    if (useOmni) return NextResponse.json({ message: '首帧生成失败，未提交视频任务。' }, { status: 422 });
    return NextResponse.json({ message: `出图失败: ${e instanceof Error ? e.message : e}`.slice(0, 200) }, { status: 422 });
  }
  const imgPersist = /^https?:/.test(imageUrl) ? await persistAsset(imageUrl, { ext: '.png' }).catch(() => null) : null;
  // 首帧存在本机时:MiniMax / 可灵转成内嵌图再发(它们收);Veo 只收公网地址 —— 这一路说清楚没法对比,不偷偷按纯文字出
  const { toEngineImage } = await import('@/lib/first-frame');
  const engineFrame = toEngineImage(imageUrl) || imageUrl;

  // ── 每引擎在同一首帧上各出一遍 ──
  const results: Array<{ provider: string; ok: boolean; videoUrl?: string; error?: string; ms: number }> = [];
  for (const p of providers) {
    const t0 = Date.now();
    try {
      let url = '';
      if (p === 'veo') {
        const { VeoService, hasVeo } = await import('@/services/veo.service');
        if (!hasVeo()) throw new Error('veo 未配置');
        if (!/^https?:/.test(imageUrl)) throw new Error('Veo 只收公网图片地址,这次的首帧存在本机(配 S3 等对象存储后可比)');
        url = await new VeoService().generateVideo(imageUrl, motionPrompt, { duration: 5, aspectRatio: aspect });
      } else if (p === 'minimax') {
        if (!API_CONFIG.minimax.apiKey) throw new Error('minimax 未配置');
        url = await new MinimaxService().generateVideo(engineFrame, motionPrompt, { duration: 5, aspectRatio: aspect });
      } else if (p === omniId) {
        url = await compareOmni(engineFrame, motionPrompt, aspect);
      } else if (p === 'kling') {
        const { KlingService, hasKling } = await import('@/services/kling.service');
        if (!hasKling()) throw new Error('kling 未配置');
        url = await new KlingService().generateVideo(engineFrame, motionPrompt, { duration: 5, aspectRatio: aspect });
      }
      if (!url) throw new Error('空 videoUrl');
      const persisted = await persistAsset(url, { ext: '.mp4' }).catch(() => null);
      results.push({ provider: p, ok: true, videoUrl: persisted?.url || url, ms: Date.now() - t0 });
    } catch (e) {
      results.push({ provider: p, ok: false, error: `${e instanceof Error ? e.message : e}`.slice(0, 180), ms: Date.now() - t0 });
    }
  }

  return NextResponse.json({ ok: true, imageUrl: imgPersist?.url || imageUrl, prompt: visualPrompt.slice(0, 200), results });
}
