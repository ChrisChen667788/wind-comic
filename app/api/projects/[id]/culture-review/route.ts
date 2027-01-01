import { getUserFromRequest } from '@/app/api/auth/lib';
import { cultureQueue } from '@/lib/repos/culture-review';
import { EditionError } from '@/lib/language-editions';

type Context = { params: Promise<{ id: string }> };
const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function handle(req: Request, ctx: Context, write: boolean) {
  const user = getUserFromRequest(req);
  if (!user) return reply({ message: '请先登录。' }, 401);
  try {
    const body = write ? await req.json().catch(() => null) : undefined;
    if (write && (!body || Array.isArray(body) || typeof body !== 'object'))
      throw new EditionError('请检查复审记录。', 400);
    return reply(await cultureQueue((await ctx.params).id, user.sub, body));
  } catch (e) {
    if (e instanceof EditionError) return reply({ message: e.message }, e.status);
    return reply({ message: '暂时无法核对复审队列，请稍后重试。' }, 500);
  }
}
export function GET(req: Request, ctx: Context) {
  return handle(req, ctx, false);
}
export function PATCH(req: Request, ctx: Context) {
  return handle(req, ctx, true);
}
