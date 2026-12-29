import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { pickScriptAsset } from '../script-asset';
import {
  getAsset,
  getLatestStoryboard,
  listAssetsByType,
  listLatestStoryboards,
  type AssetRow,
} from './asset-repo';

type Board = Pick<AssetRow, 'id' | 'data' | 'persistent_url' | 'media_urls' | 'shot_number'>;
type Flag = { name: string; face: boolean; costume: boolean };
export type CastFrame = {
  id: string;
  number: number;
  cast: string[];
  flags: Flag[];
  blockedBy?: number;
  revision: string;
};
function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function parse(s: string | null) {
  try {
    return JSON.parse(s || '{}');
  } catch {
    return undefined;
  }
}
function urls(row: Board) {
  const list = parse(row.media_urls);
  return [
    ...new Set(
      [row.persistent_url, Array.isArray(list) ? list[0] : undefined].filter(
        (u): u is string => typeof u === 'string' && !!u,
      ),
    ),
  ];
}
function verdicts(row: Board): Flag[] {
  const record = parse(row.data)?.castReview;
  if (!record || record.media !== hash(urls(row)) || !Array.isArray(record.flags)) return [];
  return record.flags
    .filter((f: Flag) => typeof f?.name === 'string' && (f.face === true || f.costume === true))
    .map((f: Flag) => ({ name: f.name, face: f.face === true, costume: f.costume === true }));
}
export const rejectedBoard = (row: Board) => verdicts(row).length > 0;
export function referenceExclusions(rows: Board[], unavailable = false) {
  // The same picture can appear in several shots, sometimes with a different local copy.
  // Follow the exact URL pairs once, including chains of local/remote aliases.
  const aliases = new Map<string, Set<string>>();
  const sources = new Map<string, number>();
  for (const row of rows) {
    const keys = urls(row);
    const denied = rejectedBoard(row);
    for (const key of keys) {
      if (denied) sources.set(key, row.shot_number ?? 0);
      if (keys.length < 2) continue;
      const others = aliases.get(key) ?? new Set<string>();
      for (const other of keys) others.add(other);
      aliases.set(key, others);
    }
  }
  for (const [key, shot] of sources) {
    for (const other of aliases.get(key) ?? []) if (!sources.has(other)) sources.set(other, shot);
  }
  const numbers = new Set(
    rows.filter((row) => urls(row).some((url) => sources.has(url))).map((row) => row.shot_number),
  );
  return {
    allows: (url?: string) => !unavailable && !!url && !sources.has(url),
    allowsShot: (n: number) => !unavailable && !numbers.has(n),
    blockedBy: (row: Board) => sources.get(urls(row)[0]),
  };
}
export async function loadReviewExclusions(project?: string) {
  if (!project) return referenceExclusions([]);
  try {
    return referenceExclusions(await listLatestStoryboards(project));
  } catch {
    console.warn('[review] 复核记录无法读取，本阶段暂停自动继承前镜。');
    return referenceExclusions([], true);
  }
}
async function snapshot(project: string, tx?: DbExecutor) {
  const script = pickScriptAsset(await listAssetsByType(project, 'script', tx)).row;
  const shots = parse(script?.data ?? null)?.shots;
  const cast = new Map<number, string[]>();
  if (Array.isArray(shots))
    for (const shot of shots) {
      if (!Number.isSafeInteger(shot?.shotNumber) || !Array.isArray(shot.characters)) continue;
      cast.set(shot.shotNumber, [
        ...new Set<string>(
          shot.characters.filter(
            (n: unknown) => typeof n === 'string' && n.trim() === n && n && n.length <= 100,
          ),
        ),
      ]);
    }
  const frames: CastFrame[] = [];
  const boards = new Map<string, AssetRow>();
  const scriptRevision = hash([script?.id, script?.data]);
  const rows = await listLatestStoryboards(project, tx);
  const policy = referenceExclusions(rows);
  for (const board of rows) {
    const n = board.shot_number;
    if (!n || (!cast.get(n)?.length && !rejectedBoard(board)) || !urls(board).length) continue;
    boards.set(board.id, board);
    frames.push({
      id: board.id,
      number: n,
      cast: cast.get(n) ?? [],
      flags: verdicts(board),
      blockedBy: policy.blockedBy(board),
      revision: hash([scriptRevision, board.id, n, board.data, urls(board)]),
    });
  }
  return { frames: frames.sort((a, b) => a.number - b.number), boards };
}
export async function reviewFrames(project: string) {
  return (await snapshot(project)).frames;
}
export async function reviewSource(project: string, id: string, revision: string) {
  const { frames, boards } = await snapshot(project);
  const frame = frames.find((f) => f.id === id && f.revision === revision);
  const board = frame && boards.get(frame.id);
  if (board) return urls(board)[0];
}
export async function saveCastReview(project: string, input: unknown) {
  const body = input as Flag & { id: string; revision: string };
  if (
    !body ||
    typeof body.id !== 'string' ||
    typeof body.revision !== 'string' ||
    typeof body.name !== 'string' ||
    typeof body.face !== 'boolean' ||
    typeof body.costume !== 'boolean'
  )
    return 400;
  return getDbDriver().transaction(async (tx) => {
    const row = await getAsset(body.id, tx);
    const { frames, boards } = await snapshot(project, tx);
    const frame = frames.find((f) => f.id === body.id && f.revision === body.revision);
    if (!frame) return 409;
    // Old cast members may clear a stale flag, never add new ones after a script change.
    if (
      !frame.cast.includes(body.name) &&
      (body.face || body.costume || !frame.flags.some((f) => f.name === body.name))
    )
      return 400;
    const current = boards.get(frame.id);
    // The canonical row can include inherited camera fields. Patch the original data only.
    if (
      !row ||
      !current ||
      row.project_id !== project ||
      row.type !== current.type ||
      row.shot_number !== frame.number ||
      row.media_urls !== current.media_urls ||
      row.persistent_url !== current.persistent_url
    )
      return 409;
    const data = parse(row.data);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return 409;
    const flags = frame.flags.filter((f) => f.name !== body.name);
    if (body.face || body.costume) flags.push({ name: body.name, face: body.face, costume: body.costume });
    if (flags.length) data.castReview = { media: hash(urls(row)), flags };
    else delete data.castReview;
    return (await writeIfCurrent(tx, row, data)) ? 200 : 409;
  });
}

async function writeIfCurrent(tx: DbExecutor, row: AssetRow, data: object, image?: string) {
  const result = await tx.run(
    'UPDATE project_assets SET data=?,updated_at=?' +
      (image ? ',media_urls=?,persistent_url=NULL' : '') +
      " WHERE id=? AND project_id=? AND type=? AND data=? AND shot_number=? AND COALESCE(media_urls,'')=? AND COALESCE(persistent_url,'')=?",
    [
      JSON.stringify(data),
      new Date().toISOString(),
      ...(image ? [JSON.stringify([image])] : []),
      row.id,
      row.project_id,
      row.type,
      row.data,
      row.shot_number,
      row.media_urls ?? '',
      row.persistent_url ?? '',
    ],
  );
  return result.changes === 1;
}

// No transaction spans the engine call. Check the chosen board again and update only the raw row.
export async function saveCameoScore(project: string, before: Board, score: object, image?: string) {
  if (!before.shot_number) return false;
  return getDbDriver().transaction(async (tx) => {
    const row = await getAsset(before.id, tx);
    const current = await getLatestStoryboard(project, before.shot_number!, tx);
    if (
      !row ||
      !current ||
      current.id !== before.id ||
      current.data !== before.data ||
      current.persistent_url !== before.persistent_url ||
      current.media_urls !== before.media_urls ||
      row.project_id !== project ||
      row.shot_number !== before.shot_number ||
      row.type !== current.type
    )
      return false;
    const data = parse(row.data);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    if (image) delete data.castReview;
    return writeIfCurrent(tx, row, { ...data, ...score }, image);
  });
}
