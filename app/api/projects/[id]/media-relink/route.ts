import { requireProjectAccess } from '@/lib/auth-guard';
import { findMissingMedia, rememberMedia, restoreMedia, RelinkError } from '@/lib/media-relink';
import { maxRelinkBytes } from '@/lib/media-relink-format';
import { InventoryTooLarge } from '@/lib/project-inventory';
import { readHandoffBody } from '@/lib/handoff-request';
import { HandoffCheckError } from '@/lib/handoff-check';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
let active = 0;
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'cache-control': 'private, no-store' } });
async function handle(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectAccess(request, id, 'edit');
  if (!access.ok) return reply({ message: access.message }, access.status);
  if (active >= 2) return reply({ message: '有其他扫描或恢复在进行，请稍后重试。' }, 429);
  active++;
  try {
    if (request.method === 'GET') return reply(await findMissingMedia(id, request.signal));
    const action = request.headers.get('x-wind-relink');
    if (request.method === 'POST' && action === 'remember')
      return reply(await rememberMedia(id, request.signal));
    const ref = request.headers.get('x-wind-reference') || '';
    if (request.method !== 'PUT' || action !== 'restore' || !/^[a-f0-9]{64}$/.test(ref))
      return reply({ message: '请先选择缺失的素材并确认恢复。' }, 400);
    const data = await readHandoffBody(request, maxRelinkBytes);
    const recheck = await requireProjectAccess(request, id, 'edit');
    if (!recheck.ok || recheck.userId !== access.userId) return reply({ message: '编辑权限已变化。' }, 403);
    return reply(await restoreMedia(id, ref, data, request.signal));
  } catch (e) {
    if (e instanceof RelinkError) return reply({ message: e.message }, e.status);
    if (e instanceof InventoryTooLarge) return reply({ message: '素材超过清单上限。' }, 413);
    if (e instanceof HandoffCheckError)
      return reply({ message: '请检查文件大小和内容。' }, e.code === 'size' ? 413 : 400);
    return reply({ message: '无法核对媒体，请检查本机存储和数据库。' }, 503);
  } finally {
    active--;
  }
}
export { handle as GET, handle as POST, handle as PUT };
