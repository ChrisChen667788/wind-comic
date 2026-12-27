import { requireUser } from '@/lib/auth-guard';
import { HandoffCheckError, maxPackageBytes } from '@/lib/handoff-check';
import { restoreHandoff } from '@/lib/handoff-restore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
let active = false;

async function readPackage(request: Request) {
  if (!request.body) throw new HandoffCheckError('corrupt');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxPackageBytes) {
        await reader.cancel().catch(() => {});
        throw new HandoffCheckError('size');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, length);
}

export async function POST(request: Request) {
  const guard = requireUser(request);
  if (!guard.ok) return Response.json({ message: guard.message }, { status: guard.status });
  if (
    request.headers.get('content-type') !== 'application/zip' ||
    request.headers.get('x-wind-import') !== 'create-copy'
  )
    return Response.json({ message: '请选择交接包并确认新建副本。' }, { status: 415 });
  if (Number(request.headers.get('content-length')) > maxPackageBytes)
    return Response.json({ message: '文件过大。' }, { status: 413 });
  if (active) return Response.json({ message: '正在处理其他导入，请稍后重试。' }, { status: 429 });
  active = true;
  try {
    const created = await restoreHandoff(await readPackage(request), guard.userId, request.signal);
    return Response.json(created, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    if (e instanceof HandoffCheckError)
      return Response.json({ message: e.message }, { status: e.code === 'size' ? 413 : 400 });
    return Response.json({ message: '导入未完成，请核对媒体存储和数据库。' }, { status: 503 });
  } finally {
    active = false;
  }
}
