import { isGeneralAssetType } from '@/lib/asset-visibility';
import { readBoardChecks } from '@/lib/repos/board-lock';
import { describeBoard } from '@/lib/repos/board-notes';
import { latestStoryboardByShot } from '@/lib/storyboard-latest';
import { applyShotFields } from '@/lib/shot-fields';
import { isPrimaryScript } from '@/lib/script-asset';
import { scriptAssetRevision } from '@/lib/polish-revision';
import { getDbDriver } from '@/lib/db-driver';
import { getUserFromRequest } from '../../auth/lib';
import { isPlaceholderAsset } from '@/lib/placeholder-provenance';
import { assetReferenceKeys } from '@/lib/reference-trace-server';
import { normalizeAssetRow } from '@/lib/asset-storage';
import { listProjectAssets, getAsset, updateAssetDataInProject } from '@/lib/repos/asset-repo';
import { getOwnedProject, deleteProjectCascade, setProjectArchived } from '@/lib/repos/project-repo';
import { NextResponse } from 'next/server';
import { requireProjectAccess } from '@/lib/auth-guard';
import { safeJsonParse } from '@/lib/safe-json';
import { parseStoredLanguage } from '@/lib/project-language';
import { projectSeat } from '@/lib/project-share';
import { allowsProjectAction } from '@/lib/project-permissions';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // v12.218(安全止血):堵 IDOR —— 旧逻辑「先不带 user_id 查」使枚举 projectId 即读任意他人项目。
  // 现要求 view 权限(owner 或协作者),不存在/无权一律 404/403。
  const g = await requireProjectAccess(request, id, 'view');
  const seat = g.ok ? await projectSeat(id, g.userId) : null;
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });

  const row = await getDbDriver().get('SELECT * FROM projects WHERE id = ?', [id]) as any;
  if (!row) return NextResponse.json({ message: 'Not found' }, { status: 404 });

  // 加载项目资产 — v4.2.3: 走 async asset-repo (DbDriver), SQLite/PG 双驱动
  const assets = await listProjectAssets(id) as any[];
  const currentBoards = new Set(latestStoryboardByShot(assets).map(row=>row.id));
  const parsedAssets = assets.map(a => {
    const data = JSON.parse(a.data || '{}');
    const { mediaUrls, persistentUrl } = normalizeAssetRow(a);
    // v12.427:必须在 normalize **之前**的原始行上判 —— 它会把 mediaUrls[0] 换成
    // persistentUrl,历史 mock 的 /api/mock-assets/… 就此消失,客户端再也认不出来。
    const isPlaceholder = isPlaceholderAsset(a as any);
    return {
      id: a.id,
      type: a.type,
      name: a.name,
      ...(a.type === 'script' && isPrimaryScript(a.name) && typeof a.data === 'string'
        ? {scriptRevision: scriptAssetRevision(a.data)} : {}),
      data,
      ...(currentBoards.has(a.id) && {boardNote:describeBoard(a,data)}),
      mediaUrls,
      ...(['character','scene','storyboard','storyboard-sketch','styleBible'].includes(a.type) && {
        referenceKeys:assetReferenceKeys(id,a.media_urls,persistentUrl),
      }),
      isPlaceholder,
      persistentUrl,
      shotNumber: a.shot_number,
      version: a.version,
      createdAt: a.created_at, // v13.10:同镜多行分镜按插入先后取当前那行(lib/storyboard-latest),前端要这一列
      updatedAt: a.updated_at, // v6.4: 导演台 stale 判定用
      stale: !!a.stale, // v6.4.1: 显式失效标记 (重跑端点置位)
    };
  });

  return NextResponse.json({
    id: row.id,
    // v3.1.3 fix: 透传 user_id — 让前端 isOwner 判断生效 (InviteProjectButton 需要)
    userId: row.user_id,
    user_id: row.user_id,
    title: row.title,
    description: row.description,
    // v12.305:同理 —— 坏数据降级,不让单个字段把整个项目详情打成 500
    covers: safeJsonParse<string[]>(row.cover_urls, [], { context: `projects.cover_urls#${row.id}` }),
    status: row.status,
    // v12.439:画幅。v10.6.0 竖屏优先起项目页就按 `project.aspect === '9:16'` 切竖屏画框/安全区,
    // 但这里**从来没吐过这个字段** —— 27 个竖屏项目的项目页一直按横屏显示,导演台也按横屏算。
    // 缺省同库列默认值 16:9(老项目零回归)。
    aspect: row.aspect || '16:9',
    // issue #2:项目记着的剧本语言(语种码);这一版之前建的项目是 null
    language: parseStoredLanguage(row.script_language),
    // 当前用户能不能改这个项目(属主或 editor 协作者)。只读协作者的页面不显示改了必被拒绝的按钮
    boardChecks: await readBoardChecks(id,assets),
    canEdit: allowsProjectAction(seat,'edit'),
    canSpend: allowsProjectAction(seat,'spend'),
    canExport: allowsProjectAction(seat,'export'),
    projectSeat: seat,
    // v2.9: 把 style_id / primary_character_ref 吐给前端,UI 能按项目锁死风格与主角脸
    styleId: row.style_id || null,
    primaryCharacterRef: row.primary_character_ref || null,
    // v2.12 Phase 1: 多角色锁脸 — 1-3 个角色的脸图 + 名字 + 定位 + cw
    // shape: Array<{ name: string, role: 'lead'|'antagonist'|'supporting'|'cameo', cw: number, imageUrl: string }>
    lockedCharacters: (() => {
      try { return JSON.parse(row.locked_characters || '[]'); } catch { return []; }
    })(),
    scriptData: safeJsonParse<any>(row.script_data, null, { context: `projects.script_data#${row.id}` }),
    directorNotes: safeJsonParse<any>(row.director_notes, null, { context: `projects.director_notes#${row.id}` }),
    assets: parsedAssets,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }, {headers:{'Cache-Control':'private, no-store'}});
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const project = await getDbDriver().get('SELECT id FROM projects WHERE id = ?', [id]) as any;
  if (!project) return NextResponse.json({ message: 'Not found' }, { status: 404 });

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON' }, { status: 400 });
  }

  // v11.2.0: 归档/恢复(下架/上架)—— {status:'archived'|'active'} 走属主守卫
  if (typeof body?.status === 'string' && body.assetId === undefined) {
    const payload = getUserFromRequest(request);
    if (!payload) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    if (!(await getOwnedProject(id, payload.sub))) return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    const ok = await setProjectArchived(id, payload.sub, body.status === 'archived');
    return NextResponse.json({ ok });
  }

  const { assetId, data } = body;

  if (!assetId || (data === undefined && body.polishRevision === undefined && body.shotEdit === undefined)) {
    return NextResponse.json({ message: 'assetId and data are required' }, { status: 400 });
  }

  // v12.218(安全止血):旧代码此分支无 auth —— 知道 projectId+assetId 即可覆写他人资产内容。补 edit 守卫。
  const g = await requireProjectAccess(request, id, 'edit');
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });

  const asset = await getAsset(assetId);
  if (!asset || asset.project_id !== id || !isGeneralAssetType(asset.type)) return NextResponse.json({ message: 'Asset not found' }, { status: 404 });
  if (asset.type === 'video-capabilities') return NextResponse.json({ message: '开机参数只读' }, { status: 400 });

  if (body.shotEdit !== undefined) {
    const edit = body.shotEdit;
    if (data !== undefined || body.polishRevision !== undefined || !edit || typeof edit.revision !== 'string')
      return NextResponse.json({ message: '请只提交本镜改动。' }, { status: 400 });
    const conflict = () => NextResponse.json({ message: '主稿已更新。请复制当前改动，刷新后重新核对。' }, { status: 409 });
    if (asset.type !== 'script' || !isPrimaryScript(asset.name) || typeof asset.data !== 'string' ||
        scriptAssetRevision(asset.data) !== edit.revision) return conflict();
    const stored = safeJsonParse<Record<string, unknown> | null>(asset.data, null, { context: 'shot-edit' });
    if (!stored) return conflict();
    const updated = applyShotFields(stored, edit.index, edit.changes);
    if (!updated) return NextResponse.json({ message: '请检查镜头、可编辑字段和文字长度。' }, { status: 400 });
    if (!await updateAssetDataInProject(assetId, id, updated, asset.data)) return conflict();
    return NextResponse.json({ success: true, shot: updated.shots[edit.index],
      scriptRevision: scriptAssetRevision(JSON.stringify(updated)) });
  }

  if (body.polishRevision !== undefined) {
    if (asset.type === 'script' && !isPrimaryScript(asset.name))
      return NextResponse.json({ message: '润色记录仅可写入主稿。' }, { status: 409 });
    const entry = body.polishEntry;
    if (asset.type !== 'script' || typeof asset.data !== 'string' || typeof entry?.polished !== 'string' ||
        !entry.polished.trim() || entry.polished.length > 32000)
      return NextResponse.json({ message: '润色稿须有正文且不超过 32,000 字符。' }, { status: 400 });
    const conflict = () => NextResponse.json({ message: '项目剧本已更新，请先下载本次结果，再刷新核对。' }, { status: 409 });
    if (scriptAssetRevision(asset.data) !== body.polishRevision) return conflict();
    const stored = safeJsonParse<Record<string,unknown> | null>(asset.data, null, { context: 'polish' });
    if (!stored || Array.isArray(stored) || typeof stored !== 'object') return conflict();
    const history = Array.isArray(stored.polishHistory) ? stored.polishHistory : [];
    const updated = { ...stored, latestPolish: entry, polishHistory:[entry, ...history].slice(0,10) };
    const saved = await updateAssetDataInProject(assetId,id,updated,asset.data);
    if (!saved) return conflict();
    return NextResponse.json({ success:true, scriptRevision:scriptAssetRevision(JSON.stringify(updated)) });
  }

  await updateAssetDataInProject(assetId, id, data);

  return NextResponse.json({ success: true });
}

/** v11.2.0: 删除项目(级联清子表)。属主守卫。 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  if (!(await getOwnedProject(id, payload.sub))) return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
  const ok = await deleteProjectCascade(id, payload.sub);
  return NextResponse.json({ ok }, { status: ok ? 200 : 404 });
}
