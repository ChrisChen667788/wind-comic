import { createHash } from 'node:crypto';
import { type DbExecutor, getDbDriver } from './db-driver';
import { listAssetsByType, deleteAssetsByType, createAsset } from './repos/asset-repo';
import { getProjectLanguage } from './repos/project-repo';
import { lineLanguage, parseStoredLanguage } from './project-language';
import { VOICE_CAST_TYPE, resolveWithCast, loadScriptGenderHints } from './voice-cast';
import { loadDialogueShots } from './voice-retake';
import { effectiveVoice } from './voice-routing';
import { type TargetLanguage } from './language-detect';
import { allowsProjectAction } from './project-permissions';
import { projectSeat } from './project-share';

export type VoiceChoices = Record<string, string>;
export interface VoiceRow {
  speaker: string;
  automatic: string;
  fixed: boolean;
  uses: Array<{ shot: number; scene?: number; language: TargetLanguage }>;
}
export interface AssignmentSheet {
  revision: string;
  rows: VoiceRow[];
  edit: boolean;
  spend: boolean;
}

// Keep unfamiliar catalog entries and characters missing from the current draft.
// Reject corrupt records instead of turning a failed read into an empty save.
export function choices(value: unknown): VoiceChoices | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  for (const [speaker, voice] of entries) {
    if (!speaker.trim() || typeof voice !== 'string' || !voice.trim()) return null;
  }
  return Object.fromEntries(entries.map(([key, val]) => [key.trim(), val.trim()]));
}

async function readMap(project: string, type: string, field: string, tx?: DbExecutor) {
  const rows = await listAssetsByType(project, type, tx);
  if (rows.length === 0) return {};
  const raw = rows[0].data;
  const map = choices((typeof raw === 'string' ? JSON.parse(raw) : raw)?.[field]);
  if (!map) throw Error('Unreadable project voice selection');
  return map;
}

export const readChoices = (id: string, tx?: DbExecutor) => readMap(id, 'voice-overrides', 'overrides', tx);
const stamp = (map: VoiceChoices) =>
  createHash('sha256')
    .update(JSON.stringify(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))
    .digest('hex');

// The same cast resolution as a single-line retake, without saveVoiceCast.
// No synthesis, provider lookups, script text or audio URLs in a sheet.
export async function assignmentSheet(
  id: string,
  user: string,
  overrides: VoiceChoices,
): Promise<AssignmentSheet> {
  const [shots, locked, hints, language, seat] = await Promise.all([
    loadDialogueShots(id),
    readMap(id, VOICE_CAST_TYPE, 'cast'),
    loadScriptGenderHints(id),
    getProjectLanguage(id),
    projectSeat(id, user),
  ]);
  const { map: routing } = resolveWithCast(
    shots.map((s) => s.speaker),
    locked,
    hints,
  );
  const grouped = new Map<string, VoiceRow>();
  for (const { speaker, text, shotNumber, scene } of shots) {
    let row = grouped.get(speaker);
    if (!row) {
      row = {
        speaker,
        automatic: effectiveVoice(speaker, { routing }),
        fixed: Object.prototype.hasOwnProperty.call(locked, speaker),
        uses: [],
      };
      grouped.set(speaker, row);
    }
    row.uses.push({ shot: shotNumber, scene, language: lineLanguage(parseStoredLanguage(language), text) });
  }
  return {
    rows: [...grouped.values()],
    revision: stamp(overrides),
    edit: allowsProjectAction(seat, 'edit'),
    spend: allowsProjectAction(seat, 'spend'),
  };
}

// Serialize concurrent first writes on the project, including the no-asset case.
// Older clients may omit the revision and retain their full-replacement API.
export async function saveChoices(id: string, user: string, next: VoiceChoices, expected?: unknown) {
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const owner = await tx.get<{ user_id: string }>(
      'SELECT user_id FROM projects WHERE id=?' + (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
      [id],
    );
    if (
      !owner ||
      (owner.user_id !== user &&
        !(await tx.get(
          "SELECT 1 FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'",
          [id, user],
        )))
    )
      return { status: 403, message: '项目编辑权限已变化。' };
    const current = await readChoices(id, tx);
    if (expected !== undefined && stamp(current) !== expected)
      return { status: 409, message: '其他人已保存过音色。已保留你的选择，请先核对再重新读取。' };
    const revision = stamp(next);
    if (revision !== stamp(current)) {
      await deleteAssetsByType(id, 'voice-overrides', tx);
      await createAsset(
        {
          projectId: id,
          type: 'voice-overrides',
          name: '角色音色覆盖',
          data: { overrides: next },
          version: 1,
        },
        tx,
      );
    }
    return { status: 200, ok: true, overrides: next, revision };
  });
}
