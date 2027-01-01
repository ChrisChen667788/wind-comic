import { getUserFromRequest } from '@/app/api/auth/lib';
import { identifier } from '@/lib/series-looks';
import { seriesCaptionAss } from '@/lib/series-captions-ass';
import { readCaptions, editCaptions, CaptionError } from '@/lib/repos/series-captions';
import { resolveCaption } from '@/lib/series-captions';

type Context = { params: Promise<{ id: string }> };
const privacy = { 'Cache-Control': 'private, no-store' };
const reply = (data: object, status = 200) => Response.json(data, { status, headers: privacy });
async function handle(req: Request, ctx: Context, write: boolean) {
  const user = getUserFromRequest(req)?.sub;
  if (!user) return reply({ error: '请先登录。' }, 401);
  const { id } = await ctx.params;
  const query = new URL(req.url).searchParams;
  const project = query.get('project') ?? undefined;
  if (!identifier(id) || (project !== undefined && !identifier(project)))
    return reply({ error: '请选择有效剧集。' }, 400);
  try {
    if (write) {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw new CaptionError('请检查样式设置。');
      return reply(await editCaptions(user, id, body));
    }
    const view = await readCaptions(user, id, project);
    if (query.get('format') !== 'ass') return reply(view);
    if (view.revision !== query.get('revision'))
      throw new CaptionError('样式或剧集已更新，请重新读取。', 409);
    if (!view.lines.length) throw new CaptionError('本集暂无可用对白。', 422);
    if (view.lines.some((line) => resolveCaption(view, line).stale))
      throw new CaptionError('对白或说话人有变化，请重新确认或解除单句颜色。', 409);
    let text;
    try {
      text = seriesCaptionAss(view);
    } catch {
      throw new CaptionError('请核对字幕时间是否适合 ASS 的百分之一秒精度。', 422);
    }
    return new Response(text, {
      headers: {
        ...privacy,
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="dialogue.ass"',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e) {
    if (e instanceof CaptionError) return reply({ error: e.message }, e.status);
    return reply({ error: '字幕样式暂时无法读取或保存，请核对项目数据。' }, 503);
  }
}
export const GET = (req: Request, ctx: Context) => handle(req, ctx, false);
export const PATCH = (req: Request, ctx: Context) => handle(req, ctx, true);
