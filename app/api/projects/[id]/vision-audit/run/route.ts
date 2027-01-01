/**
 * /api/projects/[id]/vision-audit/run  · v3.4.1
 *
 * POST 触发对该项目所有 storyboard 关键帧的成片质检 (画面 vs 剧本).
 * 从 project_assets 拉 storyboard (图 + description) + timeline (台词/情绪),
 * 逐镜跑 auditShotVsScript, 持久化, 返回 summary.
 *
 * 注意: vision 调用按镜烧钱, 所以是用户显式触发 (不在生成流程里自动跑).
 * 并发限 3, 防一次性打爆上游.
 *
 * Auth: 登录用户.
 */
import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { NextResponse } from 'next/server';
import { requireProjectAccess } from '@/lib/auth-guard';
import { guardPaidEndpoint } from '@/lib/paid-endpoint-guard';
import { getUserFromRequest } from '../../../../auth/lib';
import { getDbDriver } from '@/lib/db-driver';
import { normalizeAssetRow } from '@/lib/asset-storage';
import { matchesApproval } from '@/lib/lip-targets';
import { readLipReview } from '@/lib/repos/lip-targets';
import { inventorySources } from '@/lib/project-inventory';
import { storyboardText } from '@/lib/storyboard-text';
import { listLatestStoryboards } from '@/lib/repos/asset-repo';
import {
  auditShotVsScript,
  saveShotAudit,
  getProjectAudits,
  aggregateFilmAudit,
  type ShotScriptContext,
} from '@/lib/vision-audit';

export const runtime = 'nodejs';
export const maxDuration = 300;

const CONCURRENCY = 3;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBudgetHold(hold => postWithBudget(request, { params }, hold));
}

async function postWithBudget(request: Request, { params }: { params: Promise<{ id: string }> }, hold: BudgetHold) {
  const { id } = await params;
  // v12.388:此前**只验登录、不验归属** —— 文件抬头的注释也只写了「Auth: 登录用户」,
  // 说明是写码时就漏的,不是后来被删的。后果是典型 IDOR:任意登录用户拿着别人的
  // projectId 就能 POST 这里,服务端会对**受害者项目**的每张分镜图调 GPT-4o Vision,
  // 结果里原样返回对方的画面描述、台词、情绪标注 —— 既烧 owner 的额度,
  // 又把他的私有创作内容读走。同目录其他写操作路由早就有归属校验了。
  //
  // 而且本文件抬头自己写着「vision 调用**按镜烧钱**」,却连付费守卫都没有 ——
  // 两道闸一起补:先确认「这项目是不是你的」,再确认「你还有额度」。
  const _g = await requireProjectAccess(request, id, 'spend');
  if (!_g.ok) return NextResponse.json({ error: _g.message }, { status: _g.status });
  const _paid = await guardPaidEndpoint(request, { pendingCostCny: 1, hold });
  if (!_paid.ok) return _paid.response;

  // storyboard assets — 图 + description
  // v13.10:每镜只审当前那行。原来同镜多行逐行审 —— 每行一次付费视觉调用,旧稿的分数还和新稿混在一起
  const boards = await listLatestStoryboards(id);
  const body = request.body ? await request.json().catch(()=>null) : {};
  if (!body || typeof body!=='object' || Array.isArray(body))
    return NextResponse.json({error:'质检请求无效。'},{status:400});
  const reviewed = new Map<number,string>();
  if ('lipApprovals' in body) {
    const approvals:unknown=body.lipApprovals;
    if(!Array.isArray(approvals)||!approvals.length||approvals.length>boards.length)
      return NextResponse.json({error:'请逐镜核对后再质检。'},{status:400});
    const {targets}=await readLipReview(id);
    const byShot=new Map(targets.map(t=>[t.shot,t]));
    for(const a of approvals){
      const t=byShot.get(a?.shot);
      if(!t?.face||!matchesApproval(t,a)||reviewed.has(t.shot))
        return NextResponse.json({error:'本批素材或授权已变化。'},{status:409});
      reviewed.set(t.shot,t.face);
    }
  }
  const storyboards = !reviewed.size ? boards :
    boards.filter(b=>b.shot_number!=null && reviewed.has(b.shot_number) && reviewed.get(b.shot_number)===inventorySources(b)[0]);
  if(reviewed.size && storyboards.length!==reviewed.size)
    return NextResponse.json({error:'分镜已变化。'},{status:409});

  if (storyboards.length === 0) {
    return NextResponse.json({ error: '该项目还没有分镜, 无法质检' }, { status: 400 });
  }

  // timeline asset — 可能含 per-shot 台词/情绪
  const timelineRow = await getDbDriver().get(`SELECT data FROM project_assets WHERE project_id = ? AND type = 'timeline' LIMIT 1`, [id]) as any;
  const timelineByShot = new Map<number, { dialogue?: string; emotion?: string }>();
  if (timelineRow?.data) {
    try {
      const parsed = JSON.parse(timelineRow.data);
      const shots = Array.isArray(parsed) ? parsed : (parsed.shots || parsed.timeline || []);
      for (const s of shots) {
        const n = Number(s.shotNumber ?? s.shot_number);
        if (Number.isFinite(n)) timelineByShot.set(n, { dialogue: s.dialogue, emotion: s.emotion });
      }
    } catch { /* ignore */ }
  }

  // 组装审核任务
  type Task = { imageUrl: string; ctx: ShotScriptContext };
  const tasks: Task[] = [];
  for (const sb of storyboards) {
    const { mediaUrls, persistentUrl } = normalizeAssetRow({ ...sb, media_urls: sb.media_urls ?? undefined });
    const imageUrl = reviewed.size ? reviewed.get(sb.shot_number!) : persistentUrl || mediaUrls?.[0];
    if (!imageUrl) continue;
    const description = storyboardText(sb.data); // v13.9:description / prompt 两种存法(重生分镜图后只有 prompt)
    const shotNumber = sb.shot_number ?? tasks.length + 1;
    const tl = timelineByShot.get(shotNumber);
    tasks.push({
      imageUrl,
      ctx: {
        shotNumber,
        sceneDescription: description.slice(0, 400),
        dialogue: tl?.dialogue,
        mood: tl?.emotion,
      },
    });
  }

  if (tasks.length === 0) {
    return NextResponse.json({ error: '分镜都没有可用关键帧图', persisted: false }, { status: 400 });
  }

  // 并发跑, 限 CONCURRENCY
  let cursor = 0;
  let okCount = 0;
  let failCount = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const my = tasks[cursor++];
      const r = await auditShotVsScript(my.imageUrl, my.ctx);
      if (r) { await saveShotAudit(id, r); okCount++; }
      else { failCount++; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, worker));

  const audits = await getProjectAudits(id);
  return NextResponse.json({
    projectId: id,
    requested: tasks.length,
    scored: okCount,
    skipped: failCount,
    summary: aggregateFilmAudit(audits),
    audits,
  });
}
