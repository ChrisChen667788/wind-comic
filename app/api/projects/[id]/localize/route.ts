/**
 * POST generates a translation (may use a paid model). apply:true also writes
 * script_data with a first-use backup. Recompose is a separate operation.
 * GET reads source/target history; PATCH selects a reviewed edition offline.
 */
import { NextResponse } from 'next/server';
import { pickScriptAsset } from '@/lib/script-asset';
import { getUserFromRequest } from '../../../auth/lib';
import { getOwnedProject } from '@/lib/repos/project-repo';
import { listAssetsByType } from '@/lib/repos/asset-repo';
import { getDbDriver } from '@/lib/db-driver';
import { readEditions, saveEdition } from '@/lib/repos/editions';
import { EditionError, snapshot } from '@/lib/language-editions';
import { normalizeLanguage, languageDisplayName, SUPPORTED_LANGUAGES } from '@/lib/language-detect';
import { buildLanguageFixPrompt, needsLanguageFix } from '@/lib/language-guard';
import { robustJsonParse } from '@/lib/polish-json';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const payload = getUserFromRequest(request);
  if (!payload) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const project = await getOwnedProject(id, payload.sub);
  if (!project) return NextResponse.json({ message: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => ({}) as any);
  const lang = normalizeLanguage(String(body?.language || ''), '');
  if (!lang || lang === 'zh')
    return NextResponse.json({ message: '请指定非中文目标语种(ja/ko/ru/en…)' }, { status: 400 });

  // 取数与 pull-sheet 同款:script 资产优先(排除多语版/备份),回退 projects.script_data
  // v12.381:改走唯一入口。原来这里自带一份 `!/^script-/` 过滤 —— 判据方向是对的,
  // 但它连 `script-drafts` 这类将来可能出现的非语种资产也会一起排掉,
  // 而 pull-sheet / recompose 又各有各的写法(其实都没过滤)。三份实现,三种行为。
  const scriptRows = await listAssetsByType(id, 'script');
  const _picked = pickScriptAsset(scriptRows);
  let script: any = (() => {
    try {
      return _picked.row?.data ? JSON.parse(_picked.row.data) : null;
    } catch {
      return null;
    }
  })();
  if (!Array.isArray(script?.shots)) {
    if (_picked.row) return NextResponse.json({ message: '主稿损坏，请先修复剧本。' }, { status: 422 });
    const fallback = await getDbDriver().get<{ script_data: string | null }>(
      'SELECT script_data FROM projects WHERE id=? AND user_id=?',
      [id, payload.sub],
    );
    try {
      script = JSON.parse(fallback?.script_data || '{}');
    } catch {
      script = {};
    }
  }
  if (!Array.isArray(script?.shots) || script.shots.length === 0) {
    return NextResponse.json({ message: '项目还没有剧本' }, { status: 422 });
  }

  try {
    if (!snapshot(script).pairs.length) throw new EditionError('剧本没有可译制的文案。', 422);
    if (
      body?.apply === true &&
      (await readEditions(id, payload.sub)).editions.some((v) => v.lang === lang && v.active)
    )
      throw new EditionError('已有定稿，请先保存新译稿，再在历史中确认替换。');
  } catch (e) {
    return problem(e);
  }
  // 1. LLM 翻译(只翻文案字段,结构 byte-identical)
  const meta = SUPPORTED_LANGUAGES[lang];
  const { callLLMWithFallback } = await import('@/lib/llm-client');
  // 大剧本(10 镜 JSON)单次翻译易被 maxTokens 截断;严格结构校验拒绝后提档重试一次,
  // 且第二次给「输出预算铁律」压缩非文案字段体积。
  const sysPrompt = buildLanguageFixPrompt(meta.enName, meta.nativeName);
  let translated: any = null;
  for (const attempt of [
    { maxTokens: 24576, extra: '' },
    {
      maxTokens: 32768,
      extra:
        '\nIf output budget is tight, you may shorten visualPrompt fields to ≤40 words — but NEVER truncate the JSON structure.',
    },
  ]) {
    const llmRes = await callLLMWithFallback({
      system: sysPrompt + attempt.extra,
      user: JSON.stringify(script),
      jsonMode: true,
      maxTokens: attempt.maxTokens,
      timeoutMs: 240_000,
    });
    if (!llmRes.ok || !llmRes.content) continue;
    const cand = robustJsonParse(llmRes.content);
    if (cand && Array.isArray(cand.shots) && cand.shots.length === script.shots.length) {
      try {
        snapshot(script, cand);
        translated = cand;
        break;
      } catch (e) {
        if (!(e instanceof EditionError)) throw e;
      }
    }
    console.warn(
      `[Localize] 翻译稿结构不齐(${cand?.shots?.length ?? 'null'}/${script.shots.length}),提档重试`,
    );
  }
  if (!translated) {
    return NextResponse.json({ message: '翻译稿结构校验失败(两次尝试),原稿未动' }, { status: 502 });
  }
  if (needsLanguageFix(translated, lang)) {
    return NextResponse.json(
      { message: `翻译稿语种校验未过(${languageDisplayName(lang)}),原稿未动` },
      { status: 502 },
    );
  }

  try {
    const applied = body?.apply === true;
    const result = await saveEdition(id, payload.sub, lang, {
      kind: 'generate',
      original: script,
      translated,
      apply: applied,
    });
    return NextResponse.json({
      ok: true,
      applied,
      language: lang,
      title: translated.title,
      ...result,
      message: result.selected ? `已保存译稿 script-${lang}，尚未重配音。` : '已保存新草稿，定稿仍保留。',
      ...(applied
        ? { next: `POST /api/projects/${id}/recompose {"regenVoiceover":true,"language":"${lang}"}` }
        : {}),
    });
  } catch (e) {
    return problem(e);
  }
}
function problem(e: unknown) {
  if (e instanceof EditionError) return NextResponse.json({ message: e.message }, { status: e.status });
  return NextResponse.json({ message: '暂时无法处理译稿，请刷新后核对。' }, { status: 503 });
}
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  const user = getUserFromRequest(request);
  if (!user) return NextResponse.json({ message: '请先登录。' }, { status: 401 });
  const { id } = await params;
  try {
    return NextResponse.json(await readEditions(id, user.sub), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return problem(e);
  }
}
export async function PATCH(request: Request, { params }: Context) {
  const user = getUserFromRequest(request);
  if (!user) return NextResponse.json({ message: '请先登录。' }, { status: 401 });
  const { id } = await params;
  const b = await request.json().catch(() => null);
  if (
    !b ||
    typeof b.language !== 'string' ||
    !Object.hasOwn(SUPPORTED_LANGUAGES, b.language) ||
    b.language === 'zh' ||
    typeof b.edition !== 'string' ||
    typeof b.revision !== 'string' ||
    (b.action !== 'finalize' && b.action !== 'revise')
  )
    return NextResponse.json({ message: '请选择要处理的语种和版本。' }, { status: 400 });
  try {
    const selected = { revision: b.revision, edition: b.edition };
    const result = await saveEdition(
      id,
      user.sub,
      b.language,
      b.action === 'revise'
        ? { kind: 'revise', ...selected, change: b.change }
        : { kind: 'finalize', ...selected },
    );
    return NextResponse.json({
      ok: true,
      ...result,
      ...(b.action === 'revise' ? { message: '已另存为新译稿。定稿和成片保持原样。' } : {}),
    });
  } catch (e) {
    return problem(e);
  }
}
