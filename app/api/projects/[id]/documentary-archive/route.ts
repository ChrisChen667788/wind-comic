import { requireProjectAccess } from '@/lib/auth-guard';
import { documentaryArchive, archiveHtml } from '@/lib/repos/documentary-archive';
import { NotReviewer, ReviewConflict } from '@/lib/repos/documentary-review';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const issue = (message: string, status: number) => Response.json({ message }, { status, headers });
async function serve(req: Request, ctx: Ctx, download: boolean) {
  const { id } = await ctx.params;
  const auth = await requireProjectAccess(req, id, 'handoff');
  if (!auth.ok) return issue(auth.message, auth.status);
  try {
    const stamp = download ? (await req.json().catch(() => null))?.stamp : null;
    if (download && (typeof stamp !== 'string' || !/^[0-9a-f]{64}$/.test(stamp)))
      return issue('请先预览当前档案。', 400);
    const data = await documentaryArchive(id, auth.userId, req.signal);
    const access = await requireProjectAccess(req, id, 'handoff');
    if (!access.ok || access.userId !== auth.userId) throw new NotReviewer();
    if (!download) return Response.json(data, { headers });
    if (stamp !== data.stamp) return issue('来源、时间码、许可或审核已变化，请重新预览。', 409);
    if (!data.report.rows.length) return issue('暂无可交付条目。', 422);
    return new Response(archiveHtml(data.report), {
      headers: {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': 'attachment; filename="documentary-review.html"',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (e) {
    if (e instanceof NotReviewer) return issue('项目权限已变化。', 403);
    if (e instanceof ReviewConflict) return issue('请核对主稿镜头编号和时长。', 409);
    return issue('暂时无法整理交付档案。', 503);
  }
}
export function GET(req: Request, ctx: Ctx) {
  return serve(req, ctx, false);
}
export function POST(req: Request, ctx: Ctx) {
  return serve(req, ctx, true);
}
