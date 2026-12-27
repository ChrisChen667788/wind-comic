import { isPrimaryScript } from '@/lib/script-asset';
import { NextResponse } from 'next/server';
import { requireProjectAccess } from '@/lib/auth-guard';
import { getAsset } from '@/lib/repos/asset-repo';
import { findUserById } from '@/lib/repos/user-repo';
import { scriptAssetRevision } from '@/lib/polish-revision';
import { listScriptNotes, addScriptNote, updateScriptNote } from '@/lib/repos/script-notes';
type Context = { params: Promise<{ id: string }> };
const fail = (message: string, status: number) => NextResponse.json({ message }, { status });
const conflict = () => fail('稿件或批注已更新，请重新读取并核对。', 409);
async function handle(req: Request, ctx: Context, action: 'read' | 'add' | 'status' | 'remove') {
  const { id } = await ctx.params;
  const level = action === 'read' ? 'view' : action === 'status' ? 'edit' : 'comment';
  const auth = await requireProjectAccess(req, id, level);
  if (!auth.ok) return fail('请检查登录状态和项目权限。', auth.status);
  const assetId = new URL(req.url).searchParams.get('assetId');
  if (!assetId) return fail('请选择剧本。', 400);
  const asset = await getAsset(assetId);
  if (!asset || asset.type !== 'script' || !isPrimaryScript(asset.name) || asset.project_id !== id) return fail('找不到剧本。', 404);
  if (action === 'read') {
    const [notes, editor, commenter] = await Promise.all([
      listScriptNotes(asset, auth.userId),
      requireProjectAccess(req, id, 'edit'),
      requireProjectAccess(req, id, 'comment'),
    ]);
    return NextResponse.json(
      {
        notes,
        canEdit: editor.ok,
        canComment: commenter.ok,
        scriptRevision: scriptAssetRevision(asset.data),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const input = await req.json().catch(() => null);
  if (!input || typeof input !== 'object') return fail('批注格式不正确。', 400);
  if (action === 'add') {
    if (input.scriptRevision !== scriptAssetRevision(asset.data)) return conflict();
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text || text.length > 500 || !Number.isSafeInteger(input.line) || input.line < 1)
      return fail('选择正文行并填写 1 至 500 字的批注。', 400);
    const user = await findUserById(auth.userId);
    if (!user) return fail('请重新登录。', 401);
    const result = await addScriptNote(asset, user, input.line, text);
    if (result === 'invalid') return fail('请检查正文位置和批注长度。', 400);
    if (result !== 'ok') return conflict();
  } else {
    if (
      typeof input.id !== 'string' ||
      !Number.isSafeInteger(input.version) ||
      (action === 'status' && typeof input.done !== 'boolean')
    )
      return fail('批注参数不正确。', 400);
    const updated = await updateScriptNote(
      asset,
      input.id,
      input.version,
      action === 'status' ? { done: input.done } : { removeBy: auth.userId },
    );
    if (!updated) return conflict();
  }
  return NextResponse.json({ ok: true });
}
export const GET = (req: Request, ctx: Context) => handle(req, ctx, 'read');
export const POST = (req: Request, ctx: Context) => handle(req, ctx, 'add');
export const PATCH = (req: Request, ctx: Context) => handle(req, ctx, 'status');
export const DELETE = (req: Request, ctx: Context) => handle(req, ctx, 'remove');
