import { it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db';
import { enqueuePipelineJob, claimNextJob, completeJob } from '@/lib/repos/pipeline-job-repo';
beforeEach(() => db.prepare('DELETE FROM pipeline_jobs').run());
async function add(userId: string, type = 'pull-sheet', payload: unknown = {}, age = 20_000) {
  const job = await enqueuePipelineJob({ userId, type, payload, projectId: 'project-' + userId });
  db.prepare('UPDATE pipeline_jobs SET created_at=? WHERE id=?').run(
    new Date(Date.now() - age).toISOString(),
    job.id,
  );
  return job;
}
const single = { idea: '雨中的车站', scriptIntent: 'preserve' };
it('admits a single locked shot behind a large batch owned by another account', async () => {
  for (let i = 0; i < 120; i++) await add('bulk');
  const shot = await add('small', 'create', single, 1000);
  expect((await claimNextJob())?.id).toBe(shot.id);
});
it('uses the free slot for a second account even if the busy user posts many shorter requests', async () => {
  await add('bulk');
  await claimNextJob();
  for (let i = 0; i < 30; i++) await add('bulk', 'voice-retake', { shots: [{ shotNumber: i + 1 }] });
  const other = await add('small', 'pull-sheet', {}, 500);
  expect((await claimNextJob())?.id).toBe(other.id);
});
it('reserves at most two jobs per signed-in account across task types and returns a slot after completion', async () => {
  await add('a');
  await add('a');
  await add('a', 'voice-retake', { shots: [{}, {}] });
  const first = await claimNextJob();
  expect(first).not.toBeNull();
  expect(await claimNextJob()).not.toBeNull();
  expect(await claimNextJob()).toBeNull();
  await completeJob(first!.id);
  expect(await claimNextJob()).not.toBeNull();
});
it('gives an old job its turn despite a steady stream of new short requests', async () => {
  const first = await add('slow', 'pull-sheet', {}, 121000);
  for (let i = 0; i < 8; i++) await add('short' + i, 'voice-retake', { shots: [{ shotNumber: 1 }] }, 50);
  expect((await claimNextJob())?.id).toBe(first.id);
});
it('promotes one voice line only and ignores client priority hints, auto scripts and multi-shot drafts', async () => {
  const older = await add('a', 'create', { ...single, scriptIntent: 'auto', short_job: 1 }, 80000);
  await add('b', 'create', { ...single, idea: '李：段落一\n杨：段落二' }, 60000);
  await add('c', 'voice-retake', { shots: [{ shotNumber: 1 }, { shotNumber: 2 }] });
  const line = await add('d', 'voice-retake', { shots: [{ shotNumber: 1 }] }, 200);
  expect((await claimNextJob())?.id).toBe(line.id);
  expect((await claimNextJob())?.id).toBe(older.id);
});
