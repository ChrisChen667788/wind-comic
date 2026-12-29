import { requireUser } from '@/lib/auth-guard';
import { aliasesOf, findCharacterMatches } from '@/lib/character-matches';
const response = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function POST(req: Request) {
  const auth = requireUser(req);
  if (!auth.ok) return response({ message: auth.message }, auth.status);
  const body = await req.json().catch(() => null);
  if (
    !body ||
    typeof body.name !== 'string' ||
    body.name.length > 160 ||
    !Array.isArray(body.images) ||
    body.images.length > 32 ||
    body.images.some((image: unknown) => typeof image !== 'string' || image.length > 4096) ||
    !Array.isArray(body.aliases) ||
    body.aliases.length > 12 ||
    body.aliases.some((x: unknown) => typeof x !== 'string' || x.length > 80)
  )
    return response({ message: '请检查角色名、别名和参考图。' }, 400);
  const matches = await findCharacterMatches(auth.userId, body.name, aliasesOf(body.aliases), body.images);
  return response({ matches });
}
