import { requireProjectAccess } from '@/lib/auth-guard';
import { readHandoffBody } from '@/lib/handoff-request';
import { makeChannelPackage } from '@/lib/repos/channel-package';
import { InvalidTarget, VersionChanged, DecisionDenied } from '@/lib/repos/client-versions';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const fail = (message: string, status: number) => Response.json({ message }, { status, headers });
export async function POST(req: Request, { params }: { params: Promise<{ id: string; kitId: string }> }) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return fail(access.message, access.status);
  const allowed = async () => {
    const edit = await requireProjectAccess(req, id, 'edit');
    const out = await requireProjectAccess(req, id, 'export');
    return edit.ok && out.ok && edit.userId === access.userId && out.userId === access.userId;
  };
  if (!(await allowed())) return fail('需要编辑和导出权限。', 403);
  let payload: unknown;
  try {
    payload = JSON.parse((await readHandoffBody(req, 4096)).toString('utf8'));
  } catch {
    return fail('请重新选择交付版本。', 400);
  }
  try {
    const { name, sha256, version, zip } = await makeChannelPackage(id, kitId, payload, req.signal, allowed);
    if (!(await allowed())) throw new DecisionDenied();
    return new Response(new Uint8Array(zip), {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="' + name + '"',
        'X-Wind-Source': sha256,
        'X-Wind-Version': String(version),
      },
    });
  } catch (e) {
    if (e instanceof InvalidTarget) return fail('仅可使用已登记的交付规格。', 400);
    if (e instanceof DecisionDenied) return fail('请核对导出权限。', 403);
    if (e instanceof VersionChanged) return fail('审批、成片或素材授权已变化，请刷新核对。', 409);
    return fail('无法完整核验画面、音轨或缩略图。请检查本地 MP4 和 FFmpeg 后再试。', 422);
  }
}
