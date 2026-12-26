/**
 * /api/stage-models/generate · v13.36 — 用 Tripo 生成一件模型。
 *
 * GET   能不能用、一积分多少钱、我还没了结的任务(页面重开时接着等,或下载没入成库的原文件)
 * POST  multipart: prompt + category + grade + image? + confirmed?
 *       **先查库**:没带 confirmed=1 且库里有合适的 → 200 { matches },不提交、不花钱;
 *       否则提交 → 202 { job }。进度问 /api/stage-models/generate/[id]。
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-guard';
import { readBodyCapped } from '@/lib/asset-storage';
import { checkModelFields } from '@/lib/stage-model-input';
import { generationCredits, isDesktopMode, studioEstimate, GENERATE_IMAGE_MAX_MB, GENERATE_PROMPT_MAX, type GeneratorInfo } from '@/lib/stage-model-generate';
import { desktopInfo, desktopOwner } from '@/services/tripo-desktop.service';
import { startGeneration } from '@/lib/stage-model-jobs';
import { openJobs, toJob } from '@/lib/repos/stage-model-job-repo';
import { mockEnginesEnabled } from '@/lib/mock-providers';
import { cnyPerCredit, hasTripo, type TripoImage } from '@/services/tripo.service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(request: NextRequest) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  const mock = mockEnginesEnabled();
  const desktop = await desktopInfo(g.userId);
  const info: GeneratorInfo = {
    available: mock || hasTripo() || !!desktop?.studio || !!desktop?.api, mock, cnyPerCredit: cnyPerCredit(),
    jobs: await Promise.all((await openJobs(g.userId)).map(toJob)),
    ...(desktop ? { desktop, nativeApi: hasTripo() } : {}),
  };
  return NextResponse.json(info);
}

/** 按文件头认图片,不信文件名和声明的类型 */
function sniffImage(b: Buffer): TripoImage['contentType'] | null {
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function POST(request: NextRequest) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  if (!mockEnginesEnabled() && !hasTripo() && !await desktopOwner(g.userId)) return bad('没有配置 TRIPO_API_KEY,不能生成 —— 可以上传 GLB,或用自带的白模', 422);

  const body = await readBodyCapped(new Response(request.body, { headers: request.headers }), (GENERATE_IMAGE_MAX_MB * 1024 + 64) * 1024);
  if (!body) return bad(`图片超过 ${GENERATE_IMAGE_MAX_MB}MB`, 413);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData();
  } catch { return bad('请用表单提交(multipart/form-data)'); }

  const prompt = String(form.get('prompt') ?? '').replace(/\s+/g, ' ').trim();
  if (prompt.length < 2) return bad('写一句要什么,例如「复古红丝绒沙发」');
  if (prompt.length > GENERATE_PROMPT_MAX) return bad(`描述不能超过 ${GENERATE_PROMPT_MAX} 个字`);
  const fields = checkModelFields({ category: form.get('category') ?? 'prop', grade: form.get('grade') ?? 'white' });
  if (!fields.ok) return bad(fields.error);

  let image: TripoImage | undefined;
  const file = form.get('image');
  if (file instanceof Blob && file.size) {
    const data = Buffer.from(await file.arrayBuffer());
    const contentType = sniffImage(data);
    if (!contentType) return bad('参考图只收 PNG / JPG / WebP');
    image = { data, contentType };
  }

  const desktop = form.get('desktop') ?? undefined;
  const grade = fields.value.grade!;
  if (desktop !== undefined) {
    if (!isDesktopMode(desktop)) return bad('建模渠道无效');
    if (!await desktopOwner(g.userId)) return bad('本机路由未绑定', 403);
    if ((desktop !== 'api' && form.get('studioCap') !== String(studioEstimate(grade, !!image))) ||
      (desktop !== 'studio' && form.get('apiCap') !== String(generationCredits(grade, !!image)))) {
      return bad('积分报价已变，请刷新页面核对后再提交', 409);
    }
  }
  if ((!desktop || desktop === 'fallback') && !mockEnginesEnabled() && !hasTripo()) return bad('未配置服务端 API，请选择可用的本机渠道', 422);
  const r = await startGeneration(g.userId, { prompt, category: fields.value.category!, grade, image, desktop, confirmed: form.get('confirmed') === '1' });
  if (r.kind === 'matches') return NextResponse.json({ matches: r.matches, credits: r.credits });
  if (r.kind === 'budget') return NextResponse.json({ error: r.message, code: 'budget_exceeded', guard: r.guard }, { status: 402 });
  return NextResponse.json({ job: r.job }, { status: 202 });
}
