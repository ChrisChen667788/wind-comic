import { isPrimaryScript } from '@/lib/script-asset';
import { nanoid } from 'nanoid';
import { getDbDriver } from '../db-driver';
import { scriptAssetRevision } from '../polish-revision';
import type { AssetRow } from './asset-repo';

const target = 'polish-line';
type Point = { revision: string; line: number; text: string; done: boolean; version: number };
type NoteRow = { id: string; author_name: string; author_user_id: string; content: string };
export function reviewedLines(asset: AssetRow) {
  if (asset.type !== 'script' || !isPrimaryScript(asset.name)) return;
  try {
    const entry = JSON.parse(asset.data)?.latestPolish;
    if (typeof entry?.polished !== 'string' || !entry.polished.trim()) return;
    const text = entry.polished.replace(/\r\n?/g, '\n');
    return { lines: text.split('\n'), revision: scriptAssetRevision(JSON.stringify([entry.at || '', text])) };
  } catch {
    return;
  }
}
function point(raw: string): Point | undefined {
  try {
    const v = JSON.parse(raw);
    if (
      v &&
      typeof v.revision === 'string' &&
      /^[a-f0-9]{64}$/.test(v.revision) &&
      Number.isSafeInteger(v.line) &&
      v.line > 0 &&
      typeof v.text === 'string' &&
      typeof v.done === 'boolean' &&
      Number.isSafeInteger(v.version) &&
      v.version >= 1
    )
      return v;
  } catch {
    return;
  }
}
export async function listScriptNotes(asset: AssetRow, userId: string) {
  const current = reviewedLines(asset);
  const rows = await getDbDriver().query<NoteRow>(
    'SELECT id,author_user_id,author_name,content FROM comments WHERE project_id=? AND target_type=? AND target_id=? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC',
    [asset.project_id, target, asset.id],
  );
  return rows.flatMap((row) => {
    const value = point(row.content);
    if (!value) return [];
    const active = current?.revision === value.revision && !!current.lines[value.line - 1]?.trim();
    return [
      {
        id: row.id,
        author: row.author_name,
        mine: row.author_user_id === userId,
        text: value.text,
        done: value.done,
        version: value.version,
        originalLine: value.line,
        line: active ? value.line : null,
      },
    ];
  });
}
export async function addScriptNote(
  asset: AssetRow,
  user: { id: string; name: string },
  line: number,
  text: string,
) {
  const current = reviewedLines(asset);
  if (!current || !current.lines[line - 1]?.trim()) return 'invalid';
  const payload = JSON.stringify({ revision: current.revision, line, text, done: false, version: 1 });
  if (payload.length > 2000) return 'invalid';
  // The selected revision must still be current at the write, even if another editor saved just now.
  const result = await getDbDriver().run(
    'INSERT INTO comments (id,project_id,target_type,target_id,author_user_id,author_name,content,mentions,created_at) ' +
      "SELECT ?,project_id,?,id,?,?,?,?,? FROM project_assets WHERE id=? AND project_id=? AND type='script' AND data=?",
    [
      'cmt_' + nanoid(12),
      target,
      user.id,
      user.name,
      payload,
      '[]',
      new Date().toISOString(),
      asset.id,
      asset.project_id,
      asset.data,
    ],
  );
  return result.changes === 1 ? 'ok' : 'conflict';
}
export async function updateScriptNote(
  asset: AssetRow,
  id: string,
  version: number,
  change: { done: boolean } | { removeBy: string },
) {
  const db = getDbDriver();
  const where = ' WHERE id=? AND project_id=? AND target_type=? AND target_id=? AND deleted_at IS NULL';
  const args = [id, asset.project_id, target, asset.id];
  const row = await db.get<NoteRow>(
    'SELECT id,author_user_id,author_name,content FROM comments' + where,
    args,
  );
  if (!row) return false;
  const old = point(row.content);
  if (!old || old.version !== version) return false;
  const now = new Date().toISOString();
  if ('removeBy' in change) {
    const result = await db.run(
      'UPDATE comments SET deleted_at=?' + where + ' AND author_user_id=? AND content=?',
      [now, ...args, change.removeBy, row.content],
    );
    return result.changes === 1;
  }
  const next = JSON.stringify({ ...old, version: old.version + 1, done: change.done });
  const result = await db.run('UPDATE comments SET content=?,updated_at=?' + where + ' AND content=?', [
    next,
    now,
    ...args,
    row.content,
  ]);
  return result.changes === 1;
}
