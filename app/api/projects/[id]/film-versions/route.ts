import { NextResponse } from 'next/server';
import { pickScriptAsset } from '@/lib/script-asset';
import { getUserFromRequest } from '../../../auth/lib';
import { getOwnedProject } from '@/lib/repos/project-repo';
import { listAssetsByType } from '@/lib/repos/asset-repo';
import { matchLanguage, SUPPORTED_LANGUAGES } from '@/lib/language-detect';
import { buildLanguageFixPrompt, needsLanguageFix } from '@/lib/language-guard';
import { robustJsonParse } from '@/lib/polish-json';
import {
  filmError,
  listFilmVersions,
  loadFilmSource,
  mergeTranslation,
  revisionOf,
  saveFilmDraft,
  spokenLine,
  translationInput,
  type Screenplay,
} from '@/lib/repos/film-version-repo';
import { POST as recompose } from '../recompose/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

async function mainScript(id: string) {
  const scriptRows = await listAssetsByType(id, 'script');
  return loadFilmSource(id, pickScriptAsset(scriptRows).row?.data);
}

export async function GET(request: Request, { params }: Context) {
  const payload = getUserFromRequest(request);
  if (!payload) return filmError('FORBIDDEN', 401);
  const { id } = await params;
  if (!(await getOwnedProject(id, payload.sub))) return filmError('FORBIDDEN', 403);
  return NextResponse.json(
    { versions: await listFilmVersions(id, await mainScript(id)) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function POST(request: Request, { params }: Context) {
  const payload = getUserFromRequest(request);
  if (!payload) return filmError('FORBIDDEN', 401);
  const { id } = await params;
  if (!(await getOwnedProject(id, payload.sub))) return filmError('FORBIDDEN', 403);
  const body = await request.json().catch(() => null);
  const lang = typeof body?.language === 'string' ? matchLanguage(body.language) : null;
  if (!lang || lang === 'zh' || !Object.hasOwn(SUPPORTED_LANGUAGES, lang))
    return filmError('INVALID_LANGUAGE', 400);
  if (body.apply === true) {
    if (typeof body.versionId !== 'string' || !body.versionId) return filmError('VERSION_REQUIRED', 400);
    // Invoke the existing server handler in-process. No client-controlled URL, editing
    // options or new translation request. Only the reviewed version can supply the lines.
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    return recompose(
      new Request(request.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          language: lang,
          versionId: body.versionId,
          regenVoiceover: true,
        }),
      }),
      { params },
    );
  }
  if ((body.apply !== undefined && body.apply !== false) || body.versionId !== undefined)
    return filmError('VERSION_REQUIRED', 400);
  const script = await mainScript(id);
  if (!script) return filmError('NO_SCRIPT', 422);
  if (!script.shots.some(spokenLine)) return filmError('NO_DIALOGUE', 422);
  const meta = SUPPORTED_LANGUAGES[lang];
  const { callLLMWithFallback } = await import('@/lib/llm-client');
  let translated: Screenplay | null = null;
  let received = false;
  try {
    for (const maxTokens of [24576, 32768]) {
      const reply = await callLLMWithFallback({
        system: buildLanguageFixPrompt(meta.enName, meta.nativeName),
        user: JSON.stringify(translationInput(script)),
        jsonMode: true,
        maxTokens,
        timeoutMs: 120_000,
      });
      if (!reply.ok || !reply.content) continue;
      received = true;
      const cand = robustJsonParse(reply.content);
      if (Array.isArray(cand?.shots) && cand.shots.length === script.shots.length) {
        translated = mergeTranslation(script, cand, lang);
        if (translated && !needsLanguageFix(translated, lang)) break;
        translated = null;
      }
    }
  } catch {
    return filmError('TRANSLATION_FAILED', 502);
  }
  if (!translated) return filmError(received ? 'INVALID_TRANSLATION' : 'TRANSLATION_FAILED', 502);
  if (revisionOf(await mainScript(id)) !== revisionOf(script)) return filmError('STALE_SOURCE', 409);
  const version = await saveFilmDraft(id, lang, script, translated);
  return NextResponse.json({ ok: true, applied: false, language: lang, title: translated.title, version });
}
