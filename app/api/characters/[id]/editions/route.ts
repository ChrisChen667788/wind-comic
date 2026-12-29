import { requireUser } from '@/lib/auth-guard';
import { getCharacter, type CharacterRow } from '@/lib/repos/character-repo';
import { getDbDriver } from '@/lib/db-driver';
import {
  InvalidEditions,
  isPart,
  latestEdition,
  readEditions,
  reviseEdition,
} from '@/lib/character-editions';

type Context = { params: Promise<{ id: string }> };
const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const missing = () => reply({ message: '未找到角色。' }, 404);
function failed(e: unknown) {
  if (e instanceof InvalidEditions) return reply({ message: '修订记录不完整，未覆盖历史。' }, 409);
  throw e;
}
export async function GET(req: Request, ctx: Context) {
  const user = requireUser(req);
  if (!user.ok) return reply({ message: user.message }, user.status);
  const { id } = await ctx.params;
  const row = await getCharacter(id);
  if (!row || row.user_id !== user.userId) return missing();
  try {
    return reply({ editions: readEditions(row.editions, row.appearance) });
  } catch (e) {
    return failed(e);
  }
}
export async function PATCH(req: Request, ctx: Context) {
  const user = requireUser(req);
  if (!user.ok) return reply({ message: user.message }, user.status);
  const { id } = await ctx.params;
  const { part, value, revision } = (await req.json().catch(() => null)) ?? {};
  if (
    !isPart(part) ||
    typeof value !== 'string' ||
    value.length > 4096 ||
    value.includes('\u0000') ||
    !Number.isSafeInteger(revision) ||
    revision <= 0
  )
    return reply({ message: '请选择设定，内容最多 4096 个字符。' }, 400);
  const db = getDbDriver();
  try {
    return await db.transaction(async (tx) => {
      const row = await tx.get<CharacterRow>(
        'SELECT * FROM character_library WHERE id=? AND user_id=?' +
          (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
        [id, user.userId],
      );
      if (!row) return missing();
      const data = readEditions(row.editions, row.appearance);
      if (latestEdition(data, part).revision !== revision)
        return reply({ message: '这项设定已被修改。请复制草稿，再重新读取后比较。' }, 409);
      const next = reviseEdition(data, part, value.trim());
      const visual = part !== 'tone' && next !== data;
      if (next !== data)
        await tx.run(
          'UPDATE character_library SET editions=?,appearance=?,profile=?,updated_at=? WHERE id=? AND user_id=?',
          [
            JSON.stringify(next),
            latestEdition(next, 'appearance').value,
            visual ? null : row.profile,
            new Date().toISOString(),
            id,
            user.userId,
          ],
        );
      return reply({ editions: next, visual });
    });
  } catch (e) {
    return failed(e);
  }
}
