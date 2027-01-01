import { randomUUID } from 'node:crypto';
import { beforeEach, it, expect } from 'vitest';
import { db, now } from '@/lib/db';
import {
  enqueuePipelineJob,
  claimNextJob,
  heartbeatJob,
  completeJob,
  appendJobProgress,
  setJobStep,
  failJob,
  getPipelineJob,
  getJobProgressLog,
  recoverOrphanJobs,
  requeueJob,
} from '@/lib/repos/pipeline-job-repo';
beforeEach(() => {
  db.prepare('DELETE FROM pipeline_jobs').run();
});
const setup = async () => {
  const projectId = randomUUID();
  const { id } = await enqueuePipelineJob({ type: 'create', projectId, payload: {} });
  const claim = await claimNextJob();
  expect(claim?.id).toBe(id);
  db.prepare('UPDATE pipeline_jobs SET heartbeat_at=? WHERE id=?').run(new Date(0).toISOString(), id);
  return { id, projectId };
};
it('fences every stale mutation after a second claim', async () => {
  const { id } = await setup();
  expect((await recoverOrphanJobs()).requeued).toBe(1);
  const next = await claimNextJob();
  expect(next).toMatchObject({ id, attempts: 2, state: 'running' });
  await heartbeatJob(id, 1);
  await setJobStep(id, 'stale', 1);
  await appendJobProgress(id, { type: 'stale', data: {} }, 1);
  await completeJob(id, 1);
  await failJob(id, 'stale', { terminal: true, attempt: 1 });
  expect(await getPipelineJob(id)).toEqual(next);
  expect(await getJobProgressLog(id)).toEqual([]);
  await setJobStep(id, 'fresh', 2);
  await appendJobProgress(id, { type: 'fresh', data: {} }, 2);
  expect((await getJobProgressLog(id)).map((x) => x.type)).toEqual(['fresh']);
  await completeJob(id, 2);
  expect(await getPipelineJob(id)).toMatchObject({ state: 'done', step: 'fresh' });
});
it.each(['sending', 'accepted', 'uncertain'])(
  'requires order review before reclaiming %s work',
  async (status) => {
    const { id, projectId } = await setup();
    db.prepare(
      "INSERT INTO project_video_submissions(id,project_id,run_digest,shot_number,provider,status,submitted_at,updated_at) VALUES(?,?,'test',1,'local',?,?,?)",
    ).run(randomUUID(), projectId, status, now(), now());
    await recoverOrphanJobs();
    expect(await getPipelineJob(id)).toMatchObject({ state: 'failed', step: 'video-review' });
    expect(await claimNextJob()).toBeNull();
    expect(await requeueJob(id)).toBe(false);
    db.prepare("UPDATE project_video_submissions SET status='reviewed' WHERE project_id=?").run(projectId);
    expect(await claimNextJob()).toBeNull();
    expect(await requeueJob(id)).toBe(true);
    const current = await claimNextJob();
    expect(current?.id).toBe(id);
    await completeJob(id, current!.attempts);
  },
);
it('blocks a delayed worker from paying for a new shot but preserves its accepted receipt', async () => {
  const { id, projectId } = await setup();
  const { withWorkerLease } = await import('@/lib/worker-lease');
  const { submitVideoOnce, acceptedVideoRequest, videoReceipts } =
    await import('@/lib/repos/video-submission-repo');
  const { SubmissionPending } = await import('@/lib/video-submission');
  const scope = { projectId, shot: 1, run: randomUUID() };
  let created = 0;
  await withWorkerLease({ id, attempts: 1 }, async () => {
    await submitVideoOnce(scope, 'veo', 0, async () => {
      created++;
      await acceptedVideoRequest('fixture');
      await recoverOrphanJobs();
      return {
        provider: 'veo',
        videoUrl: 'https://example.invalid/movie.mp4',
        upstreamId: 'fixture',
        estCostCny: 2,
      };
    });
    await expect(
      submitVideoOnce({ ...scope, shot: 2 }, 'veo', 0, async () => {
        created++;
        return { provider: 'veo', videoUrl: 'https://example.invalid/unexpected.mp4' };
      }),
    ).rejects.toBeInstanceOf(SubmissionPending);
  });
  expect(created).toBe(1);
  expect(await videoReceipts(projectId)).toMatchObject([
    { status: 'finished', cost: { source: 'estimate', cny: 2 } },
  ]);
  expect((await getPipelineJob(id))?.step).toBe('video-review');
});
