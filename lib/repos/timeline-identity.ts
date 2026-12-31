import { createHash, randomUUID } from 'node:crypto';
import type { ScriptShot } from '@/types/agents';
import { pairFor, priorityFor } from '../screen-pair';
import type { DbExecutor } from '../db-driver';

type ScriptRow = { id: string; data: string };
const hash = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const revisionOf = (row: ScriptRow) => hash(row.id, row.data);
// An old script gets the same identities on every read, without a write. Persist on the first edit.
export const identityOf = (row: ScriptRow, shot: ScriptShot) =>
  shot.shotId || 'shot-' + hash(row.id, shot.shotNumber);
export class TimelineConflict extends Error {}
export class TimelineBusy extends Error {}
export class TimelineInputError extends Error {}

type Insertion = { temp: number; description: string };
export function planTimeline(
  row: ScriptRow,
  shots: ScriptShot[],
  body: {
    revision?: string;
    shotOrder?: number[];
    priority?: { shotId: string; order: unknown };
    blocking?: { shotId: string; pair: unknown };
    durations?: Record<string, number>;
    insertions?: Insertion[];
  },
) {
  if (body.revision !== undefined && body.revision !== revisionOf(row)) throw new TimelineConflict();
  const ordered = body.shotOrder;
  const inserts = body.insertions ?? [];
  if (
    !Array.isArray(inserts) ||
    inserts.length > 100 ||
    (inserts.length && (!Array.isArray(ordered) || !body.revision))
  )
    throw new TimelineInputError();
  const items = new Map<number, ScriptShot>();
  const identities = new Set<string>();
  for (const shot of shots) {
    const id = identityOf(row, shot);
    if (
      !Number.isSafeInteger(shot.shotNumber) ||
      shot.shotNumber < 1 ||
      items.has(shot.shotNumber) ||
      typeof id !== 'string' ||
      identities.has(id)
    )
      throw new TimelineConflict();
    items.set(shot.shotNumber, { ...shot, shotId: id });
    identities.add(id);
  }
  if (body.priority !== undefined) {
    const edit = body.priority;
    if (body.blocking !== undefined || !body.revision || !edit || typeof edit.shotId !== 'string')
      throw new TimelineInputError();
    const shot = Array.from(items.values()).find((s) => s.shotId === edit.shotId);
    if (!shot) throw new TimelineConflict();
    if (edit.order === null) delete shot.referenceOrder;
    else {
      const valid = priorityFor({ characters: shot.characters, referenceOrder: edit.order });
      if (!valid) throw new TimelineInputError();
      shot.referenceOrder = valid;
    }
  }
  if (body.blocking !== undefined) {
    const edit = body.blocking;
    if (!body.revision || !edit || typeof edit.shotId !== 'string') throw new TimelineInputError();
    const shot = Array.from(items.values()).find((s) => s.shotId === edit.shotId);
    if (!shot) throw new TimelineConflict();
    if (edit.pair === null) delete shot.screenPair;
    else {
      const valid = pairFor({ characters: shot.characters, screenPair: edit.pair });
      if (!valid) throw new TimelineInputError();
      shot.screenPair = valid;
    }
  }
  for (const ins of inserts) {
    if (
      !ins ||
      !Number.isSafeInteger(ins.temp) ||
      ins.temp >= 0 ||
      items.has(ins.temp) ||
      typeof ins.description !== 'string' ||
      !ins.description.trim() ||
      ins.description.length > 500
    )
      throw new TimelineInputError();
    items.set(ins.temp, {
      shotNumber: ins.temp,
      shotId: 'shot-' + randomUUID(),
      duration: 5,
      dialogue: '',
      sceneDescription: ins.description.trim(),
      characters: [],
      action: '',
      emotion: '',
    });
  }
  const order = ordered === undefined ? [] : ordered;
  if (
    !Array.isArray(order) ||
    order.length > items.size ||
    new Set(order).size !== order.length ||
    order.some((n) => !items.has(n))
  )
    throw new TimelineInputError();
  const specified = new Set(order);
  if (inserts.some((x) => !specified.has(x.temp))) throw new TimelineInputError();
  const keys = [...order, ...Array.from(items.keys()).filter((n) => !specified.has(n))];
  const positions = new Map<number, number>();
  const result = keys.map((original, index) => {
    const current = items.get(original)!;
    const duration = body.durations?.[original];
    if (typeof duration === 'number' && duration > 0 && duration <= 60)
      current.duration = Math.max(1, Math.round(duration));
    const number = ordered === undefined ? original : index + 1;
    positions.set(original, number);
    return { ...current, shotNumber: number };
  });
  return { shots: result, positions };
}

// Limit migration to shot-scoped media. Product variants, act numbers and other ordinal IDs are unrelated.
const mediaKinds = new Set([
  'storyboard',
  'storyboard-sketch',
  'video',
  'stage-scene',
  'voiceover',
  'subtitle',
  'audio',
  'shot-audio',
  'shot-audio-take',
  'shot-video-take',
  'shot-ref-video',
  'candidate_set',
  'lipsync-align',
  'shot-spec',
  'shot-prompt',
  'lipsync',
  'sfx',
  'storyboard-candidate',
  'storyboard-candidates',
  'keyframe',
]);
type LinkedRow = { id: string; type: string; shot_number: number | null; data: string };
export async function moveShotReferences(tx: DbExecutor, projectId: string, positions: Map<number, number>) {
  if (![...positions].some(([n, to]) => n !== to)) return;
  // Pending workers still refer to the pre-edit numbers and can otherwise write into another shot.
  if (
    await tx.get('SELECT id FROM pipeline_jobs WHERE project_id=? AND state IN (?,?) LIMIT 1', [
      projectId,
      'queued',
      'running',
    ])
  )
    throw new TimelineBusy();
  const occupied = new Set(positions.values());
  const destination = (old: number) => {
    if (old < 0 && positions.has(old)) throw new TimelineConflict();
    if (!positions.has(old) && occupied.has(old)) throw new TimelineConflict();
    return positions.get(old) ?? old;
  };
  const assets = await tx.query<LinkedRow>(
    'SELECT id,type,shot_number,data FROM project_assets WHERE project_id=? AND (shot_number IS NOT NULL OR type IN (?,?,?,?))',
    [projectId, 'timeline', 'voiceover', 'subtitle', 'lipsync-align'],
  );
  for (const row of assets) {
    if (!mediaKinds.has(row.type) && row.type !== 'timeline') continue;
    const n = row.shot_number;
    const next = n == null ? null : destination(n);
    let data: any;
    try {
      data = JSON.parse(row.data);
    } catch {
      throw new TimelineConflict();
    }
    let changed = false;
    const move = (entry: any) => {
      if (!entry) return;
      for (const field of ['shotNumber', 'shot_number']) {
        const raw = entry[field];
        if (typeof raw !== 'number' && !(typeof raw === 'string' && /^[1-9]\d*$/.test(raw))) continue;
        const old = Number(raw);
        if (!Number.isSafeInteger(old)) continue;
        const number = destination(old);
        if (number !== old) {
          entry[field] = typeof raw === 'string' ? String(number) : number;
          changed = true;
        }
      }
    };
    if (row.type === 'lipsync-align' && data?.scores && typeof data.scores === 'object') {
      data.scores = Object.fromEntries(
        Object.entries(data.scores).map(([key, score]) => {
          if (!/^[1-9]\d*$/.test(key)) return [key, score];
          const next = String(destination(Number(key)));
          if (next !== key) changed = true;
          return [next, score];
        }),
      );
    }
    move(data);
    if (Array.isArray(data)) data.forEach(move);
    for (const field of ['timeline', 'voiceoverClips', 'subtitles', 'clips', 'shots']) {
      if (Array.isArray(data?.[field])) data[field].forEach(move);
    }
    if (changed || n !== next) {
      const updated = await tx.run(
        'UPDATE project_assets SET shot_number=?, data=? WHERE id=? AND project_id=? AND data=?',
        [next, changed ? JSON.stringify(data) : row.data, row.id, projectId, row.data],
      );
      if (!updated.changes) throw new TimelineConflict();
    }
  }
  // Two passes avoid swapping directly into another shot's unique slot.
  const locks = await tx.query<{shot_number:number; revision:number}>(
    'SELECT shot_number,revision FROM project_board_locks WHERE project_id=?', [projectId],
  );
  const moves = locks.map(({shot_number:from, revision}) => ({from, revision, to:destination(from)}))
    .filter(({from,to})=>from!==to);
  for (const stage of [1,2]) {
    for (const {from, to, revision} of moves) {
      const result = await tx.run(
        'UPDATE project_board_locks SET shot_number=? WHERE project_id=? AND shot_number=? AND revision=?',
        [stage===1 ? -from : to, projectId, stage===1 ? from : -from, revision],
      );
      if (result.changes!==1) throw new TimelineConflict();
    }
  }
  const notes = await tx.query<{ id: string; target_id: string }>(
    'SELECT id,target_id FROM comments WHERE project_id=? AND target_type IN (?,?)',
    [projectId, 'shot', 'storyboard'],
  );
  for (const note of notes) {
    const number = Number(note.target_id.slice(projectId.length + 1));
    if (note.target_id !== projectId + ':' + number) continue;
    const next = destination(number);
    if (number !== next)
      await tx.run('UPDATE comments SET target_id=? WHERE id=? AND project_id=?', [
        projectId + ':' + next,
        note.id,
        projectId,
      ]);
  }
  const audits = await tx.query<{ id: string; shot_number: number }>(
    'SELECT id,shot_number FROM shot_vision_audits WHERE project_id=?',
    [projectId],
  );
  for (const audit of audits) {
    const next = destination(audit.shot_number);
    if (next !== audit.shot_number)
      await tx.run('UPDATE shot_vision_audits SET shot_number=? WHERE id=? AND project_id=?', [
        next,
        audit.id,
        projectId,
      ]);
  }
  // Stage keys inside the same transaction so swaps cannot violate the unique constraint.
  const edits = await tx.query<{ id: string; segment_key: string }>(
    'SELECT id,segment_key FROM project_track_edits WHERE project_id=? AND track_type=?',
    [projectId, 'subtitle'],
  );
  const targets = new Map<string, string>();
  for (const edit of edits) {
    const match = /^subtitle-shot-(\d+)$/.exec(edit.segment_key);
    if (!match) continue;
    const key = 'subtitle-shot-' + destination(Number(match[1]));
    if (key !== edit.segment_key) {
      await tx.run('UPDATE project_track_edits SET segment_key=? WHERE id=? AND project_id=?', [
        'moving-' + randomUUID(),
        edit.id,
        projectId,
      ]);
      targets.set(edit.id, key);
    }
  }
  for (const [id, key] of targets)
    await tx.run('UPDATE project_track_edits SET segment_key=? WHERE id=? AND project_id=?', [
      key,
      id,
      projectId,
    ]);
}
