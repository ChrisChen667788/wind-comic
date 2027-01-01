import { requireProjectAccess } from '@/lib/auth-guard';
import { listProjectAssets } from '@/lib/repos/asset-repo';
import { buildHandoff, InvalidCaptionEdit, InvalidShotList, PackageLimit } from '@/lib/project-handoff';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

// Limit peak decoder and archive memory on a self-hosted worker.
let packing = false;
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireProjectAccess(request, id, 'handoff');
  if (!guard.ok) return Response.json({ message: guard.message }, { status: guard.status });
  if (packing) return Response.json({ message: '有交接包正在生成，请稍后再试。' }, { status: 429 });
  packing = true;
  try {
    const options = new URL(request.url).searchParams;
    const media = options.get('media') === '1';
    const subtitles = options.get('subtitles') === '1';
    const { zip, index } = await buildHandoff(
      id,
      await listProjectAssets(id),
      media,
      request.signal,
      subtitles,
    );
    const ready = index.media.filter((f) => f.state === 'ready').length;
    return new Response(zip as Uint8Array<ArrayBuffer>, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="wind-comic-handoff.zip"',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Handoff-Withheld': String(index.withheld),
        'X-Handoff-Included': String(ready),
        'X-Handoff-Omitted': String(index.media.length - ready),
        'X-Handoff-Version': String(index.version),
        'X-Handoff-Subtitle-Edits': String(index.version === 2 ? index.subtitleEdits.length : 0),
        'X-Handoff-Shots': String(index.shots.length),
      },
    });
  } catch (e) {
    if (e instanceof PackageLimit) return Response.json({ message: '项目超出交接包上限。' }, { status: 413 });
    if (e instanceof InvalidCaptionEdit)
      return Response.json({ message: '请先检查字幕时间和时长。' }, { status: 422 });
    if (e instanceof InvalidShotList)
      return Response.json({ message: '请先检查主稿镜号。' }, { status: 409 });
    return Response.json({ message: '未生成交接包，请检查项目素材。' }, { status: 503 });
  } finally {
    packing = false;
  }
}
