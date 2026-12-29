import { getUserFromRequest } from '@/app/api/auth/lib';
import { listSeriesEpisodes } from '@/lib/repos/series-repo';
import { reviewEdge } from '@/lib/series-cut-review';

const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const busy = new Set<string>();
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req)?.sub;
  if (!user) return reply({ error: '请先登录。' }, 401);
  const { id } = await params;
  const q = new URL(req.url).searchParams;
  const rows = await listSeriesEpisodes(id, user);
  const a = rows.find((e) => e.id === q.get('from')),
    b = rows.find((e) => e.id === q.get('to'));
  if (!a || !b) return reply({ error: '请在本剧季内选择两集。' }, 404);
  if (a.episode_number == null || b.episode_number == null || a.episode_number >= b.episode_number)
    return reply({ error: '请按集号从前到后选择。' }, 400);
  if (busy.has(user) || busy.size >= 3) return reply({ error: '正在读取成片，请稍后再试。' }, 429);
  busy.add(user);
  try {
    const from = await reviewEdge(a.id, a.episode_number, 'last', req.signal);
    const to = await reviewEdge(b.id, b.episode_number, 'first', req.signal);
    return reply({ from, to });
  } finally {
    busy.delete(user);
  }
}
