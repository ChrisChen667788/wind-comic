import { projectTextFilter } from './project-handoff';
import { listAssetsByType, type AssetRow } from './repos/asset-repo';
import { pickScriptAsset } from './script-asset';
import { loadVoiceCast } from './voice-cast';
import { getDbDriver } from './db-driver';

import { decodedPicture as picture } from './decoded-picture';
export { cutTiming } from './decoded-picture';
function parse(raw?: string | null) {
  try {
    return JSON.parse(raw || 'null');
  } catch {
    return null;
  }
}
function recent(rows: AssetRow[]) {
  return rows
    .slice()
    .sort(
      (a, b) => b.updated_at.localeCompare(a.updated_at) || b.version - a.version || b.id.localeCompare(a.id),
    );
}
export function finalAsset(rows: AssetRow[]) {
  return recent(rows.filter((r) => r.type === 'final_video'))[0];
}
export function finalSource(rows: AssetRow[]) {
  const row = finalAsset(rows);
  if (!row) return '';
  const urls = parse(row.media_urls);
  return (
    row.persistent_url || (Array.isArray(urls) ? urls.find((u) => typeof u === 'string' && u) : '') || ''
  );
}
type Edge = 'first' | 'last';
type Line = { number: number; dialogue: string; speaker: string; voice: string; recorded: string };
async function dialogue(id: string, edge: Edge): Promise<Line | null> {
  const script = pickScriptAsset(recent(await listAssetsByType(id, 'script'))).row;
  let shots = parse(script?.data)?.shots;
  if (!Array.isArray(shots)) {
    const row = await getDbDriver().get<{ script_data: string }>(
      'SELECT script_data FROM projects WHERE id=?',
      [id],
    );
    shots = parse(row?.script_data)?.shots;
  }
  if (!Array.isArray(shots)) return null;
  const lines = shots.filter(
    (s) =>
      Number.isSafeInteger(s?.shotNumber) &&
      s.shotNumber > 0 &&
      typeof s.dialogue === 'string' &&
      s.dialogue.trim(),
  );
  const s = edge === 'first' ? lines[0] : lines.at(-1);
  if (!s) return null;
  const safe = projectTextFilter(() => {});
  const speaker = safe((Array.isArray(s.characters) && s.characters[0]) || s.character, 160).trim();
  const [audio, ov, cast] = await Promise.all([
    listAssetsByType(id, 'shot-audio'),
    listAssetsByType(id, 'voice-overrides'),
    loadVoiceCast(id),
  ]);
  const recorded = parse(recent(audio).find((a) => a.shot_number === s.shotNumber)?.data);
  const overrides = parse(recent(ov)[0]?.data)?.overrides;
  const read = (values: unknown) =>
    speaker && values && typeof values === 'object' && Object.hasOwn(values, speaker)
      ? safe((values as Record<string, unknown>)[speaker], 160)
      : '';
  return {
    number: s.shotNumber,
    dialogue: safe(s.dialogue),
    speaker,
    voice: read(overrides) || read(cast),
    recorded: safe(recorded?.voiceId, 160),
  };
}
export async function reviewEdge(id: string, number: number, edge: Edge, signal: AbortSignal) {
  const url = finalSource(await listAssetsByType(id, 'final_video'));
  const line = await dialogue(id, edge);
  return { number, edge, line, picture: await picture(url, edge, signal) };
}
export type ReviewEdge = Awaited<ReturnType<typeof reviewEdge>>;
