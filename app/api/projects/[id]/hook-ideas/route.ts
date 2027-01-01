import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/app/api/auth/lib';
import { getOwnedProject, getProjectLanguage } from '@/lib/repos/project-repo';
import { matchLanguage } from '@/lib/language-detect';
import { parseStoredLanguage } from '@/lib/project-language';
import { pickScriptAsset } from '@/lib/script-asset';
import { listAssetsByType } from '@/lib/repos/asset-repo';
import { buildHookIdeasPrompt, parseHookIdeas } from '@/lib/publish-copy';
import { callLLMWithFallback } from '@/lib/llm-client';

import { brandEndCard } from '@/lib/repos/brand-kits';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * v12.86.0 — Hook 创意生成:POST → 5 条开场 Hook 文案(公式约束 + 合规净化 + 长度校验),
 * 输出可直接投 recompose 的 hookVariants 做 A/B。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  if (!(await getOwnedProject(id, payload.sub))) return NextResponse.json({ message: 'Forbidden' }, { status: 403 });

  const parse = (s: string | null): any => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
  const [plans, scripts] = await Promise.all([listAssetsByType(id, 'plan'), listAssetsByType(id, 'script')]);
  const plan = parse(plans[0]?.data);
  // issue #2:取主稿(原来取第一条 script 资产 —— 出过翻译稿的项目,第一条可能是 script-en)
  const script = parse(pickScriptAsset(scripts).row?.data ?? null);
  // issue #2:Hook 烧进片头卡给观众看,跟项目的剧本语言走;请求里显式给了认得的语言就用它
  const body = await request.json().catch(() => ({} as any));
  const language = matchLanguage(body?.language) ?? parseStoredLanguage(await getProjectLanguage(id));
  const card = body?.brandKit === undefined ? null : await brandEndCard(id, body.brandKit);
  if (body?.brandKit !== undefined && !card) return NextResponse.json({message:'品牌资料已变动。'}, {status:409});
  if (!card && !plan.genre && !script.synopsis) return NextResponse.json({ message: '项目缺 plan/script' }, { status: 422 });

  const { system, user } = buildHookIdeasPrompt(card
    ? { idea:card.title, synopsis:card.slogan, language }
    : { idea: script.title || plan.title, genre: plan.genre, synopsis: script.synopsis, language });
  const r = await callLLMWithFallback({ system, user, useCreative: false, jsonMode: true, maxTokens: 300, timeoutMs: 60_000 });
  if (!r.ok || !r.content) return NextResponse.json({ message: `LLM 失败: ${(r.error || '').slice(0, 120)}` }, { status: 502 });

  const hooks = parseHookIdeas(r.content, language);
  if (!hooks) return NextResponse.json({ message: 'LLM 输出无合规 hook' }, { status: 502 });
  return NextResponse.json({ ok: true, hooks, language: language ?? null, model: r.model, hint: '可直接作 recompose 的 hookVariants:[{title}] 投 A/B' });
}
