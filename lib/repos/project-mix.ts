import { createHash } from 'node:crypto';
import { getDbDriver } from '../db-driver';
import { inventorySources } from '../project-inventory';
import { stateLabels } from '../asset-rights';
import { pickScriptAsset } from '../script-asset';
import { readMixSettings, type MixSettings, type MixBed, type MixCue } from '../project-mix';
import { projectRights, projectAttachment } from './asset-rights';
import { listAssetsByType, createAsset, deleteAssetsByType, type AssetRow } from './asset-repo';

const kind = 'mix-automation';
const digest = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
function parse(x?: string) {
  try {
    return JSON.parse(x || '{}') ?? {};
  } catch {
    return {};
  }
}
type Plan = { ref: string; source: string; settings: MixSettings };
function parsePlan(input: any): Plan | null {
  const settings = readMixSettings(input?.settings);
  return settings && typeof input?.source === 'string' && typeof input?.ref === 'string'
    ? { ref: input.ref, source: input.source, settings }
    : null;
}
export class MixError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}

export async function readMix(id: string) {
  const [scripts, voices, music, effects, notes, rights] = await Promise.all([
    listAssetsByType(id, 'script'),
    listAssetsByType(id, 'shot-audio'),
    listAssetsByType(id, 'music'),
    listAssetsByType(id, 'sfx'),
    listAssetsByType(id, kind),
    projectRights(id, 'internal'),
  ] as const);
  const script = pickScriptAsset(scripts).row,
    shots = parse(script?.data).shots;
  const clock = new Map<number, { start: number; text: string }>();
  const problems: string[] = [];
  let time = 0;
  for (const s of Array.isArray(shots) ? shots : []) {
    if (
      !Number.isSafeInteger(s?.shotNumber) ||
      s.shotNumber < 1 ||
      clock.has(s.shotNumber) ||
      !Number.isFinite(s.duration) ||
      s.duration <= 0 ||
      s.duration > 86400
    ) {
      problems.push('请核对镜号和镜头时长。');
      break;
    }
    clock.set(s.shotNumber, { start: time, text: typeof s.dialogue === 'string' ? s.dialogue.trim() : '' });
    time += Math.round(s.duration * 1000);
  }
  const manifest = new Map(rights.rows.map((r) => [r.ref, r]));
  const stamps = new Map<string, unknown>();
  const sources = new Map<string, string>();
  function track(row: AssetRow): MixBed {
    const src = inventorySources(row)[0] || '';
    const { ref, fingerprint } = projectAttachment(id, row.id, 0, src, row.version);
    const r = manifest.get(ref);
    const slot = row.shot_number == null ? { start: 0 } : clock.get(row.shot_number);
    const issue = !slot
      ? '找不到对应镜头'
      : !src
        ? '没有音频'
        : !r
          ? '未登记授权'
          : fingerprint !== r.fingerprint
            ? '需要重新登记'
            : r.state !== 'ok'
              ? stateLabels[r.state]
              : !src.startsWith('/api/serve-file?')
                ? '需先保存到本机'
                : '';
    stamps.set(ref, [ref, fingerprint, row.data, r?.revision, issue]);
    if (!issue) sources.set(ref, src);
    return { ref, start: slot?.start ?? 0, name: r?.name || '未命名音轨', issue };
  }
  const tracks = [...music, ...effects].map(track);
  const active = new Map<number, AssetRow>();
  for (const v of voices) {
    const n = v.shot_number;
    if (n == null || !clock.has(n) || active.has(n)) {
      problems.push('请核对孤立或重复的对白录音。');
      continue;
    }
    active.set(n, v);
  }
  const cues: MixCue[] = [];
  const speech: { ref: string; start: number; shot: number; end: number }[] = [];
  for (const [shot, c] of clock) {
    const v = active.get(shot);
    if (!v) {
      if (c.text) problems.push('镜 ' + shot + ' 缺少配音。');
      continue;
    }
    const t = track(v);
    if (t.issue) {
      problems.push('镜 ' + shot + ' 配音' + t.issue + '。');
      continue;
    }
    const a = parse(v.data),
      offset = a.manual?.offsetMs ?? a.delivery?.offsetMs ?? 0;
    const length = typeof a.durationSec === 'number' ? Math.round(a.durationSec * 1000) : NaN;
    if (
      !Number.isSafeInteger(length) ||
      length > 60000 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= length ||
      !c.text ||
      typeof a.text !== 'string' ||
      a.text.trim() !== c.text
    ) {
      problems.push('请核对镜 ' + shot + ' 的对白版本、时长和入点。');
      continue;
    }
    cues.push({ start: c.start + offset, end: c.start + length });
    // The source WAV already contains its leading silence.
    speech.push({ ref: t.ref, shot, start: c.start, end: c.start + length });
  }
  if (!cues.length) problems.push('请先准备有对白的镜头和已授权配音。');
  if (speech.length > 80 || time > 180000 || speech.some((t) => t.end > 180000))
    problems.push('单次混音支持 3 分钟内、最多 80 句的片段。');
  const source = (ref: string) =>
    digest([script?.id, script?.data, stamps.get(ref), speech.map((s) => stamps.get(s.ref))]);
  const note = notes[0],
    data = parse(note?.data),
    current = parsePlan(data.current),
    previous = parsePlan(data.previous);
  if (notes.length > 1) throw new MixError('存在多份混音记录，请先核对项目。', 409);
  const stale =
    !!current && (current.source !== source(current.ref) || !sources.has(current.ref) || !!problems.length);
  const report = {
    tracks,
    cues,
    problems,
    revision: digest([
      id,
      note?.id,
      note?.data,
      script?.data,
      [...stamps].sort(([a], [b]) => a.localeCompare(b)),
    ]),
    selected: current?.ref || '',
    saved: stale ? null : current?.settings || null,
    stale,
    canUndo: !!data.canUndo,
  };
  return { report, source, sources, speech, current, previous, noteId: note?.id };
}
export type MixSession = Awaited<ReturnType<typeof readMix>>;
export function requireMixInput(ctx: MixSession, ref: string) {
  if (ctx.report.problems.length) throw new MixError(ctx.report.problems[0]);
  const bed = ctx.report.tracks.find((t) => t.ref === ref);
  if (!bed || bed.issue || !ctx.sources.has(ref)) throw new MixError('请检查所选配乐或环境声的素材与授权。');
  return bed;
}
export async function storeMix(
  id: string,
  user: string,
  ctx: MixSession,
  action: 'save' | 'undo',
  ref: string,
  settings: MixSettings | null,
) {
  const driver = getDbDriver();
  if (action === 'undo' && !ctx.report.canUndo) throw new MixError('没有可以撤销的混音。', 409);
  const current = action === 'undo' ? ctx.previous : { ref, source: ctx.source(ref), settings };
  if (action === 'save') requireMixInput(ctx, ref);
  if (action === 'save' && !settings) throw new MixError('参数无效。', 400);
  if (action === 'save' && digest(ctx.current) === digest(current)) return;
  await driver.transaction(async (tx) => {
    const lock = driver.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const owner = await tx.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?' + lock, [id]);
    if (
      !owner ||
      (owner.user_id !== user &&
        !(await tx.get(
          "SELECT 1 FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'" + lock,
          [id, user],
        )))
    )
      throw new MixError('编辑权限已变化。', 403);
    const notes = await listAssetsByType(id, kind, tx);
    if (notes.length > 1 || notes[0]?.id !== ctx.noteId)
      throw new MixError('混音记录已更新，请刷新后重试。', 409);
    await deleteAssetsByType(id, kind, tx);
    await createAsset(
      {
        projectId: id,
        type: kind,
        name: '对白避让',
        data: { current, previous: action === 'save' ? ctx.current : null, canUndo: action === 'save' },
      },
      tx,
    );
  });
}
