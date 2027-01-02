import { normalizeLocale } from '@/lib/i18n';
import { requireUser } from '@/lib/auth-guard';
import { searchWorkbench } from '@/lib/repos/workbench-find';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
// A read-only search. Project terms must stay out of URL history and access logs.
export async function POST(req: Request) {
  const user = requireUser(req);
  if (!user.ok) return reply({ message: user.message }, user.status);
  const body = await req.json().catch(() => null);
  const offset = body?.offset ?? 0;
  if (
    typeof body?.q !== 'string' ||
    body.q.length > 96 ||
    !body.q.trim() ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 2147483647 ||
    offset % 12
  )
    return reply({ message: '请输入最多 96 个字符。' }, 400);
  try {
    return reply(
      await searchWorkbench(
        user.userId,
        body.q.trim(),
        offset,
        normalizeLocale(typeof body.locale === 'string' ? body.locale : 'zh-CN'),
      ),
    );
  } catch {
    return reply({ message: '暂时无法查询。' }, 503);
  }
}
