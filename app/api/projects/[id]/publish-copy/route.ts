import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/app/api/auth/lib';
import { getOwnedProject, getProjectLanguage } from '@/lib/repos/project-repo';
import { matchLanguage } from '@/lib/language-detect';
import { parseStoredLanguage } from '@/lib/project-language';
import { pickScriptAsset } from '@/lib/script-asset';
import { listAssetsByType, upsertAsset } from '@/lib/repos/asset-repo';
import { buildPublishCopyPrompt, parsePublishCopy, buildCopyMatrixPrompt, parseCopyMatrix } from '@/lib/publish-copy';
import { callLLMWithFallback } from '@/lib/llm-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * v12.84.0 — 发布文案生成:POST → 从 plan/script 生成 标题×3 + 话题 + 封面题(合规净化),
 * 落 publish_copy 资产(幂等)。LLM 走全链一致的主→MiniMax 兜底。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  if (!(await getOwnedProject(id, payload.sub))) return NextResponse.json({ message: 'Forbidden' }, { status: 403 });

  const parse = (s: string | null): any => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
  const [plans, scripts, projects] = await Promise.all([
    listAssetsByType(id, 'plan'), listAssetsByType(id, 'script'), listAssetsByType(id, 'quality_report'),
  ]);
  void projects;
  const plan = parse(plans[0]?.data);
  // issue #2:取主稿(原来取第一条 script 资产 —— 出过翻译稿的项目,第一条可能是 script-en)
  const script = parse(pickScriptAsset(scripts).row?.data ?? null);
  if (!plan.genre && !script.synopsis) return NextResponse.json({ message: '项目缺 plan/script,无法生成文案' }, { status: 422 });

  // v12.99.0 文案变体矩阵:body.matrix=true → 20 条×3 形态(短8/中8/长4),落 publish_copy_matrix
  const reqBody = await request.clone().json().catch(() => ({} as any));
  const wantMatrix = reqBody?.matrix === true;
  // issue #2:标题、话题、封面字是发到平台给观众看的,跟项目的剧本语言走;请求里显式给了认得的语言就用它
  const language = matchLanguage(reqBody?.language) ?? parseStoredLanguage(await getProjectLanguage(id));
  if (wantMatrix) {
    const mp = buildCopyMatrixPrompt({ idea: script.title || plan.title, genre: plan.genre, synopsis: script.synopsis, language });
    const mr = await callLLMWithFallback({ system: mp.system, user: mp.user, useCreative: false, jsonMode: true, maxTokens: 2200, timeoutMs: 120_000 });
    if (!mr.ok || !mr.content) return NextResponse.json({ message: `LLM 失败: ${(mr.error || '').slice(0, 120)}` }, { status: 502 });
    const matrix = parseCopyMatrix(mr.content, language);
    if (!matrix) return NextResponse.json({ message: 'LLM 输出无法解析为文案矩阵' }, { status: 502 });
    await upsertAsset({ projectId: id, type: 'publish_copy_matrix', name: '文案变体矩阵', data: matrix });
    return NextResponse.json({ ok: true, matrix, counts: { short: matrix.short.length, medium: matrix.medium.length, long: matrix.long.length }, model: mr.model });
  }

  const { system, user } = buildPublishCopyPrompt({
    idea: script.title || plan.title,
    genre: plan.genre,
    synopsis: script.synopsis,
    dialogues: (script.shots || []).map((s: any) => s.dialogue).filter(Boolean),
    language,
  });
  const r = await callLLMWithFallback({ system, user, useCreative: false, jsonMode: true, maxTokens: 600, timeoutMs: 60_000 });
  if (!r.ok || !r.content) return NextResponse.json({ message: `LLM 失败: ${(r.error || '').slice(0, 120)}` }, { status: 502 });

  const copy = parsePublishCopy(r.content, language);
  if (!copy) return NextResponse.json({ message: 'LLM 输出无法解析为发布文案' }, { status: 502 });

  await upsertAsset({ projectId: id, type: 'publish_copy', name: '发布文案', data: copy });
  return NextResponse.json({ ok: true, copy, model: r.model });
}
