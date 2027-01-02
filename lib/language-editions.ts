/** Only the fields a translator can change belong to an edition. Never copy provider
 * responses, visual prompts, credentials, or media references into the history. */
const top = ['title', 'logline'] as const;
const spoken = ['dialogue', 'narration', 'subtext', 'caption', 'captionText', 'onScreenText'] as const;
export const lineNames = {
  title: '片名',
  logline: '梗概',
  dialogue: '对白',
  narration: '旁白',
  subtext: '潜台词',
  caption: '字幕',
  captionText: '字幕',
  onScreenText: '画面文字',
};
type Field = keyof typeof lineNames;
type Shot = { shotId?: string; shotNumber: number } & Partial<Record<Field, string>>;
export type ScriptText = { shots: Shot[]; title?: string; logline?: string };
export type Pair = { key: string; shot: number | null; field: Field; source: string; target: string };
export type Snapshot = { ids: string[]; pairs: Pair[] };
export type ReviewLine = Pair & { current: string; issue: string; movedTo?: number; currentIndex?: number };
export type Edition = {
  id: string;
  lang: string;
  parent: string | null;
  created: string;
  source: string;
  finalized: string | null;
  active: boolean;
  needsSync?: boolean;
  legacy: boolean;
  lines: ReviewLine[];
};
export type History = { draftScope?: string; revision: string; editions: Edition[]; masterAvailable: boolean };
export class EditionError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}
const invalid = () => new EditionError('请核对镜号、镜头标识和译文结构。', 422);
function id(s: Shot) {
  if (
    !s ||
    !Number.isSafeInteger(s.shotNumber) ||
    s.shotNumber <= 0 ||
    (s.shotId != null && typeof s.shotId !== 'string')
  )
    throw invalid();
  return s.shotId?.trim() ? 's:' + s.shotId.trim() : 'n:' + s.shotNumber;
}
function text(v: unknown) {
  if (v == null) return '';
  if (typeof v !== 'string') throw invalid();
  return v;
}
export function snapshot(source: ScriptText, translation?: ScriptText): Snapshot {
  if (
    !Array.isArray(source?.shots) ||
    !source.shots.length ||
    (translation !== undefined &&
      (!Array.isArray(translation?.shots) || source.shots.length !== translation.shots.length))
  )
    throw invalid();
  const ids = source.shots.map(id),
    pairs: Pair[] = [];
  if (new Set(ids).size !== ids.length || new Set(source.shots.map((s) => s.shotNumber)).size !== ids.length)
    throw invalid();
  function add(prefix: string, shot: number | null, field: Field, a: unknown, b: unknown) {
    const original = text(a),
      translated = text(b);
    if (!original.trim() && !translated.trim()) return;
    if (!original.trim() || (translation !== undefined && !translated.trim())) throw invalid();
    pairs.push({ key: prefix + '/' + field, shot, field, source: original, target: translated });
  }
  for (const field of top) add('film', null, field, source[field], translation?.[field]);
  source.shots.forEach((s, i) => {
    const t = translation?.shots[i];
    if (translation !== undefined && (!t || t.shotNumber !== s.shotNumber || id(t) !== ids[i]))
      throw invalid();
    for (const field of spoken) add(ids[i], s.shotNumber, field, s[field], t?.[field]);
  });
  return { ids, pairs };
}
export function compareLines(saved: Snapshot, now: Snapshot | null, legacy = false): ReviewLine[] {
  const current = new Map(now?.pairs.map((l) => [l.key, l]));
  const changedLayout =
    now && (saved.ids.length !== now.ids.length || saved.ids.some((v, i) => now.ids[i] !== v));
  // The saved order belongs to the edition. Context follows the live script, including silent shots.
  const positions = new Map(now?.ids.map((id, i) => [id, i]));
  function location(pair?: Pair) {
    if (!pair || legacy || pair.shot === null) return {};
    const currentIndex = positions.get(pair.key.slice(0, pair.key.lastIndexOf('/')));
    return currentIndex === undefined ? {} : { currentIndex };
  }
  const out = saved.pairs.map((line) => {
    const next = current.get(line.key);
    current.delete(line.key);
    const uncertain = changedLayout && line.key.startsWith('n:');
    return {
      ...line,
      ...location(next),
      ...(!legacy && line.key.startsWith('s:') && next?.shot != null && next.shot !== line.shot
        ? { movedTo: next.shot }
        : {}),
      current: next?.source ?? '',
      issue: legacy
        ? '缺少源稿记录'
        : !now
          ? '源稿不可用'
          : uncertain
            ? '旧镜号需确认'
            : !next
              ? '原句已移除'
              : next.source !== line.source
                ? '原句有改动'
                : '',
    };
  });
  if (!legacy)
    for (const next of current.values())
      out.push({
        ...next,
        ...location(next),
        current: next.source,
        source: '',
        target: '',
        issue: '新增原句',
      });
  return out;
}
export function translationNeighbor(line: ReviewLine, lines: ReviewLine[], delta: -1 | 1) {
  if (line.currentIndex === undefined) return;
  const index = line.currentIndex + delta;
  const neighbors = lines.filter((l) => l.currentIndex === index);
  const pair = neighbors.find((l) => l.field === line.field) ?? neighbors[0];
  if (!pair) return;
  return {
    shot: pair.movedTo ?? pair.shot,
    field: pair.field,
    source: pair.current,
    target: pair.issue ? '' : pair.target,
    issue: pair.issue,
  };
}

export function applyLines(script: ScriptText, saved: Snapshot) {
  const now = snapshot(script);
  if (compareLines(saved, now).some((l) => l.issue))
    throw new EditionError('源稿已变化，请先核对待复审的原句。');
  const targets = new Map(saved.pairs.map((l) => [l.key, l.target]));
  const result = { ...script, shots: script.shots.map((s) => ({ ...s })) };
  for (const field of top) if (targets.has('film/' + field)) result[field] = targets.get('film/' + field);
  result.shots.forEach((s, i) => {
    for (const field of spoken) {
      const t = targets.get(now.ids[i] + '/' + field);
      if (t !== undefined) s[field] = t;
    }
  });
  return result;
}

export type TranslationRevision = { key: string; segments: string[]; source: string };
/** Manual edits stay with the field key even when adjacent shots move. */
export function reviseTranslation(saved: Snapshot, current: Snapshot, change: TranslationRevision): Snapshot {
  if (
    !change ||
    typeof change.key !== 'string' ||
    typeof change.source !== 'string' ||
    !Array.isArray(change.segments) ||
    change.segments.length === 0 ||
    change.segments.length > 12 ||
    !change.segments.every(
      (v: unknown) =>
        typeof v === 'string' && !!v.trim() && v.length <= 4096 && !/[\u0000-\u001F\u007F]/.test(v),
    )
  )
    throw new EditionError('每句请保留 1 至 12 条非空译文，每条最多 4096 个字符。', 400);
  const existing = saved.pairs.find((l) => l.key === change.key);
  const live = current.pairs.find((l) => l.key === change.key);
  const uncertain =
    change.key.startsWith('n:') &&
    (saved.ids.length !== current.ids.length || saved.ids.some((id, i) => current.ids[i] !== id));
  if (!existing || !live || live.source !== change.source || uncertain)
    throw new EditionError('原句或镜头对应关系已变化，请刷新核对。');
  const target = change.segments.map((s) => s.trim()).join('\n');
  if (existing.source === live.source && existing.target === target)
    throw new EditionError('译句没有变化。', 400);
  return {
    ids: [...saved.ids],
    pairs: saved.pairs.map((l) => (l.key === existing.key ? { ...l, source: live.source, target } : l)),
  };
}
