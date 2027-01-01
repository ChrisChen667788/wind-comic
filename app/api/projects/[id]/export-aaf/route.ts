/**
 * GET /api/projects/[id]/export-aaf · v9.2.0 — Wind Comic AAF 交换文件 (CFB 中的自定义 XML 流)
 *
 * 读项目剧本镜头序列 → AAF 组合模型 → 真二进制 CFB 容器 (.aaf), attachment 下载。
 * fps 取项目级格式 (v7.4 project-format), 缺省 24。
 *
 * 仅交换自定义时间线清单。请在目标剪辑软件内单独试导入。
 */

import { NextRequest, NextResponse } from 'next/server';
import { pickScriptAsset } from '@/lib/script-asset';
import { listAssetsByType, listLatestStoryboards } from '@/lib/repos/asset-repo';
import { auditAssetsForExport, exportAuditHeaders } from '@/lib/export-audit';
import { buildAAF } from '@/lib/aaf-export';
import { type EdlShot, type EdlAudio } from '@/lib/edl-export';
import { normalizeProjectFormat } from '@/lib/project-format';
import { requireProjectAccess } from '@/lib/auth-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function firstUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a[0] : undefined; } catch { return undefined; }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'export');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });


  const scriptRows = await listAssetsByType(projectId, 'script');
  let script: any = {};
  try { script = JSON.parse(pickScriptAsset(scriptRows).row?.data || '{}'); } catch { script = {}; }
  const shotsData: any[] = Array.isArray(script.shots) ? script.shots : [];
  if (!shotsData.length) return NextResponse.json({ error: '剧本/分镜尚未生成' }, { status: 404 });

  const videos = await listAssetsByType(projectId, 'video');
  // v13.10:每镜当前那行。原来 .find 取按镜号排序后的第一行 —— 没有视频的镜退回分镜图时用的是旧图
  const storyboards = await listLatestStoryboards(projectId);
  const urlFor = (sn: number): string | undefined => {
    const v = videos.find((a) => a.shot_number === sn);
    if (v) return v.persistent_url || firstUrl(v.media_urls);
    const sb = storyboards.find((a) => a.shot_number === sn);
    return sb ? (sb.persistent_url || firstUrl(sb.media_urls)) : undefined;
  };

  const fmtRows = await listAssetsByType(projectId, 'project-format');
  let fmt: any = {};
  try { fmt = JSON.parse(fmtRows[0]?.data || '{}'); } catch { fmt = {}; }
  const fps = normalizeProjectFormat(fmt).fps;

  // v12.277:与 export-edl 同修 —— 以 timeline 资产(成片终值)为准,script 仅兜底。
  // 此前读 script 的设计时长,而成片时长会被卡点吸附与逐镜变速改写 → Avid 里对不上成片。
  const timelineRows = await listAssetsByType(projectId, 'timeline');
  let tl: any = {};
  try { tl = JSON.parse(timelineRows[0]?.data || '{}'); } catch { tl = {}; }
  const tlBySn = new Map<number, any>();
  for (const t of (Array.isArray(tl?.timeline) ? tl.timeline : [])) {
    if (typeof t?.shotNumber === 'number') tlBySn.set(t.shotNumber, t);
  }
  const shots: EdlShot[] = shotsData.map((s, i) => {
    const sn = s.shotNumber ?? i + 1;
    const t = tlBySn.get(sn);
    return {
      name: `Shot ${String(sn).padStart(2, '0')}${s.emotion ? ` (${s.emotion})` : ''}`,
      durationS: (typeof t?.duration === 'number' && t.duration > 0)
        ? t.duration
        : (typeof s.duration === 'number' && s.duration > 0 ? s.duration : 5),
      sourceUrl: t?.videoUrl || urlFor(sn),
      transition: t?.transition,
    };
  });

  // v12.279:补音轨 —— v12.277 给 EDL/FCPXML 加了配音与 BGM,**AAF 漏了同步**,
  // 同一份成片导 EDL 有声、导 AAF 是哑的。这里与 export-edl 同源组装。
  const audio: EdlAudio[] = [];
  {
    let cursor = 0;
    const startBySn = new Map<number, number>();
    shotsData.forEach((s: any, i: number) => {
      const sn = s.shotNumber ?? i + 1;
      startBySn.set(sn, cursor);
      cursor += shots[i]?.durationS ?? 5;
    });
    for (const vo of (Array.isArray(tl?.voiceoverClips) ? tl.voiceoverClips : [])) {
      const sn = Number(vo?.shotNumber);
      if (!Number.isFinite(sn) || !vo?.audioUrl) continue;
      const t = tlBySn.get(sn);
      audio.push({
        name: `VO Shot ${String(sn).padStart(2, '0')}${t?.speaker ? ` — ${t.speaker}` : ''}`,
        sourceUrl: vo.audioUrl,
        startS: startBySn.get(sn) ?? 0,
        durationS: (typeof t?.duration === 'number' && t.duration > 0) ? t.duration : 5,
        kind: 'vo',
      });
    }
    if (tl?.musicUrl) audio.push({ name: 'BGM', sourceUrl: tl.musicUrl, startS: 0, durationS: cursor || 1, kind: 'bgm' });
  }

  // v12.429:交付前审计 —— 这一版要交出去的东西里有多少不是真出图的。
  // 不拦导出(用户可能就是要导草稿),但不能一声不吭:实测此前四条导出路径
  // 对示意图**完全无感**,片子交到客户手里才发现里面混着占位画面。
  const auditRows = [
    // v13.10:分镜每镜只算当前那行 —— 已被重生 / 选定替换的旧行不在交付物里,算进去就是谎报示意图
    ...(await listLatestStoryboards(projectId)),
    ...(await listAssetsByType(projectId, 'video')),
    ...(await listAssetsByType(projectId, 'final_video')),
  ];
  const audit = auditAssetsForExport(auditRows as any);

  const title = (script.title || `Wind Comic ${projectId.slice(0, 8)}`).toString().slice(0, 64);
  let aaf: Buffer;
  try { aaf = buildAAF(shots, fps, title, audio); }
  catch (e) {
    if (e instanceof RangeError) return NextResponse.json({ error: '交换清单过长，请按集拆分。' }, { status: 422 });
    throw e;
  }

  return new Response(new Uint8Array(aaf), {
    headers: {
      'Content-Type': 'application/octet-stream',
        ...exportAuditHeaders(audit),
      'Content-Disposition': `attachment; filename="wind-comic-${projectId.slice(0, 8)}.aaf"`,
      'Content-Length': String(aaf.length),
    },
  });
}
