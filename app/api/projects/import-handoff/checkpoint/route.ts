import { requireUser } from '@/lib/auth-guard';
import { HandoffCheckError } from '@/lib/handoff-check';
import { ImportProblem, transferHandoff } from '@/lib/handoff-checkpoint';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
let active = 0;
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function handle(request: Request) {
  const guard = requireUser(request);
  if (!guard.ok) return reply({ message: guard.message }, guard.status);
  if (active >= 2 && request.method !== 'DELETE')
    return reply({ message: '其他导入正在保存，请稍后继续。' }, 429);
  active++;
  try {
    return reply(await transferHandoff(request, guard.userId));
  } catch (e) {
    if (e instanceof ImportProblem) return reply({ message: e.message }, e.status);
    if (e instanceof HandoffCheckError) return reply({ message: e.message }, e.code === 'size' ? 413 : 400);
    return reply({ message: '保存中断，请检查工作室存储后继续。' }, 503);
  } finally {
    active--;
  }
}
export { handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
