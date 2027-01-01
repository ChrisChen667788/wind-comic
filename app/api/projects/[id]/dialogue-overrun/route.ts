import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { allowsProjectAction } from '@/lib/project-permissions';
import { RecordingError } from '@/lib/dialogue-recording';
import { monoWav } from '@/lib/dialogue-timing';
import { overrunReview, extendPreview, saveOverrun } from '@/lib/overrun-preview';
import { listAssetsByType } from '@/lib/repos/asset-repo';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (body: object, status = 200) => Response.json(body, { status, headers });
const failure = (e: unknown) =>
  e instanceof RecordingError
    ? reply({ message: e.message }, e.status)
    : reply({ message: '本机预览未完成，请核对素材和 FFmpeg。原声没有改动。' }, 503);
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return reply({ message: access.message }, access.status);
  try {
    const shot = Number(new URL(req.url).searchParams.get('shot'));
    const [{ report }, seat, history] = await Promise.all([
      overrunReview(id, shot, req.signal),
      projectSeat(id, access.userId),
      listAssetsByType(id, 'dialogue-cut-note'),
    ]);
    if (!seat) return reply({ message: '项目权限已变更。' }, 403);
    const decisions = history
      .filter((row) => row.shot_number === shot)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 6)
      .flatMap((row) => {
        try {
          const data = JSON.parse(row.data);
          if (!['keep', 'extend', 'rewrite'].includes(data.choice)) return [];
          return [
            {
              id: row.id,
              choice: data.choice,
              stale: report.revision !== data.revision,
              draft: typeof data.draft === 'string' ? data.draft : '',
            },
          ];
        } catch {
          return [];
        }
      });
    return reply({
      report,
      decisions,
      edit: allowsProjectAction(seat, 'edit'),
      download: allowsProjectAction(seat, 'export'),
    });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const media = body?.preview === 'video' || body?.preview === 'audio';
  const access = await requireProjectAccess(req, id, media ? 'export' : 'edit');
  if (!access.ok) return reply({ message: access.message }, access.status);
  if (typeof body?.revision !== 'string' || !Number.isSafeInteger(body.shot))
    return reply({ message: '请重新读取本镜。' }, 400);
  try {
    const source = await overrunReview(id, body.shot, req.signal);
    if (source.report.revision !== body.revision)
      throw new RecordingError('录音或画面已变化，请重新核对。', 409);
    if (media) {
      const film = body.preview === 'video';
      const data = film ? new Uint8Array(await extendPreview(source, req.signal)) : monoWav(source.pcm);
      return new Response(data, {
        headers: { ...headers, 'Content-Type': film ? 'video/mp4' : 'audio/wav' },
      });
    }
    return reply(await saveOverrun(id, source.report, body.choice, body.copy), 201);
  } catch (e) {
    return failure(e);
  }
}
