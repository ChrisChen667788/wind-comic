import { getUserFromRequest } from '@/app/api/auth/lib';
import { listSeriesEpisodes } from '@/lib/repos/series-repo';
import { getDbDriver } from '@/lib/db-driver';
import { loadCheckpoints, checkpointSummary } from '@/lib/pipeline-checkpoints';

const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const stages = new Map(
  Object.entries({
    director: '导演规划',
    styleBible: '画风',
    writer: '剧本',
    character: '角色',
    scene: '场景',
    storyboard: '分镜',
    storyboardRender: '分镜图',
    video: '镜头视频',
    pilot: '试制样片',
    editor: '剪辑',
    review: '审片',
    finalize: '交付',
  }),
);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req)?.sub;
  if (!user) return reply({ error: '请先登录。' }, 401);
  const { id } = await params;
  const project = new URL(req.url).searchParams.get('project');
  const ep = (await listSeriesEpisodes(id, user)).find((e) => e.id === project);
  if (!ep) return reply({ error: '找不到此集。' }, 404);
  const db = getDbDriver();
  const job = await db.get<{ state: string; step: string }>(
    "SELECT state,step FROM pipeline_jobs WHERE project_id=? AND user_id=? AND type='create' ORDER BY CASE WHEN state IN ('running','queued') THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 1",
    [project, user],
  );
  const cp = await loadCheckpoints(ep.id);
  const pending = job?.state === 'running' || job?.state === 'queued';
  const rendered = cp.videos.filter((x) => !x.isAnimatic && x.status !== 'error').length;
  const stage = cp.hasFinalVideo
    ? '检查成片'
    : cp.videos.length
      ? '镜头视频或剪辑'
      : cp.storyboards.length
        ? '分镜图或视频'
        : cp.storyboardPlans.length
          ? '分镜规划'
          : cp.script
            ? '剧本与美术'
            : cp.plan
              ? '导演规划'
              : '尚无已保存步骤';
  return reply({
    project: ep.id,
    number: ep.episode_number,
    status: ep.status,
    saved: checkpointSummary(cp),
    stage,
    rendered,
    shots: cp.script?.shots?.length ?? 0,
    queueStage: job ? (stages.get(job.step) ?? null) : null,
    pending,
    canResume: ep.status === 'failed' && !pending,
  });
}
