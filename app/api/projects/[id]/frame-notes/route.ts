import { randomUUID } from 'node:crypto';
import { requireProjectAccess } from '@/lib/auth-guard';
import { getDbDriver } from '@/lib/db-driver';
import { validFrameRegion, type FrameNote } from '@/lib/frame-note';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (message: string, status = 400) => reply({ message }, status);
const validShot = (n: number) => Number.isSafeInteger(n) && n > 0;
const lost = () => fail('视频版本已更换。请核对新画面再保存，原批注没有改动。', 409);
import {inspect,videos} from '@/lib/note-frame-reader';
export async function GET(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(req, id, 'comment');
  if (!g.ok) return fail(g.message, g.status);
  const q = new URL(req.url).searchParams,
    shot = Number(q.get('shot'));
  if (!validShot(shot)) return fail('请选择镜头。');
  const ref = q.get('ref');
  if (ref) {
    const ordinal = Number(q.get('frame')),
      atSec = Number(q.get('at'));
    if (
      q.has('frame')
        ? !Number.isSafeInteger(ordinal) || ordinal < 0
        : !q.has('at') || !Number.isFinite(atSec) || atSec < 0
    )
      return fail('帧号或时间无效。');
    const frame = await inspect(id, shot, ref, q.has('frame') ? ordinal : { atSec }, req.signal);
    return frame ? reply(frame) : fail('此帧不可用。请检查源文件、版本与帧号。', 409);
  }
  const choices = (await videos(id, shot))
    .filter((v) => v.url?.startsWith('/api/serve-file?'))
    .map(({ ref, version }) => ({ ref, version }));
  const rows = await getDbDriver().query<{ snapshot: string }>(
    "SELECT snapshot FROM project_frame_notes WHERE project_id=? AND shot_number=? ORDER BY CASE WHEN review_state IN ('returned','submitted') THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 40",
    [id, shot],
  );
  return reply({ choices, notes: rows.map((row) => JSON.parse(row.snapshot)) });
}
export async function POST(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(req, id, 'comment');
  if (!g.ok) return fail(g.message, g.status);
  const b = await req.json().catch(() => null);
  if (
    !validShot(b?.shot) ||
    typeof b.ref !== 'string' ||
    !Number.isSafeInteger(b.ordinal) ||
    b.ordinal < 0 ||
    typeof b.revision !== 'string' ||
    !validFrameRegion(b.area) ||
    typeof b.request !== 'string' ||
    !b.request.trim() ||
    b.request.length > 500
  )
    return fail('请填写修改要求并选择画面内的有效区域。');
  const frame = await inspect(id, b.shot, b.ref, b.ordinal, req.signal);
  if (!frame || frame.revision !== b.revision) return lost();
  const { x, y, w, h } = b.area;
  const note: FrameNote = {
    id: randomUUID(),
    created: new Date().toISOString(),
    request: b.request.trim(),
    area: { x, y, w, h },
    frame,
  };
  // Derive the image, media identity and presentation timestamp from the same bytes on the server.
  const fresh = await requireProjectAccess(req, id, 'comment');
  if (!fresh.ok) return fail(fresh.message, fresh.status);
  if (!(await videos(id, b.shot)).some((v) => v.ref === b.ref)) return lost();
  await getDbDriver().run(
    'INSERT INTO project_frame_notes(id,project_id,shot_number,author_user_id,revision,snapshot,created_at) VALUES(?,?,?,?,?,?,?)',
    [note.id, id, b.shot, g.userId, frame.revision, JSON.stringify(note), note.created],
  );
  return reply(note, 201);
}
