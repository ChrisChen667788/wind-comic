/**
 * POST /api/projects/[id]/export-jianying · 阶段三十 v12.38.0
 *
 * 把成片(各镜片段 + 配音 + BGM + 字幕)导出成剪映 draft_content.json + draft_meta_info.json,
 * 国内团队下载后放进剪映草稿目录即可二剪。登录 + 属主守卫。
 *
 * body: { name?, width?, height?, fps?, clips:[{name?,path,durationSec}], voiceovers?, bgm?, subtitles? }
 *   width / height / fps 不给 → 项目成片的画布与帧率(v13.17 / v13.13)
 * 200 → { ok, draftContent, draftMeta, notes }
 *
 * 诚实:剪映 ≤5.9(6+ 加密);path 需本地可达;schema 社区逆向,导入前请在真剪映验证(见 lib/jianying-export 注释)。
 */
import { NextRequest, NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { getUserFromRequest } from '../../../auth/lib';
import { buildJianYingDraft, buildJianYingMeta, type JyClip, type JyAudio, type JySubtitle } from '@/lib/jianying-export';
import { auditAssetsForExport, exportAuditNote } from '@/lib/export-audit';
import { projectFilmFps } from '@/lib/project-format-store';
import { probeStoredSize, sourceSize } from '@/lib/jianying-size';
import { buildCanvasFit } from '@/lib/video-reframe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload?.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let aspect: string | null | undefined;
  try {
    const p = await getDbDriver().get('SELECT user_id, aspect FROM projects WHERE id = ?', [id]) as { user_id?: string; aspect?: string | null } | undefined;
    if (p?.user_id && p.user_id !== payload.sub) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    aspect = p?.aspect;
  } catch { return NextResponse.json({ error: '无法核对项目权限' }, { status: 503 }); }

  let body: {
    name?: string; width?: number; height?: number; fps?: number;
    clips?: JyClip[]; voiceovers?: JyAudio[]; bgm?: { path: string; durationSec?: number }; subtitles?: JySubtitle[];
  };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const clips = (body.clips || []).filter((c) => c && typeof c.path === 'string' && c.path.length > 0);
  if (clips.length === 0) return NextResponse.json({ error: 'clips required(至少一个含 path 的片段)' }, { status: 400 });

  // v13.17:没显式给宽高时用项目成片画布(与合成器同一个 buildCanvasFit);修前缺省 1920×1080,竖屏项目的草稿也是横的
  const canvas = buildCanvasFit(aspect || '16:9');
  const draftContent = buildJianYingDraft({
    // v13.13:没显式给 fps 时用项目成片帧率(修前缺省 30,而成片是 24 / 25 / 30 里项目选的那个)
    name: body.name, width: body.width || canvas.w, height: body.height || canvas.h, fps: body.fps ?? (await projectFilmFps(id)),
    clips, voiceovers: body.voiceovers, bgm: body.bgm, subtitles: body.subtitles,
  });
  const draftMeta = buildJianYingMeta(
    String(draftContent.name || 'Wind Comic 导出'),
    String(draftContent.id || ''),
    Number(draftContent.duration || 0),
  );

  // v12.429:剪映草稿是 JSON,能直接把人读的那句话带进去(不像二进制只能走响应头)。
  const { listAssetsByType, listLatestStoryboards } = await import('@/lib/repos/asset-repo');
  const auditRows = [
    // v13.10:分镜每镜只算当前那行 —— 已被重生 / 选定替换的旧行不在交付物里,算进去就是谎报示意图
    ...(await listLatestStoryboards(id)),
    ...(await listAssetsByType(id, 'video')),
    ...(await listAssetsByType(id, 'final_video')),
  ];
  const audit = auditAssetsForExport(auditRows as any);
  const placeholderNote = exportAuditNote(audit);

  return NextResponse.json({
    placeholderAudit: { count: audit.placeholders, shots: audit.shots, note: placeholderNote },
    ok: true,
    draftContent,
    draftMeta,
    notes: [
      '按剪映 ≤5.9 社区格式生成，客户端导入未验证',
      '请先准备本机素材，逐一核对 path 字段，并避免公开原路径',
      '把 draftContent 存为 draft_content.json、draftMeta 存为 draft_meta_info.json,放进剪映草稿文件夹',
      'schema 系社区逆向,首次导入请在剪映里校验时间轴',
    ],
  });
}

/**
 * v12.349:GET —— 服务端直接从项目资产组装草稿并下载。
 *
 * 原来只有 POST,而且要调用方自己把 `clips[{path,durationSec}]` 拼好。**没有任何前端调它** ——
 * 端点造好了两个月没接线。不接线的原因也很实在:调用方拿不到「剪映打得开的路径」,
 * 它手里只有 `/api/serve-file?key=…`,那是 HTTP URL,剪映不认。
 *
 * 关键在于**本项目是本机跑的** —— 素材就在 `data/storage/assets/` 下,
 * 剪映和本应用在同一台机器上,所以**绝对路径直接可用**。这一步只有服务端做得了。
 *
 * `?file=content` → draft_content.json;`?file=meta` → draft_meta_info.json。
 * 两次下载,与既有 EDL/AAF 的 Content-Disposition 模式一致(不引入打包依赖)。
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload?.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const proj = await getDbDriver().get('SELECT user_id, title, aspect FROM projects WHERE id = ?', [id]) as
    { user_id?: string; title?: string; aspect?: string | null } | undefined;
  if (!proj) return NextResponse.json({ error: 'project not found' }, { status: 404 });
  if (proj.user_id && proj.user_id !== payload.sub) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const which = request.nextUrl.searchParams.get('file') === 'meta' ? 'meta' : 'content';
  const { resolveByKey } = await import('@/lib/asset-storage');

  /** serve-file URL / 本地路径 → 剪映打得开的**绝对路径**;拿不到返回 null。 */
  const toLocalPath = (u: string | null | undefined): string | null => {
    if (!u) return null;
    const m = String(u).match(/key=([0-9a-zA-Z_-]+)/);
    if (m) return resolveByKey(m[1])?.absPath || null;
    const p = String(u).match(/[?&]path=([^&]+)/);
    if (p) { try { return decodeURIComponent(p[1]); } catch { return null; } }
    return String(u).startsWith('/') && !String(u).startsWith('/api/') ? String(u) : null;
  };

  const rows = await getDbDriver().query(
    `SELECT type, name, shot_number, data, persistent_url, media_urls FROM project_assets
      WHERE project_id = ? AND type IN ('video', 'shot-audio', 'music')
      ORDER BY shot_number`, [id]) as Array<{
        type: string; name: string; shot_number: number | null;
        data: string; persistent_url: string | null; media_urls: string;
      }>;
  const j = (x: string) => { try { return JSON.parse(x || '{}'); } catch { return {}; } };
  const firstUrl = (r: { persistent_url: string | null; media_urls: string }) =>
    r.persistent_url || (Array.isArray(j(r.media_urls)) ? j(r.media_urls)[0] : null);

  const clips: JyClip[] = [];
  const voiceovers: JyAudio[] = [];
  let bgm: { path: string; durationSec?: number } | undefined;
  const skipped: string[] = [];
  // A voice may precede its video in the DB. Resolve against exported video segments only.
  const pending: { shot: number | null; name: string; path: string; duration?: number }[] = [];
  const starts = new Map<number, { startUs: number; duration: number } | null>();
  let cursorUs = 0;
  let orphanVoices = 0;
  let ambiguousVoices = 0;
  let inferredSizes = 0;
  const sizes = new Map<string, Awaited<ReturnType<typeof probeStoredSize>>>();

  for (const r of rows) {
    const local = toLocalPath(firstUrl(r));
    const data = j(r.data);
    const seconds = Number(r.type === 'shot-audio' ? data?.durationSec ?? data?.duration : data?.duration ?? data?.durationSec);
    const duration = Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
    const dur = duration ?? 5;
    if (!local) { skipped.push(`${r.type}${r.shot_number != null ? ` #${r.shot_number}` : ''}`); continue; }
    if (r.type === 'video') {
      const stored = /[?&]key=[a-f0-9]{16,64}(?:&|$)/i.test(firstUrl(r) || '');
      if (stored && !sizes.has(local)) sizes.set(local, await probeStoredSize(local));
      const size = sizes.get(local) ?? sourceSize(j(r.data));
      if (!size) inferredSizes++;
      clips.push({ ...size, name: r.name || `Shot ${r.shot_number ?? clips.length + 1}`, path: local, durationSec: dur });
      if (r.shot_number != null) {
        starts.set(r.shot_number, starts.has(r.shot_number) ? null : { startUs: cursorUs, duration: dur });
      }
      cursorUs += Math.round(dur * 1_000_000);
    } else if (r.type === 'shot-audio') {
      pending.push({ shot: r.shot_number, name: r.name, path: local, duration });
    } else if (r.type === 'music' && !bgm) {
      bgm = { path: local };
    }
  }

  for (const item of pending) {
    const video = item.shot == null ? undefined : starts.get(item.shot);
    if (video === undefined) { orphanVoices++; continue; }
    if (video === null) { ambiguousVoices++; continue; }
    voiceovers.push({
      name: item.name, path: item.path, startSec: video.startUs / 1_000_000,
      durationSec: item.duration ?? video.duration,
    });
  }
  if (clips.length === 0) {
    return NextResponse.json({
      error: '没有可导出的成片片段 —— 视频素材未生成,或本地文件已丢失',
      skipped,
    }, { status: 409 });
  }

  // v13.13:序列帧率 = 项目成片帧率(与 EDL / AAF 同一读口);修前不传,草稿恒写 30fps
  const fps = await projectFilmFps(id);
  // v13.17:画布 = 成片画布(projects.aspect → 合成器同一个 buildCanvasFit);修前不传,9:16 项目的草稿也是 1920×1080 横屏
  const { w: width, h: height } = buildCanvasFit(proj.aspect || '16:9');
  const draftContent = buildJianYingDraft({ name: proj.title?.split('\n')[0]?.slice(0, 40) || 'Wind Comic 导出', width, height, fps, clips, voiceovers, bgm });
  const draftMeta = buildJianYingMeta(
    String(draftContent.name || 'Wind Comic 导出'),
    String(draftContent.id || ''),
    Number(draftContent.duration || 0),
  );
  const body = which === 'meta' ? draftMeta : draftContent;
  const filename = which === 'meta' ? 'draft_meta_info.json' : 'draft_content.json';

  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      // 诚实:把限制随文件一起交出去,而不是只写在代码注释里
      'X-JianYing-Notes': encodeURIComponent(
        `按剪映 ≤5.9 社区格式生成，客户端导入未验证。共 ${clips.length} 镜、配音 ${voiceovers.length} 条${bgm ? '、含 BGM' : ''}` +
        (inferredSizes ? `。有 ${inferredSizes} 镜缺少源尺寸，按画布尺寸填写` : '') +
        (orphanVoices ? `。${orphanVoices} 条配音没有对应视频，已跳过` : '') +
        (ambiguousVoices ? `。${ambiguousVoices} 条配音对应多个视频，已跳过` : '') +
        (skipped.length ? `。已跳过缺本地文件的 ${skipped.length} 项` : '') +
        '。字段来自社区逆向，请先在目标剪映客户端验证。原文件可能含私有路径，请勿公开。',
      ),
    },
  });
}
