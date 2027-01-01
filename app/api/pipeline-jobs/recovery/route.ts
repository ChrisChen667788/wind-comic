import { type NextRequest } from 'next/server';
import { getUserFromRequest } from '../../auth/lib';
import {
  previewRecovery,
  applyRecovery,
  RecoveryChanged,
  validSelection,
} from '@/lib/repos/batch-recovery-repo';
export const runtime = 'nodejs';
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function POST(request: NextRequest) {
  const actor = getUserFromRequest(request);
  if (!actor?.sub) return reply({}, 401);
  const body = await request.json().catch(() => null);
  if (!validSelection(body?.ids)) return reply({}, 400);
  try {
    if (body.action === 'preview') return reply(await previewRecovery(actor.sub, body.ids));
    // Older servers reject this distinct action instead of resuming every ready job.
    const selective = body.action === 'resume_selected';
    if (
      (!selective && body.action !== 'resume') ||
      body.confirmed !== true ||
      !body.preview ||
      (selective ? !validSelection(body.selected) : body.selected !== undefined)
    ) return reply({}, 400);
    const queued = await applyRecovery(actor.sub, body.ids, body.preview, body.selected);
    if (process.env.PIPELINE_QUEUE === '1') {
      const { ensurePipelineWorker } = await import('@/lib/pipeline-worker');
      ensurePipelineWorker();
    }
    return reply({ queued, active: process.env.PIPELINE_QUEUE === '1' });
  } catch (err) {
    if (err instanceof RecoveryChanged) return reply({}, 409);
    return reply({}, 503);
  }
}
