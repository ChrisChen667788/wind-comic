import { joinShots } from '@/lib/transition-join';
import { speedSnapshot, storeSpeed } from '@/lib/repos/clip-speed';
import { renderSpeed } from '@/lib/clip-speed-media';
import { makeLocalProxy } from '@/lib/clip-proxy';
import { requireProjectAccess } from '@/lib/auth-guard';
import { validUse } from '@/lib/asset-rights';
import { trimSources } from '@/lib/repos/clip-trim';
import { readLocalMedia } from '@/lib/handoff-media';
import { trimLocal, contentStamp, TrimFailure } from '@/lib/clip-trim-media';
export const runtime = 'nodejs';
export const maxDuration = 180;
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (v: object, status = 200) => Response.json(v, { status, headers });
type Ctx = { params: Promise<{ id: string }> };
const active = new Set<string>();
function fail(e: unknown) {
  if (e instanceof TrimFailure) return reply({ message: e.message }, e.status);
  return reply({ message: '无法处理该片段，请检查本机文件和 FFmpeg 后重试。' }, 503);
}
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'export');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const purpose = new URL(req.url).searchParams.get('purpose') ?? 'internal';
  if (!validUse(purpose)) return reply({ message: '请选择素材用途。' }, 400);
  try {
    const { items } = await trimSources(id, purpose);
    return reply({ items });
  } catch (e) {
    return fail(e);
  }
}
export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'export');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const body = await req.json().catch(() => null);
  if (
    !validUse(body?.purpose) ||
    typeof body.ref !== 'string' ||
    typeof body.revision !== 'string' ||
    !['preview', 'export', 'proxy', 'speed-save', 'speed-export', 'join'].includes(body.action) ||
    (['speed-save', 'speed-export'].includes(body.action) &&
      (typeof body.stamp !== 'string' ||
        typeof body.speedRevision !== 'string' ||
        body.range !== undefined)) ||
    (body.action === 'join' &&
      (!body.join ||
        typeof body.stamp !== 'string' ||
        typeof body.right?.stamp !== 'string' ||
        typeof body.right?.revision !== 'string' ||
        typeof body.right?.ref !== 'string' ||
        body.ref === body.right.ref ||
        body.range !== undefined)) ||
    (body.action === 'proxy' && (typeof body.stamp !== 'string' || body.range !== undefined)) ||
    (body.range !== undefined && typeof body.stamp !== 'string')
  )
    return reply({ message: '请选择片段并核对用途与帧号。' }, 400);
  if (active.has(access.userId) || active.size >= 2)
    return reply({ message: '有片段正在处理，请稍后再试。' }, 429);
  active.add(access.userId);
  const current = async (target: { ref: string; revision: string } = body) => {
    const { items, local } = await trimSources(id, body.purpose);
    const row = items.find((r) => r.ref === target.ref);
    if (!row || row.revision !== target.revision) throw new TrimFailure('片段或授权已变，请刷新。', 409);
    const url = local.get(row.ref);
    if (!url) throw new TrimFailure(row.issue || '本机素材不可用。');
    const source = await readLocalMedia(url, req.signal);
    if (source.state !== 'ready')
      throw new TrimFailure(
        source.state === 'too-large' ? '单条原片上限为 48 MiB。' : '片段无法读取，请核对本机原片。',
      );
    return { bytes: source.bytes, shot: row.shot };
  };
  try {
    const { bytes, shot } = await current();
    const joining = body.action === 'join';
    const saving = body.action === 'speed-save';
    const exporting = body.action === 'speed-export';
    const stamp = contentStamp(bytes);
    if ((saving || exporting) && stamp !== body.stamp)
      throw new TrimFailure('视频内容已变，请重新读取。', 409);
    const readPlan = () => speedSnapshot(id, body.ref, stamp);
    const proxy = body.action === 'proxy' ? await makeLocalProxy(id, bytes, body.stamp, req.signal) : null;
    async function speedOutput() {
      const stored = await readPlan();
      if (!stored.plan || stored.revision !== body.speedRevision)
        throw new TrimFailure('原片或速度设置已变，请重新读取。', 409);
      return renderSpeed(bytes, stamp, stored.plan, req.signal);
    }
    async function pairOutput() {
      const right = await current(body.right);
      if (shot === right.shot) throw new TrimFailure('请选择另一镜头。', 400);
      return joinShots(
        { bytes, stamp: body.stamp },
        { bytes: right.bytes, stamp: body.right.stamp },
        body.join,
        req.signal,
      );
    }
    const result = joining
      ? await pairOutput()
      : exporting
        ? await speedOutput()
        : proxy
          ? proxy.data
          : await trimLocal(bytes, saving ? { action: 'preview', stamp } : body, req.signal);
    if (joining && contentStamp((await current(body.right)).bytes) !== body.right.stamp)
      throw new TrimFailure('后一镜已变，请重新核对。', 409);
    const latest = await current();
    if (contentStamp(latest.bytes) !== contentStamp(bytes))
      throw new TrimFailure('视频内容已变，请重新读取。', 409);
    if (!(await requireProjectAccess(req, id, 'export')).ok) throw new TrimFailure('导出权限已变化。', 403);
    if (!Buffer.isBuffer(result)) {
      if (saving) {
        const editor = await requireProjectAccess(req, id, 'edit');
        if (!editor.ok) throw new TrimFailure('编辑权限已变化。', 403);
        req.signal.throwIfAborted();
        return reply(await storeSpeed(id, editor.userId, body.ref, result, body.speedRevision, body.plan));
      }
      return reply({ ...result, speed: await readPlan() });
    }
    if (exporting && (await readPlan()).revision !== body.speedRevision)
      throw new TrimFailure('变速设置已更新，请重新读取。', 409);
    return new Response(new Uint8Array(result), {
      headers: {
        ...headers,
        'Content-Type': 'video/mp4',
        ...(proxy
          ? { 'Content-Disposition': 'inline', 'X-Proxy-Cache': proxy.cached ? 'hit' : 'miss' }
          : {
              'Content-Disposition':
                'attachment; filename="shot-' +
                shot +
                (joining ? '-transition.mp4"' : exporting ? '-speed.mp4"' : '-trim.mp4"'),
            }),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e) {
    return fail(e);
  } finally {
    active.delete(access.userId);
  }
}
