/**
 * POST /api/projects/[id]/candidates/pick · 阶段二十九 v12.34.0(九宫格 2/3)
 *
 * 用户从九宫格里选中一格 → 该候选帧「上位」为这镜的 storyboard 资产(后续视频生成的首帧 seed)。
 * 服务端权威:从落库的候选集取图(不信客户端传的 URL),校验 pickedId 合法。
 *
 * New clients send setId alongside pickedId. Undo requires the exact receipt for the still-current pick.
 * 200 → { ok:true, shotNumber, pickedId, imageUrl }
 * 400 非法 id / 404 无候选集 / 401 未登录 / 403 非属主
 */
import {candidateRevision} from '@/lib/candidate-decision';
import { readTrace } from '@/lib/reference-trace';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDbDriver, type DbExecutor } from '@/lib/db-driver';
import { getLatestCandidateSet, createAsset, getLatestStoryboard, getAsset } from '@/lib/repos/asset-repo';
import { getUserFromRequest } from '../../../../auth/lib';
import { storyboardBaseline } from '@/lib/candidate-baseline';
import { validatePick } from '@/lib/candidate-grid';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface StoredCandidate { id: string; index?: number; variantLabel?: string; prompt?: string; imageUrl: string }

function parseData(raw: unknown): { candidates?: StoredCandidate[]; storyboardBaseline?: string | null; referenceTrace?: unknown; reviewChoice?: {id?: string} } {
  if (!raw) return {};
  if (typeof raw === 'object') return raw as { candidates?: StoredCandidate[] };
  if (typeof raw === 'string') { try { return JSON.parse(raw) ?? {}; } catch { return {}; } }
  return {};
}

class StalePick extends Error {}
const stale = () => NextResponse.json({error:'候选批次或分镜已改变，请刷新后核对。'}, {status:409});
const forbidden = () => NextResponse.json({error:'没有该项目的编辑权限。'}, {status:403});

async function owner(db:DbExecutor, projectId:string, lock=false) {
  const suffix = lock && getDbDriver().dialect === 'postgres' ? ' FOR UPDATE' : '';
  return (await db.get<{user_id:string}>('SELECT user_id FROM projects WHERE id = ?' + suffix, [projectId]))?.user_id;
}

async function undoPick(tx:DbExecutor, projectId:string, shotNumber:number, receipt:string) {
  const row = await getLatestStoryboard(projectId,shotNumber,tx);
  if (!row || row.id !== receipt || row.updated_at !== row.created_at || row.version !== 1) throw new StalePick();
  const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
  if (!data?.picked || data.pickReceipt !== receipt || !Object.hasOwn(data,'previousStoryboardId')) throw new StalePick();
  // Only undo this unedited selection. Earlier storyboard rows and files are never removed.
  const result = await tx.run(
    'DELETE FROM project_assets WHERE id = ? AND project_id = ? AND type = ? AND shot_number = ? AND version = 1 AND updated_at = created_at',
    [receipt,projectId,'storyboard',shotNumber],
  );
  if (result.changes !== 1) throw new StalePick();
  const previous = await getLatestStoryboard(projectId,shotNumber,tx);
  if ((previous?.id ?? null) !== data.previousStoryboardId) throw new StalePick();
  const urls = typeof previous?.media_urls === 'string' ? JSON.parse(previous.media_urls) : previous?.media_urls;
  return NextResponse.json({ok:true,undone:true,shotNumber,imageUrl:previous?.persistent_url || urls?.[0] || null});
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const payload = getUserFromRequest(request);
  if (!payload?.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const {shotNumber, pickedId, setId, undoReceipt} = body ?? {};
  if (!Number.isSafeInteger(shotNumber) || shotNumber < 1 ||
      (setId !== undefined && (typeof setId !== 'string' || !setId)) ||
      (undoReceipt !== undefined
        ? (typeof undoReceipt !== 'string' || !undoReceipt || pickedId !== undefined || setId !== undefined)
        : (typeof pickedId !== 'string' || !pickedId))) {
    return NextResponse.json({error:'镜号或操作参数不正确。'}, {status:400});
  }
  const db = getDbDriver();
  try {
    if (await owner(db,projectId) !== payload.sub) return forbidden();
    if (undoReceipt) return await db.transaction(async tx => {
      if (await owner(tx,projectId,true) !== payload.sub) return forbidden();
      return undoPick(tx,projectId,shotNumber,undoReceipt);
    });

    // Older clients omit setId. Resolve their latest batch only once, before persisting any image.
    const batch = setId ? await getAsset(setId) : await getLatestCandidateSet(projectId, shotNumber);
    if (!batch || batch.project_id !== projectId || batch.type !== 'candidate_set' || batch.shot_number !== shotNumber) {
      return NextResponse.json({error:'找不到这一镜的候选集。'}, {status:404});
    }
    const stored = parseData(batch.data);
    const candidates = stored.candidates ?? [];
    const { reviewChoice } = stored;
    try { validatePick(candidates,pickedId); } catch {
      return NextResponse.json({error:'无效候选。'}, {status:400});
    }
    const picked = candidates.find(c=>c.id === pickedId);
    if (!picked?.imageUrl) return NextResponse.json({error:'选中候选缺图。'}, {status:400});
    const currentBoard = await getLatestStoryboard(projectId, shotNumber);
    const baseline = storyboardBaseline(currentBoard);
    if (stored.storyboardBaseline !== undefined && stored.storyboardBaseline !== baseline) return stale();
    const seen=candidateRevision(batch,currentBoard);
    // Legacy clients cannot compare a pending team recommendation.
    if ((reviewChoice?.id || body.revision !== undefined) && body.revision !== seen) return stale();
    const { persistAsset } = await import('@/lib/asset-storage');
    const pickedPersisted = await persistAsset(picked.imageUrl).catch(() => null);
    if (!pickedPersisted) console.warn('[candidates/pick] 落盘失败，回退外链，图片会过期。');
    const imageUrl = pickedPersisted?.url || picked.imageUrl;
    return await db.transaction(async tx => {
      if (await owner(tx,projectId,true) !== payload.sub) return forbidden();
      const snapshot = await getAsset(batch.id,tx);
      if (!snapshot || snapshot.project_id !== projectId || snapshot.shot_number !== shotNumber ||
          snapshot.type !== 'candidate_set' || snapshot.data !== batch.data) throw new StalePick();
      const previous = await getLatestStoryboard(projectId,shotNumber,tx);
      if (storyboardBaseline(previous) !== baseline) throw new StalePick();
      if(candidateRevision(snapshot,previous)!==seen)throw new StalePick();
      const receipt = 'sb-pick-' + randomUUID();
      await createAsset({
        id: receipt, projectId, type:'storyboard', name:`Shot ${shotNumber}(九宫格选定 ${pickedId})`,
        mediaUrls:[imageUrl], persistentUrl: pickedPersisted?.url || null, shotNumber,
        data:{referenceTrace:readTrace(stored.referenceTrace),prompt:picked.prompt || '',fromCandidate:pickedId,variantLabel:picked.variantLabel,picked:true,
          pickedAt:new Date().toISOString(),candidateSetId:batch.id,pickReceipt:receipt,previousStoryboardId:previous?.id ?? null},
      },tx);
      if ((await getLatestStoryboard(projectId,shotNumber,tx))?.id !== receipt) throw new StalePick();
      return NextResponse.json({ok:true,shotNumber,pickedId,imageUrl,receipt});
    });
  } catch (err) {
    if (err instanceof StalePick) return stale();
    return NextResponse.json({error:'未能更改分镜，请刷新后核对。'}, {status:500});
  }
}
