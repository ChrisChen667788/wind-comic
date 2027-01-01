import { createHash, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { createAsset, listAssetsByType, updateAssetBySelector, type AssetRow } from './asset-repo';
import type { FilmVersion } from '@/lib/film-version';
import { SUPPORTED_LANGUAGES, type TargetLanguage } from '@/lib/language-detect';
import { isMediaReachable } from '@/lib/media-reachable';
import { textMatchesLanguage } from '@/lib/language-guard';
import { LANGUAGE_EDITIONS_TYPE, LOCALIZED_FILM_TYPE as TYPE } from '@/lib/asset-visibility';
import { pickScriptAsset } from '@/lib/script-asset';

// Longer than the route execution limit. A crashed worker cannot hold a version forever.
const LEASE_MS = 15 * 60_000;
type Shot = { shotNumber: number; dialogue?: string; narration?: string; subtext?: string };
export type Screenplay = { title?: string; logline?: string; shots: Shot[] };
type RecordData = {
  language: TargetLanguage;
  sourceRevision: string;
  script: Screenplay;
  lines: FilmVersion['lines'];
  status: FilmVersion['status'];
  attempt?: string;
  error?: string;
  failedShots?: number[];
  duration?: number;
  voiceover?: number;
  musicDropped?: boolean;
  renderedDurations?: unknown[];
  renderedTransitions?: unknown[];
};
export function filmError(code: string, status: number, version?: FilmVersion) {
  return NextResponse.json({ ok: false, applied: false, code, message: code, version }, { status });
}

export const revisionOf = (source: Screenplay | null) =>
  createHash('sha256').update(JSON.stringify(source)).digest('hex');

function parseScript(data: string | null | undefined): Screenplay | null {
  try {
    const value = JSON.parse(data || 'null');
    if (!Array.isArray(value?.shots) || value.shots.length === 0) return null;
    const ids = new Set<number>();
    for (const shot of value.shots) {
      if (!Number.isInteger(shot?.shotNumber) || ids.has(shot.shotNumber)) return null;
      ids.add(shot.shotNumber);
    }
    return value;
  } catch {
    return null;
  }
}

// getOwnedProject does not select script_data. Some imported projects only have that column.
export async function loadFilmSource(projectId: string, primary?: string | null) {
  if (primary) return parseScript(primary);
  const fallback = await getDbDriver().get<{ script_data: string | null }>(
    'SELECT script_data FROM projects WHERE id = ?',
    [projectId],
  );
  return parseScript(fallback?.script_data);
}

export function spokenLine(s: Shot) {
  return [s.dialogue, s.narration]
    .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    .map((v) => v.trim())
    .join(' ');
}

// Never let the translator regenerate shot IDs, speakers, camera instructions or timing.
export function translationInput(source: Screenplay) {
  return {
    title: source.title,
    logline: source.logline,
    shots: source.shots.map(({ shotNumber, dialogue, narration, subtext }) => ({
      shotNumber,
      dialogue,
      narration,
      subtext,
    })),
  };
}

export function mergeTranslation(
  source: Screenplay,
  cand: Screenplay,
  language: TargetLanguage,
): Screenplay | null {
  if (cand?.shots?.length !== source.shots.length) return null;
  const script = { ...source, shots: source.shots.map((s) => ({ ...s })) };
  for (const k of ['title', 'logline'] as const) {
    if (typeof cand[k] === 'string' && cand[k].trim()) script[k] = cand[k];
  }
  for (const [i, shot] of script.shots.entries()) {
    const other = cand.shots[i];
    if (other?.shotNumber !== shot.shotNumber) return null;
    for (const k of ['dialogue', 'narration', 'subtext'] as const) {
      const v = other[k];
      if (typeof shot[k] !== 'string' || !shot[k]?.trim()) continue;
      if (typeof v !== 'string' || !v.trim()) return null;
      if (k !== 'subtext' && !textMatchesLanguage(v, language)) return null;
      shot[k] = v;
    }
  }
  return script;
}

function read(row: AssetRow): RecordData | null {
  try {
    const data: RecordData = JSON.parse(row.data);
    if (
      !Object.hasOwn(SUPPORTED_LANGUAGES, data.language) ||
      data.language === 'zh' ||
      typeof data.sourceRevision !== 'string' ||
      !Array.isArray(data.lines) ||
      !Array.isArray(data.script?.shots) ||
      !data.lines.length ||
      data.lines.length !== data.script.shots.length ||
      !['draft', 'rendering', 'ready', 'failed'].includes(data.status)
    )
      return null;
    const ids = new Set<number>();
    for (const [i, line] of data.lines.entries()) {
      const shot = data.script.shots[i];
      if (
        !Number.isInteger(line?.shotNumber) ||
        ids.has(line.shotNumber) ||
        typeof line.source !== 'string' ||
        typeof line.text !== 'string' ||
        shot?.shotNumber !== line.shotNumber ||
        spokenLine(shot) !== line.text
      )
        return null;
      ids.add(line.shotNumber);
    }
    return data;
  } catch {
    return null;
  }
}

function present(row: AssetRow, d: RecordData, revision: string): FilmVersion {
  const result: FilmVersion = {
    id: row.id,
    title: d.script.title || '',
    language: d.language,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: d.status,
    stale: d.sourceRevision !== revision,
    lines: d.lines,
    error: d.error,
    failedShots: d.failedShots,
    duration: d.duration,
    voiceover: d.voiceover,
    musicDropped: d.musicDropped,
  };
  if (d.status === 'rendering' && Date.now() - Date.parse(row.updated_at) > LEASE_MS) {
    result.status = 'failed';
    result.error = 'COMPOSE_FAILED';
  }
  if (d.status === 'ready') {
    if (row.persistent_url && isMediaReachable(row.persistent_url)) result.finalVideoUrl = row.persistent_url;
    else {
      result.status = 'failed';
      result.error = 'OUTPUT_MISSING';
    }
  }
  return result;
}

export async function listFilmVersions(projectId: string, source: Screenplay | null) {
  const revision = revisionOf(source);
  return (await listAssetsByType(projectId, TYPE))
    .flatMap((row) => {
      const d = read(row);
      return d ? [present(row, d, revision)] : [];
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveFilmDraft(
  projectId: string,
  language: TargetLanguage,
  source: Screenplay,
  script: Screenplay,
) {
  const id = randomUUID();
  const data: RecordData = {
    language,
    sourceRevision: revisionOf(source),
    script,
    status: 'draft',
    lines: script.shots.map((s, i) => ({
      shotNumber: s.shotNumber,
      source: spokenLine(source.shots[i]),
      text: spokenLine(s),
    })),
  };
  // Once a language has its own revision history, only that workflow may
  // change the shared script. Keep the original alias for legacy projects.
  const driver = getDbDriver();
  const row = await driver.transaction(async (tx) => {
    // Use the same project lock and ordering as saveEdition so even a first
    // draft and a first translation cannot race to replace the same script.
    const lock = driver.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const project = await tx.get('SELECT id FROM projects WHERE id=?' + lock, [projectId]);
    if (!project) throw new Error('Project no longer exists');
    const managed = await tx.get(
      'SELECT id FROM project_assets WHERE project_id=? AND type=? AND name=? LIMIT 1',
      [projectId, LANGUAGE_EDITIONS_TYPE, language],
    );
    if (!managed) {
      const alias = { type: 'script', name: `script-${language}` };
      const updated = await updateAssetBySelector(projectId, alias, { data: script, bumpVersion: true }, tx);
      if (!updated) await createAsset({ projectId, ...alias, data: script }, tx);
    }
    return createAsset({ id, projectId, type: TYPE, name: language + '-' + id, data }, tx);
  });
  return present(row, data, data.sourceRevision);
}

// One conditional update claims a draft across processes. A late worker cannot publish
// into a recovered attempt. PostgreSQL and SQLite both store project_assets.data as TEXT.
async function replace(row: AssetRow, next: RecordData, url: string | null = null): Promise<AssetRow | null> {
  const data = JSON.stringify(next);
  const updated = new Date().toISOString();
  const media = JSON.stringify(url ? [url] : []);
  const r = await getDbDriver().run(
    'UPDATE project_assets SET data = ?, media_urls = ?, persistent_url = ?, updated_at = ?, version = version + 1 WHERE project_id = ? AND type = ? AND id = ? AND data = ?',
    [data, media, url, updated, row.project_id, TYPE, row.id, row.data],
  );
  return r.changes === 1 ? { ...row, data, updated_at: updated, persistent_url: url, media_urls: media } : null;
}

export type FilmRenderResult =
  | { ok: false; code: string; failedShots?: number[] }
  | {
      ok: true;
      finalVideoUrl: string;
      duration: number;
      voiceover: number;
      musicDropped: boolean;
      renderedDurations: unknown[];
      renderedTransitions: unknown[];
    };

export async function renderFilmVersion(
  projectId: string,
  versionId: string,
  language: TargetLanguage,
  source: Screenplay | null,
  render: (script: Screenplay) => Promise<FilmRenderResult>,
) {
  const row = await getDbDriver().get<AssetRow>(
    'SELECT * FROM project_assets WHERE project_id = ? AND type = ? AND id = ?',
    [projectId, TYPE, versionId],
  );
  const d = row && read(row);
  if (!row || !d || d.language !== language) return filmError('VERSION_NOT_FOUND', 404);
  const rev = revisionOf(source);
  const current = present(row, d, rev);
  if (current.status === 'ready') return NextResponse.json({ ok: true, applied: true, version: current });
  if (current.stale || !source) return filmError('STALE_SOURCE', 409, current);
  if (current.status === 'rendering') return filmError('BUSY', 409, current);
  const claimed = await replace(row, {
    ...d,
    status: 'rendering',
    attempt: randomUUID(),
    error: undefined,
    failedShots: undefined,
    duration: undefined,
    voiceover: undefined,
    musicDropped: undefined,
  });
  if (!claimed) return filmError('BUSY', 409);
  let result: FilmRenderResult;
  try {
    result = await render(d.script);
  } catch {
    result = { ok: false, code: 'COMPOSE_FAILED' };
  }
  const next: RecordData = {
    language,
    sourceRevision: rev,
    script: d.script,
    lines: d.lines,
    status: result.ok ? 'ready' : 'failed',
  };
  if (result.ok) {
    next.duration = result.duration;
    next.voiceover = result.voiceover;
    next.musicDropped = result.musicDropped;
    next.renderedDurations = result.renderedDurations;
    next.renderedTransitions = result.renderedTransitions;
  } else {
    next.error = result.code;
    next.failedShots = result.failedShots;
  }
  const saved = await replace(claimed, next, result.ok ? result.finalVideoUrl : null);
  if (!saved) return filmError('BUSY', 409);
  // The primary script may have been edited during a long TTS job.
  const primary = pickScriptAsset(await listAssetsByType(projectId, 'script')).row;
  const latest = await loadFilmSource(projectId, primary?.data);
  const version = present(saved, next, revisionOf(latest));
  if (!result.ok) return filmError(result.code, 422, version);
  if (!version.finalVideoUrl) return filmError('OUTPUT_MISSING', 502, version);
  return NextResponse.json({ ok: true, applied: true, version });
}
