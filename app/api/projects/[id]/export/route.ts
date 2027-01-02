import { exportFailure } from '@/lib/export-write';
import { NextRequest, NextResponse } from 'next/server';
import { resolveVerifiedServeFilePath } from '@/lib/serve-file-sign';
import { getDbDriver } from '@/lib/db-driver';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { isValidResolution, transcodeToResolution } from '@/lib/video-transcode';
import { checkPlan, planRejection, requiredTierForResolution } from '@/lib/plan-gate';
import { requireProjectAccess } from '@/lib/auth-guard';
import { projectAttachment, projectRights } from '@/lib/repos/asset-rights';
import { validUse, type RightsUse } from '@/lib/asset-rights';
import { auditAssetsForExport, exportAuditHeaders, exportAuditNote } from '@/lib/export-audit';
import { pickScriptAsset } from '@/lib/script-asset';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/projects/:id/export?type=mp4|script|characters
 *
 *  - type=mp4 [&resolution=720p|1080p|2160p]
 *      → 默认: 直接送原始成片
 *      → 带 resolution: ffmpeg 转码到目标分辨率, 缓存到 data/exports/
 *      → resolution 计费: 720p free / 1080p creator+ / 2160p pro+
 *  - type=script     → 纯文本(txt)下载：标题 + 简介 + 逐镜头剧本
 *  - type=characters → JSON 下载：完整角色表（可外部处理成 xlsx / docx）
 *
 * 轻量实现 — 不引入 docx/xlsx 依赖，保持依赖面干净。
 * 高级格式（PDF / docx / xlsx）由前端 anthropic-skills 或用户自行转换。
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'export');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  // v12.429:交付前审计 —— 这一版要交出去的东西里有多少不是真出图的。
  // 不拦导出(用户可能就是要导草稿),但不能一声不吭。
  const { listAssetsByType, listLatestStoryboards } = await import('@/lib/repos/asset-repo');
  const auditRows = [
    // v13.10:分镜每镜只算当前那行 —— 已被重生 / 选定替换的旧行不在交付物里,算进去就是谎报示意图
    ...(await listLatestStoryboards(projectId)),
    ...(await listAssetsByType(projectId, 'video')),
    ...(await listAssetsByType(projectId, 'final_video')),
  ];
  const audit = auditAssetsForExport(auditRows as any);

  const type = request.nextUrl.searchParams.get('type') || 'mp4';

  const project = await getDbDriver().get('SELECT id, title FROM projects WHERE id = ?', [projectId]) as any;
  if (!project) return NextResponse.json({ error: 'project not found' }, { status: 404 });

  if (type === 'mp4') {
    // v2.16 P0.2: resolution 参数 — 不传则保持原 1080p (向后兼容)
    const resolutionParam = request.nextUrl.searchParams.get('resolution');
    const wantTranscode = resolutionParam !== null;
    // v12.258: 片头/片尾开关 —— 出口时把 Wind Comic 品牌片头(封面+标题)/片尾(角色 roster)前后包上。
    const wantIntro = request.nextUrl.searchParams.get('intro') === '1';
    if (wantTranscode && !isValidResolution(resolutionParam)) {
      return NextResponse.json(
        { error: `unsupported resolution: ${resolutionParam}. allowed: 720p / 1080p / 2160p` },
        { status: 400 },
      );
    }

    // 计费 gate: 720p(free) / 1080p(creator+) / 2160p(pro+)
    if (wantTranscode && isValidResolution(resolutionParam)) {
      const requiredTier = requiredTierForResolution(resolutionParam);
      if (requiredTier !== 'free') {
        const gate = await checkPlan(request, requiredTier);
        if (!gate.ok) {
          console.warn(`[export] plan-gate blocked: user=${gate.userId} tier=${gate.current} req=${requiredTier} resolution=${resolutionParam}`);
          return planRejection(gate.current, gate.required);
        }
      }
    }

    // 查 final_video 资产;若无则回退到 video 资产拼接的第一条
    // v2.9: 优先取 persistent_url —— 外链 24h 过期,持久化副本稳
    const row = await getDbDriver().get(
      `SELECT id, version, media_urls, persistent_url FROM project_assets
       WHERE project_id = ? AND type IN ('final_video','timeline')
       ORDER BY updated_at DESC LIMIT 1`,
      [projectId],
    ) as { id: string; version: number; media_urls: string; persistent_url: string | null } | undefined;

    const urls: string[] = row ? JSON.parse(row.media_urls || '[]') : [];
    const finalUrl = row?.persistent_url || urls[0] || '';
    if (!row || !finalUrl) return NextResponse.json({ error: '成片尚未生成' }, { status: 404 });

    // Existing direct links are internal review copies. Explicit publication always rechecks at download time.
    const purpose = request.nextUrl.searchParams.get('purpose') ?? 'internal';
    if (!validUse(purpose)) return NextResponse.json({ error: '请选择导出用途。' }, { status: 400 });
    const source = projectAttachment(projectId, row.id, 0, finalUrl, row.version);
    let pending = 0;
    async function checkRights(use: RightsUse) {
      const rights = await projectRights(projectId, use).catch(() => null);
      if (!rights) return NextResponse.json({ error: '素材授权核对失败，请稍后重试。' }, { status: 503 });
      // A collaborator may still be able to view the project after losing export rights.
      const access = await requireProjectAccess(request, projectId, 'export');
      if (!access.ok) return NextResponse.json({ message: access.message }, { status: access.status });
      pending = rights.pending;
      if (use === 'internal') return;
      if (!rights.rows.some((r) => r.ref === source.ref && r.fingerprint === source.fingerprint))
        return NextResponse.json({ error: '成片已变更，请重新核对。' }, { status: 409 });
      if (pending)
        return NextResponse.json({ error: '仍有素材授权待核，请在导出与交接中确认。', pending }, { status: 409 });
    }
    const rejected = await checkRights(purpose);
    if (rejected) return rejected;
    const rightsHeaders = () => ({ 'X-Wind-Rights-Pending': String(pending), 'X-Wind-Export-Purpose': purpose });

    // 对于本地 serve-file URL：直接读文件并以 attachment 返回
    if (finalUrl.startsWith('/api/serve-file')) {
      try {
        // v12.241:走验签+白名单 —— 这是**导出接口**,拿到路径后直接喂 ffmpeg 并回传文件,
        // 与 v12.237 的 persistAsset 同类风险面,不能只靠「URL 以 /api/serve-file 开头」就信。
        const localPath = resolveVerifiedServeFilePath(finalUrl) || '';
        if (!localPath || !fs.existsSync(localPath)) return NextResponse.json({ error: 'file missing' }, { status: 404 });

        // v2.16 P0.2: 转码分支 — 跑 ffmpeg scale 后送转码出来的文件
        let pathToServe = localPath;
        let cacheNote = '';
        if (wantTranscode && isValidResolution(resolutionParam)) {
          try {
            const result = await transcodeToResolution({
              sourcePath: localPath,
              resolution: resolutionParam,
            });
            pathToServe = result.outputPath;
            cacheNote = result.cached ? ' [cache]' : ` [transcoded ${result.elapsedMs}ms]`;
            console.log(`[export] mp4 ${resolutionParam}${cacheNote} → ${result.fileSize} bytes`);
          } catch (e) {
            const failure = exportFailure(e);
            if (failure) return failure;
            console.error('[export] transcode failed:', e);
            return NextResponse.json(
              { error: '转码失败: ' + (e instanceof Error ? e.message : 'unknown') },
              { status: 500 },
            );
          }
        }

        // v12.258: 片头/片尾包边 —— 在(可选转码后的)本地成片前后 concat 品牌片头/片尾。
        // 三段 scale+pad 到正片分辨率后重编码,兼容任意画幅;失败明确 500,不静默返回无片头版本。
        // 复检修:**每请求唯一目录**(否则并发导出会撞 intro.mp4/outro.mp4/wrapped.mp4 固定名 → 拿到别人的片头)。
        let introTmpDir: string | null = null;
        if (wantIntro) {
          try {
            const { wrapWithIntroOutro } = await import('@/services/intro-outro');
            const { findCjkFont } = await import('@/lib/text-control');
            const { resolveByKey } = await import('@/lib/asset-storage');
            // 封面 = 第一张分镜图(有则用,无则片头走纯黑底);?path= 走验签,?key= 走内容寻址解析
            let coverImagePath: string | undefined;
            // v13.10:原来 ORDER BY shot_number LIMIT 1 不分新旧,第 1 镜重生 / 选定过时片头用的是旧图
            const cov = (await listLatestStoryboards(projectId))[0] as { persistent_url: string | null; media_urls: string } | undefined;
            const covUrl = cov?.persistent_url || (() => { try { return JSON.parse(cov?.media_urls || '[]')[0] || ''; } catch { return ''; } })();
            if (covUrl && covUrl.startsWith('/api/serve-file')) {
              let cp = resolveVerifiedServeFilePath(covUrl);
              if (!cp) {
                const km = covUrl.match(/[?&]key=([^&]+)/);
                if (km) cp = resolveByKey(decodeURIComponent(km[1]))?.absPath || null;
              }
              if (cp && fs.existsSync(cp)) coverImagePath = cp;
            }
            // 角色 roster
            const chRows = await getDbDriver().query(
              `SELECT name, data FROM project_assets WHERE project_id = ? AND type = 'character'`,
              [projectId],
            ) as Array<{ name: string; data: string }>;
            const characters = chRows.map((r) => {
              let d: any = {}; try { d = JSON.parse(r.data || '{}'); } catch { /* empty */ }
              return { name: r.name, role: d.role || d.identity || undefined };
            }).filter((c) => c.name);

            introTmpDir = path.join(process.cwd(), 'data', 'exports', `intro-${crypto.randomUUID()}`);
            pathToServe = await wrapWithIntroOutro(pathToServe, {
              title: project.title || '未命名作品',
              coverImagePath,
              characters,
              fontFile: findCjkFont() || undefined,
              outputDir: introTmpDir,
            });
            cacheNote += ' [intro/outro]';
          } catch (e) {
            const failure = exportFailure(e);
            if (!failure) console.error('[export] intro/outro wrap failed:', e);
            if (introTmpDir) { try { fs.rmSync(introTmpDir, { recursive: true, force: true }); } catch { /* noop */ } }
            if (failure) return failure;
            return NextResponse.json({ error: '片头片尾合成失败: ' + (e instanceof Error ? e.message : 'unknown') }, { status: 500 });
          }
        }

        // Transcoding can take minutes. Recheck both export permission and the actual source before streaming.
        if (wantTranscode || wantIntro) {
          const denial = await checkRights(purpose);
          if (denial) {
            if (introTmpDir) fs.rmSync(introTmpDir, { recursive: true, force: true });
            return denial;
          }
        }
        const stat = fs.statSync(pathToServe);
        const stream = fs.createReadStream(pathToServe);
        // 流发完(或客户端断开)后清掉本请求的唯一片头目录,防临时盘堆积。
        if (introTmpDir) {
          const dir = introTmpDir;
          stream.on('close', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* noop */ } });
        }
        const filenameSuffix = `${wantTranscode ? `-${resolutionParam}` : ''}${wantIntro ? '-branded' : ''}`;
        return new Response(stream as any, {
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': String(stat.size),
            // 成片本身就是画面 —— 混了示意图必须让下载方知道
            ...exportAuditHeaders(audit),
            ...rightsHeaders(),
            'Content-Disposition': `attachment; filename="${encodeURIComponent(project.title || 'project')}${filenameSuffix}.mp4"`,
          },
        });
      } catch (e) {
        return NextResponse.json({ error: 'failed to read final video' }, { status: 500 });
      }
    }

    // 远端 URL：302 让浏览器直接下载 (转码/片头片尾暂不支持远端 URL — 需先下到本地再处理)
    if (wantTranscode || wantIntro) {
      return NextResponse.json(
        { error: '远端成片暂不支持转码 / 片头片尾, 请直接 302 跳到原始 URL 后用本地工具处理' },
        { status: 501 },
      );
    }
    return NextResponse.redirect(finalUrl, { status: 302, headers: rightsHeaders() });
  }

  if (type === 'script') {
    // 取主稿(有多条时取最近改过的);原来取最近改过的一条,出过多语版之后导出的是翻译稿
    const sa = pickScriptAsset(await getDbDriver().query(
      `SELECT name, data FROM project_assets WHERE project_id = ? AND type = 'script' ORDER BY updated_at DESC`,
      [projectId],
    ) as Array<{ name: string; data: string }>).row;
    if (!sa) return NextResponse.json({ error: '剧本尚未生成' }, { status: 404 });

    let script: any = {};
    try { script = JSON.parse(sa.data || '{}'); } catch {}

    const lines: string[] = [];
    lines.push(`# ${script.title || project.title || '未命名作品'}`);
    if (script.synopsis) lines.push('', `简介：${script.synopsis}`);
    if (script.theme) lines.push(`主题：${script.theme}`);
    lines.push('');
    lines.push('═══ 分镜剧本 ═══');
    lines.push('');
    (script.shots || []).forEach((s: any, i: number) => {
      const sn = s.shotNumber || i + 1;
      lines.push(`【镜头 ${sn}】${s.emotion ? `（${s.emotion}）` : ''}${s.duration ? ` ${s.duration}s` : ''}`);
      if (s.sceneDescription) lines.push(`  场景：${s.sceneDescription}`);
      if (s.dialogue) lines.push(`  对白：「${s.dialogue}」`);
      if (s.beat) lines.push(`  节拍：${s.beat}`);
      lines.push('');
    });

    return new Response(lines.join('\n'), {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(project.title || 'script')}.txt"`,
      },
    });
  }

  if (type === 'characters') {
    const rows = await getDbDriver().query(
      `SELECT name, data, media_urls, persistent_url FROM project_assets WHERE project_id = ? AND type = 'character'`,
      [projectId],
    ) as Array<{ name: string; data: string; media_urls: string; persistent_url: string | null }>;

    const characters = rows.map(r => {
      let data: any = {};
      try { data = JSON.parse(r.data || '{}'); } catch {}
      let mediaUrls: string[] = [];
      try { mediaUrls = JSON.parse(r.media_urls || '[]'); } catch {}
      // v2.9: 导出时优先使用持久化副本 —— 用户离线打开 JSON 也能看到图
      const imageUrl = r.persistent_url || mediaUrls[0] || '';
      return { name: r.name, ...data, imageUrl };
    });

    return new Response(JSON.stringify({ project: project.title, characters }, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(project.title || 'characters')}-roster.json"`,
      },
    });
  }

  return NextResponse.json({ error: `unknown export type: ${type}` }, { status: 400 });
}
