import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import type { ScriptShot } from '@/types/agents';
import { pickScriptAsset } from '../script-asset';
import { savedDialogueTrack } from '../timeline-tracks';
import { citationState } from '../historical-sources';
import { originLabels } from '../shot-origins';
import type { ReviewBoard, ReviewRow, Target } from '../documentary-review';
import { historicalIndex } from './historical-sources';
import { shotOrigins } from './shot-origins';
import { listAssetsByType } from './asset-repo';
const hash = (...v: unknown[]) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const reviewKey = (id: string, type: Target['type'], key: string | number) => hash(id, type, key);
export class ReviewConflict extends Error {}
export class NotReviewer extends Error {}
type Saved = {
  kind: Target['type'];
  shot: number;
  revision: number;
  target: string;
  binding: string;
  seat: string;
  verdict: 'assigned' | 'pass' | 'return';
  note: string;
};
async function team(id: string, db: DbExecutor, lock = '') {
  const owner = await db.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?' + lock, [id]);
  if (!owner) throw new NotReviewer();
  const people = [{ actor: owner.user_id, seat: hash(id, 'owner', owner.user_id), label: '制片人' }];
  const members = await db.query<{ id: string; user_id: string; role: string; name: string }>(
    `SELECT c.id,c.user_id,c.role,u.name FROM project_collaborators c JOIN users u ON u.id=c.user_id
 WHERE c.project_id=? AND c.role IN ('editor','commenter') ORDER BY c.id` + lock,
    [id],
  );
  for (const m of members) {
    const seat = hash(id, m.id, m.user_id);
    const name = /^[\p{L}\p{M} ·-]{1,30}$/u.test(m.name) ? m.name : m.role === 'editor' ? '编辑' : '审阅者';
    people.push({ actor: m.user_id, seat, label: name + ' · ' + seat.slice(0, 6) });
  }
  return people;
}
export async function documentaryScript(id: string, db: DbExecutor) {
  const primary = pickScriptAsset(await listAssetsByType(id, 'script', db)).row;
  const raw =
    primary?.data ||
    (await db.get<{ script_data: string }>('SELECT script_data FROM projects WHERE id=?', [id]))?.script_data;
  if (!raw) return [];
  const shots: ScriptShot[] = JSON.parse(raw).shots;
  if (
    !Array.isArray(shots) ||
    shots.some((s) => !s || !Number.isSafeInteger(s.shotNumber) || s.shotNumber <= 0) ||
    new Set(shots.map((s) => s.shotNumber)).size !== shots.length
  )
    throw new ReviewConflict();
  return shots;
}
async function captions(id: string, db: DbExecutor): Promise<Target[]> {
  const track = await savedDialogueTrack(id, await documentaryScript(id, db), db);
  return track
    .filter((x) => !x.muted)
    .map((x) => {
      const shot = Number(x.id.slice('subtitle-shot-'.length)),
        startMs = Math.round(x.startSec * 1000),
        endMs = Math.round((x.startSec + x.durationSec) * 1000);
      return {
        type: 'caption',
        shot,
        title: x.label,
        ready: !!x.label.trim() && startMs >= 0 && endMs > startMs,
        startMs,
        endMs,
        key: hash(id, 'caption', shot),
        binding: hash(id, shot, x.label, startMs, endMs),
      };
    });
}
export async function documentaryTargets(id: string, actor: string, signal?: AbortSignal) {
  const inventory = await shotOrigins(id, actor, false, signal);
  const evidence = await historicalIndex(id, actor, false, signal, inventory);
  const targets: Target[] = [];
  for (const c of evidence.citations) {
    const state = citationState(c, evidence);
    const label = evidence.places.find((p) => p.location === c.location)?.title ?? '原景点资料缺失';
    const source = evidence.targets.find((t) => t.binding === c.target);
    targets.push({
      type: 'fact',
      shot: c.shot,
      title: [label, c.era, c.source, c.locator, source?.label ?? '原内容已变更'].join(' · '),
      key: reviewKey(id, 'fact', c.id),
      binding: hash(id, c, state),
      ready: state === 'checked',
    });
  }
  for (const row of inventory.entries) {
    targets.push({
      type: 'visual',
      shot: row.shot,
      title:
        (row.kind === 'video' ? '视频' : '分镜') +
        ' v' +
        row.version +
        ' · 附件 ' +
        row.slot +
        ' · ' +
        originLabels[row.origin] +
        ' · ' +
        (row.source?.slice(0, 8) ?? '文件不可用'),
      key: reviewKey(id, 'visual', row.ref),
      binding: hash(id, row.ref, row.shot, row.revision, row.source),
      ready: !!row.source && row.origin !== 'pending',
    });
  }
  targets.push(...(await captions(id, getDbDriver())));
  return {
    targets: targets.sort((a, b) => a.shot - b.shot || a.type.localeCompare(b.type)),
    inventory,
    evidence,
  };
}
type People = Awaited<ReturnType<typeof team>>;
function describe(t: Target, s: Saved | undefined, members: People, actor: string): ReviewRow {
  const assigned = members.find((p) => p.seat === s?.seat);
  const state = !t.ready
    ? 'missing'
    : !s
      ? 'open'
      : s.binding !== t.binding || !assigned
        ? 'stale'
        : s.verdict;
  return {
    ...t,
    state,
    revision: s?.revision ?? 0,
    assignee: assigned?.seat ?? '',
    note: s?.note ?? '',
    mine: assigned?.actor === actor,
  };
}
export async function documentaryBoard(
  id: string,
  actor: string,
  signal?: AbortSignal,
  snapshot?: Awaited<ReturnType<typeof documentaryTargets>>,
): Promise<ReviewBoard> {
  const { targets } = snapshot ?? (await documentaryTargets(id, actor, signal));
  const db = getDbDriver(),
    members = await team(id, db);
  const trail = await db.query<Saved>(
    'SELECT target,revision,binding,seat,verdict,note,kind,shot FROM project_documentary_reviews WHERE project_id=? ORDER BY revision,target',
    [id],
  );
  const saved = new Map(trail.map((r) => [r.target, r]));
  const returns = trail
    .filter((r) => r.verdict === 'return')
    .reverse()
    .map((r) => ({
      key: r.target,
      revision: r.revision,
      shot: r.shot,
      type: r.kind,
      note: r.note,
      seat: r.seat,
    }));
  return {
    returns,
    owner: members[0].actor === actor,
    people: members.map(({ seat, label }) => ({ seat, label })),
    rows: targets.map((t) => describe(t, saved.get(t.key), members, actor)),
  };
}
export async function decideReview(id: string, actor: string, value: unknown, signal?: AbortSignal) {
  const input = value as {
    key: string;
    revision: number;
    binding: string;
    action: string;
    seat: string;
    note: string;
  };
  if (
    !input ||
    !['assign', 'pass', 'return'].includes(input.action) ||
    typeof input.key !== 'string' ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    input.revision >= 2147483647
  )
    return null;
  const note = input.action === 'assign' ? '' : typeof input.note === 'string' ? input.note.trim() : '';
  if (
    (input.action === 'return' && !note) ||
    note.length > 240 ||
    /[\p{Cc}\p{Cf}<>@]|https?:|\d{8,}|[a-z0-9_-]{32,}|(?:sk-|ghp_|ms-)[a-z0-9_-]{6,}/iu.test(
      note.normalize('NFKC'),
    )
  )
    return null;
  const target = (await documentaryTargets(id, actor, signal)).targets.find((t) => t.key === input.key);
  if (!target || input.binding !== target.binding || !target.ready) throw new ReviewConflict();
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const members = await team(id, tx, db.dialect === 'postgres' ? ' FOR UPDATE' : '');
    const prior = await tx.get<Saved>(
      'SELECT target,revision,binding,seat,verdict,note FROM project_documentary_reviews WHERE project_id=? AND target=? ORDER BY revision DESC LIMIT 1',
      [id, target.key],
    );
    if ((prior?.revision ?? 0) !== input.revision) throw new ReviewConflict();
    if (
      target.type === 'caption' &&
      !(await captions(id, tx)).some((t) => t.key === target.key && t.binding === target.binding)
    )
      throw new ReviewConflict();
    let seat: string;
    if (input.action === 'assign') {
      if (members[0].actor !== actor) throw new NotReviewer();
      if (!members.some((p) => p.seat === input.seat)) throw new ReviewConflict();
      seat = input.seat;
    } else {
      if (!prior || !members.some((p) => p.seat === prior.seat && p.actor === actor)) throw new NotReviewer();
      if (prior.binding !== target.binding) throw new ReviewConflict();
      seat = prior.seat;
    }
    const verdict = input.action === 'assign' ? 'assigned' : input.action;
    signal?.throwIfAborted();
    const result = await tx.run(
      'INSERT INTO project_documentary_reviews(project_id,target,binding,seat,verdict,note,kind,shot,revision) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',
      [id, target.key, target.binding, seat, verdict, note, target.type, target.shot, input.revision + 1],
    );
    if (result.changes !== 1) throw new ReviewConflict();
    return { revision: input.revision + 1 };
  });
}
