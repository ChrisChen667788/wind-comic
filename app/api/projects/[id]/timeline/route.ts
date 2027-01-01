/**
 * GET returns the script revision and stable shot IDs.
 * POST refers to pre-edit shot numbers. Negative numbers exist only in insertion drafts.
 * Script, track edits and shot references commit together.
 */

import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { projectFilmFps } from '@/lib/project-format-store';
import { getProject } from '@/lib/repos/project-repo';
import { getDbDriver } from '@/lib/db-driver';
import type { Script, ScriptShot } from '@/types/agents';
import { computeTracks, savedDialogueTrack, type TrackSegment, applyTrackEdits, resetTrackEdit, type SegmentOverride } from '@/lib/timeline-tracks';
import {
  identityOf,
  revisionOf,
  planTimeline,
  moveShotReferences,
  TimelineBusy,
  TimelineConflict,
  TimelineInputError,
} from '@/lib/repos/timeline-identity';
import { listLatestStoryboards } from '@/lib/repos/asset-repo';
import { requireProjectAccess } from '@/lib/auth-guard';
import { pairFor, priorityFor } from '@/lib/screen-pair';
import { pickScriptAsset } from '@/lib/script-asset';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function loadScript(projectId: string): Promise<{ row: any; script: Script | null }> {
  // 取主稿(有多条时取最近改过的)。原来直接取最近改过的一条:出过多语版之后,拿到的是翻译稿 ——
  // 时间线上显示外语台词,调顺序、改时长也写进了翻译稿,主稿一字未动。
  const rows = (await getDbDriver().query(
    `SELECT id, name, data FROM project_assets
     WHERE project_id = ? AND type = 'script'
     ORDER BY updated_at DESC`,
    [projectId],
  )) as Array<{ id: string; name: string; data: string }>;
  const row = pickScriptAsset(rows).row;
  if (!row) return { row: null, script: null };
  try {
    const script = JSON.parse(row.data) as Script;
    return { row, script };
  } catch {
    return { row, script: null };
  }
}

async function loadShotMedia(
  projectId: string,
): Promise<Map<number, { thumbnailUrl?: string; videoUrl?: string }>> {
  const out = new Map<number, { thumbnailUrl?: string; videoUrl?: string }>();
  try {
    // v13.10:缩略图取每镜当前那行分镜(选行口径见 lib/storyboard-latest)。原来和视频一起按 updated_at DESC
    // 取第一张有图的 —— 当前那行没图时会退到旧稿,param-sync 刷过旧行的 updated_at 也会让旧稿排到前面。
    const boards = await listLatestStoryboards(projectId);
    const videos = (await getDbDriver().query(
      `SELECT type, shot_number, media_urls FROM project_assets
       WHERE project_id = ? AND shot_number IS NOT NULL AND type = 'video'
       ORDER BY updated_at DESC`,
      [projectId],
    )) as Array<{ type: string; shot_number: number; media_urls: string }>;
    for (const r of [...boards, ...videos]) {
      if (!r.shot_number) continue;
      const existing = out.get(r.shot_number) || {};
      try {
        const urls = JSON.parse(r.media_urls || '[]');
        if (Array.isArray(urls) && urls[0]) {
          if (r.type === 'video') {
            if (!existing.videoUrl) existing.videoUrl = urls[0];
          } else if (!existing.thumbnailUrl) existing.thumbnailUrl = urls[0];
        }
      } catch {
        /* ignore */
      }
      out.set(r.shot_number, existing);
    }
  } catch (e) {
    console.warn('[timeline] loadShotMedia failed:', e);
  }
  return out;
}

// Script revisions alone cannot detect another editor changing just a subtitle.
function captionRevision(track: TrackSegment[]) {
  const dialogue = track.filter(s => s.id.startsWith('subtitle-shot-'))
    .map(s => [s.id, s.label, s.muted, s.startSec, s.durationSec]);
  return createHash('sha256').update(JSON.stringify(dialogue)).digest('hex');
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):本 GET 此前无鉴权 —— 知道 projectId 即可读取他人项目数据。
  const _g = await requireProjectAccess(request, projectId, 'view');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  const { script, row } = await loadScript(projectId);
  if (!script || !Array.isArray(script.shots)) {
    return NextResponse.json({ shots: [], tracks: { bgm: [], subtitle: [] }, totalDuration: 0 });
  }
  // A reference preview never needs video links, track details or other shots.
  const requested = request.nextUrl?.searchParams.get('castPreview');
  if (requested != null) {
    const shot = script.shots.find((s) => s.shotNumber === Number(requested));
    if (!shot || !/^[1-9]\d*$/.test(requested))
      return NextResponse.json({ error: '镜头不存在。' }, { status: 404 });
    const characters = Array.isArray(shot.characters) ? shot.characters.filter((n) => typeof n === 'string') : [];
    const valid = priorityFor({ characters: shot.characters, referenceOrder: characters });
    let preview;
    if (valid) {
      try {
        const { projectCastPreview } = await import('@/lib/cast-preview');
        preview = await projectCastPreview(projectId, shot);
      } catch {
        return NextResponse.json({ error: '无法核对角色参考，请重试。' }, { status: 503 });
      }
    }
    return NextResponse.json({
      revision: revisionOf(row),
      shots: [{ shotNumber: shot.shotNumber, shotId: identityOf(row, shot), characters,
        screenPair: pairFor(shot), referenceOrder: priorityFor(shot), preview }],
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const media = await loadShotMedia(projectId);
  const shots = script.shots.map((s) => ({
    shotNumber: s.shotNumber,
    shotId: identityOf(row, s),
    duration: s.duration || 5,
    dialogue: s.dialogue || '',
    action: s.action || '',
    sceneDescription: s.sceneDescription || '',
    characters: s.characters || [],
    screenPair: pairFor(s),
    thumbnailUrl: media.get(s.shotNumber)?.thumbnailUrl || null,
    videoUrl: media.get(s.shotNumber)?.videoUrl || null,
  }));
  const totalDuration = shots.reduce((sum, s) => sum + (s.duration || 0), 0);
  // v3.1 F.1: 派生 BGM + subtitle 轨道
  const tracks = await computeTracks(projectId, script);
  const [fps, aspect] = await Promise.all([
    projectFilmFps(projectId),
    getProject(projectId).then((project) => project?.aspect).catch(() => undefined),
  ]);
  return NextResponse.json({ shots, totalDuration, tracks, revision: revisionOf(row), captionRevision: captionRevision(tracks.subtitle), fps, aspect });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.234(本版新增的全仓不变量自己抓到的,四路对抗 agent 均未报):
  // 此处此前只有 `if (!actorId) 401`,而 actorId 永远是 '__no_auth__' 这个 truthy 哨兵 → 死检查。
  // 本 handler 末尾直接 updateAsset() 覆写剧本,**全程没有任何归属校验** ——
  // 也就是匿名请求可以重排/改写**任意项目**的分镜。GET 有 view 守卫,POST 却裸奔,又一处读写不对称。
  const _g = await requireProjectAccess(request, projectId, 'edit');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { row, script } = await loadScript(projectId);
  if (!script || !Array.isArray(script.shots) || !row) {
    return NextResponse.json({ error: '项目剧本不存在' }, { status: 404 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body))
    return NextResponse.json({ error: '请检查时间线参数。' }, { status: 400 });
  try {
    const plan = planTimeline(row, script.shots, body);
    script.shots = plan.shots;
    const data = JSON.stringify(script);
    await getDbDriver().transaction(async (tx) => {
      const update = await tx.run(
        'UPDATE project_assets SET data=?, updated_at=? WHERE id=? AND project_id=? AND data=?',
        [data, new Date().toISOString(), row.id, projectId, row.data],
      );
      if (!update.changes) throw new TimelineConflict();
      if (body.captionRevision !== undefined) {
        const old = await savedDialogueTrack(projectId, JSON.parse(row.data).shots, tx);
        if (body.captionRevision !== captionRevision(old)) throw new TimelineConflict();
      }
      // The current UI submits track keys and durations from the original timeline.
      if (Array.isArray(body.trackEdits)) {
        const valid: SegmentOverride[] = body.trackEdits.filter(
          (e: any) => e && ['bgm', 'subtitle'].includes(e.trackType) && typeof e.segmentKey === 'string',
        );
        await applyTrackEdits(projectId, valid, tx);
      }
      if (Array.isArray(body.trackResets)) {
        for (const r of body.trackResets)
          if (r && typeof r.segmentKey === 'string' && ['bgm', 'subtitle'].includes(r.trackType))
            await resetTrackEdit(projectId, r.trackType, r.segmentKey, tx);
      }
      await moveShotReferences(tx, projectId, plan.positions);
    });
    row.data = data;
  } catch (e) {
    if (e instanceof TimelineInputError)
      return NextResponse.json({ error: '镜头顺序或插入内容无效。' }, { status: 400 });
    if (e instanceof TimelineBusy)
      return NextResponse.json({ error: '项目仍有生成任务，请等任务结束再调整镜头顺序。' }, { status: 409 });
    if (e instanceof TimelineConflict)
      return NextResponse.json({ error: '时间线已变更或镜号冲突，请刷新后核对再保存。' }, { status: 409 });
    return NextResponse.json({ error: '时间线保存失败，修改已回滚。' }, { status: 500 });
  }

  // A priority edit only needs a revision before re-reading the selected shot.
  if (body.priority !== undefined)
    return NextResponse.json({ revision: revisionOf(row) }, { headers: { 'Cache-Control': 'private, no-store' } });

  const totalDuration = script.shots.reduce((sum, s: ScriptShot) => sum + (s.duration || 5), 0);
  // 重新派生 tracks 给 client (含最新 override)
  const tracks = await computeTracks(projectId, script);
  return NextResponse.json({
    revision: revisionOf(row),
    captionRevision: captionRevision(tracks.subtitle),
    shots: script.shots.map((s) => ({
      shotId: s.shotId,
      shotNumber: s.shotNumber,
      duration: s.duration,
      dialogue: s.dialogue || '',
    })),
    totalDuration,
    tracks,
  });
}
