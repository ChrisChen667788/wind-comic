import { getUserFromRequest } from '@/app/api/auth/lib';
import { readAddressBook, writeAddressBook } from '@/lib/repos/address-terms';
import { EditionError } from '@/lib/language-editions';
import { SUPPORTED_LANGUAGES } from '@/lib/language-detect';

type Context = { params: Promise<{ id: string }> };
const reply = (value: object, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
function language(req: Request) {
  const lang = new URL(req.url).searchParams.get('language') ?? '';
  if (lang === 'zh' || !Object.hasOwn(SUPPORTED_LANGUAGES, lang))
    throw new EditionError('请选择译制语言。', 400);
  return lang;
}
function fail(error: unknown) {
  if (error instanceof EditionError) return reply({ message: error.message }, error.status);
  return reply({ message: '暂时无法核对称谓，请保留草稿再试。' }, 500);
}
export async function GET(req: Request, ctx: Context) {
  const user = getUserFromRequest(req);
  if (!user) return reply({ message: '请先登录。' }, 401);
  try {
    return reply(await readAddressBook((await ctx.params).id, user.sub, language(req)));
  } catch (e) {
    return fail(e);
  }
}
export async function PUT(req: Request, ctx: Context) {
  const user = getUserFromRequest(req);
  if (!user) return reply({ message: '请先登录。' }, 401);
  const body = await req.json().catch(() => null);
  try {
    return reply(
      await writeAddressBook((await ctx.params).id, user.sub, language(req), body?.revision, body?.entries),
    );
  } catch (e) {
    return fail(e);
  }
}
