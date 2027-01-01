import { createHash } from 'node:crypto';
import { requireProjectAccess } from '@/lib/auth-guard';
import { finalAsset, finalSource } from '@/lib/series-cut-review';
import { projectRights } from '@/lib/repos/asset-rights';
import { brandEndCard } from '@/lib/repos/brand-kits';
import { isPlaceholderAsset } from '@/lib/placeholder-provenance';
import { listAssetsByType } from '@/lib/repos/asset-repo';
import { projectTextFilter } from '@/lib/project-handoff';
import { readLocalMedia } from '@/lib/handoff-media';
import { readHandoffBody } from '@/lib/handoff-request';
import { sanitizeAdCopy } from '@/lib/ad-compliance';
import { motions, type Intro } from '@/lib/intro-experiment';
import { maxSource, renderExperiment, UnsupportedBase } from '@/lib/render-experiment';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (message: string, status: number) => Response.json({ message }, { status, headers });
const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
async function getBase(id: string, signal: AbortSignal) {
  const files = await listAssetsByType(id, 'final_video');
  const file = finalAsset(files);
  if (!file || isPlaceholderAsset(file)) return null;
  const info = JSON.parse(file.data || '{}');
  if (info.hookCard || info.hookTitle || info.chosenVariant) return null;
  if (info.brandRun && !(await brandEndCard(id, info.brandRun))) return null;
  const media = await readLocalMedia(finalSource(files), signal);
  if (
    media.state !== 'ready' ||
    media.bytes.length > maxSource ||
    media.bytes.subarray(4, 8).toString() !== 'ftyp'
  )
    return null;
  const digest = hash(media.bytes);
  const rights = await projectRights(id, 'internal', false);
  const grants = rights.rows
    .map((r) => [r.ref, r.revision, r.fingerprint, r.state])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return {
    bytes: media.bytes,
    proof: {
      stamp: hash(JSON.stringify([id, file.id, file.version, file.data, digest, grants])),
      digest,
      pending: rights.pending,
      tail: info.endCard === true,
    },
  };
}
const busy = new Set<string>();
function validate(list: unknown) {
  if (!Array.isArray(list) || list.length !== 3) return null;
  const clean = projectTextFilter(() => {});
  const out: Intro[] = [];
  for (const item of list) {
    const text = clean(item?.title, 80);
    if (!text || /[\p{Cc}\p{Cf}{}\\]/u.test(text)) return null;
    const title = text.trim().replace(/\s+/g, ' ');
    if (
      !title ||
      Array.from(title).length > 28 ||
      sanitizeAdCopy(title).hits.length ||
      typeof item.motion !== 'string' ||
      !Object.hasOwn(motions, item.motion)
    )
      return null;
    out.push({ title, motion: item.motion });
  }
  return new Set(out.map((i) => JSON.stringify(i))).size === 3 ? out : null;
}
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const a = await requireProjectAccess(req, id, 'export');
  if (!a.ok) return json(a.message, a.status);
  try {
    const source = await getBase(id, req.signal);
    if (!source) return json('请先准备未叠加开头的本地成片，检查品牌授权及文件大小。', 409);
    return Response.json(source.proof, { headers });
  } catch {
    return json('无法核对成片。', 503);
  }
}
export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  const a = await requireProjectAccess(req, id, 'export');
  if (!a.ok) return json(a.message, a.status);
  let body;
  try {
    body = JSON.parse((await readHandoffBody(req, 4096)).toString('utf8'));
  } catch {
    return json('请检查开头格式。', 400);
  }
  const intros = validate(body?.variants);
  if (!intros) return json('请填写三组不同的开头，每条最多 28 个字。请核对广告用语和隐私内容。', 400);
  if (busy.has(id) || busy.size >= 2) return json('正在合成其他对照，请稍后重试。', 429);
  busy.add(id);
  try {
    const base = await getBase(id, req.signal);
    if (!base || body.stamp !== base.proof.stamp) return json('成片或品牌授权有变，请重新核对。', 409);
    const { bytes, manifest } = await renderExperiment(base.bytes, intros, req.signal);
    const live = await getBase(id, req.signal);
    const again = await requireProjectAccess(req, id, 'export');
    if (!again.ok) return json(again.message, again.status);
    if (!live || live.proof.stamp !== body.stamp) return json('对照期间成片或授权有变，已停止下载。', 409);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="openings.zip"',
        'X-Shared-Frames': String(manifest.frames),
        'X-Wind-Export-Purpose': 'internal',
        'X-Wind-Rights-Pending': String(live.proof.pending),
      },
    });
  } catch (e) {
    if (e instanceof UnsupportedBase)
      return json('仅支持 60 秒内、最高 1080p、24/25/30 恒定帧率、H.264 8 位和可选单条 AAC 的 MP4。', 422);
    return json('未通过合成或逐帧复核。请检查原片、字体和 FFmpeg 环境。', 422);
  } finally {
    busy.delete(id);
  }
}
