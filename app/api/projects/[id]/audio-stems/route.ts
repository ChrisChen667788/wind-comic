import { requireProjectAccess } from '@/lib/auth-guard';
import { validUse } from '@/lib/asset-rights';
import { spokenLanguage } from '@/lib/audio-stems';
import { describeStems, packStems, StemError } from '@/lib/stem-export';
import { InvalidCaptionEdit, InvalidShotList, PackageLimit } from '@/lib/project-handoff';
export const runtime = 'nodejs';
export const maxDuration = 180;
const headers = { 'Cache-Control': 'private, no-store' };
const json = (body: object, status = 200) => Response.json(body, { status, headers });
type Context = { params: Promise<{ id: string }> };
function error(e: unknown) {
  if (e instanceof StemError) return json({ message: e.message }, e.status);
  if (e instanceof InvalidCaptionEdit || e instanceof InvalidShotList || e instanceof PackageLimit)
    return json({ message: '请核对镜号、字幕时段和素材数量。' }, 422);
  return json({ message: '无法读取交付内容，请稍后重试。' }, 503);
}
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const g = await requireProjectAccess(req, id, 'handoff');
  if (!g.ok) return json({ message: g.message }, g.status);
  const purpose = new URL(req.url).searchParams.get('purpose') ?? 'internal';
  if (!validUse(purpose)) return json({ message: '用途无效。' }, 400);
  try {
    return json((await describeStems(id, purpose, req.signal)).offer);
  } catch (e) {
    return error(e);
  }
}
let busy = false;
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const guard = await requireProjectAccess(req, id, 'handoff');
  if (!guard.ok) return json({ message: guard.message }, guard.status);
  const b = await req.json().catch(() => null);
  if (
    !validUse(b?.purpose) ||
    !spokenLanguage(b.language) ||
    !Array.isArray(b.selected) ||
    b.selected.length > 128 ||
    typeof b.revision !== 'string'
  )
    return json({ message: '请确认用途、语言和已选音轨。' }, 400);
  if (busy) return json({ message: '正在生成其他分轨包，请稍后再试。' }, 429);
  busy = true;
  try {
    const ctx = await describeStems(id, b.purpose, req.signal);
    if (ctx.offer.revision !== b.revision) throw new StemError('素材、授权或字幕已更新，请重新核对。', 409);
    const { zip, manifest } = await packStems(ctx, b.selected, b.language, req.signal);
    if (!(await requireProjectAccess(req, id, 'handoff')).ok) throw new StemError('项目权限已变化。', 403);
    if ((await describeStems(id, b.purpose, req.signal)).offer.revision !== b.revision)
      throw new StemError('交付期间项目发生变化，请重新核对。', 409);
    return new Response(zip as Uint8Array<ArrayBuffer>, {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="wind-comic-audio.zip"',
        'X-Stem-Count': String(manifest.stems.length),
        'X-Stem-Gaps': String(manifest.missing.length + manifest.inputs.filter((t) => t.issue).length),
      },
    });
  } catch (e) {
    return error(e);
  } finally {
    busy = false;
  }
}
