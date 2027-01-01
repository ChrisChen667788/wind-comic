import { requireProjectAccess } from '@/lib/auth-guard';
import { createAsset } from '@/lib/repos/asset-repo';
import { decodeMixBytes, stereoWave } from '@/lib/mix-preview';
import { MixError } from '@/lib/repos/project-mix';
import { storePrivateWav } from '@/lib/storage';
import { describeStems } from '@/lib/stem-export';
import { validUse } from '@/lib/asset-rights';
export const runtime = 'nodejs';
const maxBytes = 20 * 1024 * 1024;
const reply = (message: string, status: number) => Response.json({ message }, { status });
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectAccess(request, id, 'handoff');
  if (!access.ok) return reply(access.message, access.status);
  if (Number(request.headers.get('content-length')) > maxBytes + 65536)
    return reply('请选择 20 MB 以内的环境声。', 413);
  const form = await request.formData().catch(() => null);
  const blob = form?.get('file'),
    purpose = form?.get('purpose'),
    raw = form?.get('shot');
  if (
    !validUse(purpose) ||
    !(blob instanceof Blob) ||
    !blob.size ||
    typeof raw !== 'string' ||
    !/^\d+$/.test(raw)
  )
    return reply('请选择镜头和本地音频。', 400);
  if (blob.size > maxBytes) return reply('请选择 20 MB 以内的环境声。', 413);
  try {
    const shot = Number(raw);
    const { offer } = await describeStems(id, purpose, request.signal);
    if (offer.revision !== form?.get('revision') || (shot !== 0 && !offer.shots.includes(shot)))
      return reply('项目已变化，请重新核对。', 409);
    const pcm = await decodeMixBytes(Buffer.from(await blob.arrayBuffer()), 180, request.signal);
    if (!pcm.some((sample) => sample !== 0)) return reply('文件中没有声音。', 422);
    if (!(await requireProjectAccess(request, id, 'handoff')).ok) return reply('项目权限已变化。', 403);
    const current = await describeStems(id, purpose, request.signal);
    if (current.offer.revision !== offer.revision) return reply('项目已变化，请重新核对。', 409);
    const audio = await storePrivateWav(Buffer.from(stereoWave(pcm)));
    await createAsset({
      projectId: id,
      type: 'sfx',
      name: shot ? '环境声 · 镜 ' + shot : '环境声 · 全片',
      shotNumber: shot || null,
      data: { source: 'upload', durationSec: pcm.length / 96000 },
      mediaUrls: [audio.url],
    });
    return reply('已添加环境声，请登记授权。', 201);
  } catch (e) {
    return e instanceof MixError
      ? reply(e.message, e.status)
      : reply('环境声导入失败，请检查项目和本地存储。', 422);
  }
}
