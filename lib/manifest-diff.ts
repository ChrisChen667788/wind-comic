import {
  maxManifestBytes,
  previewManifest,
  type ManifestRow,
  type ProjectManifest,
} from './portable-manifest';

export class ManifestProblem extends Error {}
export async function readManifest(file: File): Promise<ProjectManifest> {
  if (file.size > maxManifestBytes) throw new ManifestProblem('文件超过 4 MiB，未读取。');
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new ManifestProblem('无法读取 JSON 清单。');
  }
  return checked(data);
}
function checked(data: unknown): ProjectManifest {
  const parsed = previewManifest(data);
  if (parsed.status === 'unsupported') throw new ManifestProblem('清单版本暂不支持，请保留原件。');
  if (parsed.status !== 'supported') throw new ManifestProblem('清单内容不符合格式，请重新导出。');
  return data as ProjectManifest;
}
const flags = [
  'added',
  'removed',
  'changed',
  'moved',
  'retyped',
  'references',
  'order',
  'availability',
  'unknown',
  'same',
  'noFiles',
] as const;
export type DiffFlag = (typeof flags)[number];

function summary(row: ManifestRow, index: number) {
  return {
    row: index + 1,
    kind: row.kind,
    shot: row.shot,
    files: row.files.length,
    verified: row.files.filter((f) => f.state === 'ready').length,
  };
}
type Summary = ReturnType<typeof summary>;
export type DiffRow = { before: Summary | null; after: Summary | null; flags: DiffFlag[] };

function compareFiles(before: ManifestRow, after: ManifestRow): DiffFlag[] {
  const a = before.files,
    b = after.files;
  if (!a.length && !b.length) return ['noFiles'];
  const changes: DiffFlag[] = [];
  if (a.length !== b.length) changes.push('references');
  const complete = a.every((f) => f.state === 'ready') && b.every((f) => f.state === 'ready');
  if (!complete) {
    changes.push('unknown');
    if (a.some((f, i) => b[i] && f.state !== b[i].state)) changes.push('availability');
  }
  // Compare known content as a multiset, preserving duplicate attachments. An
  // inserted attachment must not make all subsequent slots look regenerated.
  const hashes = (row: ManifestRow) =>
    row.files.flatMap((f) => (f.state === 'ready' ? [f.sha256 + ':' + f.bytes] : []));
  const left = hashes(before),
    right = hashes(after);
  const available = new Map<string, number>();
  for (const key of left) available.set(key, (available.get(key) ?? 0) + 1);
  let common = 0;
  for (const key of right) {
    const count = available.get(key);
    if (count) {
      available.set(key, count - 1);
      common++;
    }
  }
  // A missing digest can explain a difference. Only claim a replacement
  // when the known difference cannot be accounted for by unverified slots.
  if (left.length + right.length - common > Math.max(a.length, b.length)) changes.push('changed');
  else if (complete && left.length === right.length) {
    changes.push(left.every((h, i) => h === right[i]) ? 'same' : 'order');
  }
  return changes;
}

export function compareManifests(previous: unknown, current: unknown) {
  const old = checked(previous),
    next = checked(current);
  const legacy = old.version === 1 || next.version === 1;
  if (old.version === 2 && next.version === 2 && old.scope !== next.scope)
    throw new ManifestProblem('两份清单的项目或签名环境不同，请使用同一工作室里同一项目的清单。');
  const prior = new Map(old.assets.map((row, index) => [row.asset, { row, index }]));
  if (legacy && old.assets.length && next.assets.length && !next.assets.some((r) => prior.has(r.asset)))
    throw new ManifestProblem('旧清单没有可核对的共同素材，请确认两份清单来自同一个项目。');
  const rows: DiffRow[] = [];
  const counts = Object.fromEntries(flags.map((f) => [f, 0])) as Record<DiffFlag, number>;
  function add(before: Summary | null, after: Summary | null, marks: DiffFlag[]) {
    for (const flag of marks) counts[flag]++;
    rows.push({ before, after, flags: marks });
  }
  for (const [index, row] of next.assets.entries()) {
    const match = prior.get(row.asset);
    const after = summary(row, index);
    if (!match) {
      add(null, after, after.verified < after.files ? ['added', 'unknown'] : ['added']);
      continue;
    }
    prior.delete(row.asset);
    const marks = compareFiles(match.row, row);
    if (row.shot !== match.row.shot) marks.push('moved');
    if (row.kind !== match.row.kind) marks.push('retyped');
    add(summary(match.row, match.index), after, marks);
  }
  for (const { row, index } of prior.values()) add(summary(row, index), null, ['removed']);
  let captions = null;
  if (old.version === 2 && next.version === 2 && old.captions && next.captions) {
    captions = {
      before: old.captions.count,
      after: next.captions.count,
      textChanged: old.captions.text !== next.captions.text,
      timingChanged: old.captions.timing !== next.captions.timing,
    };
  }
  return { format: 'wind-comic/manifest-diff', version: 1, legacy, counts, captions, rows };
}
export type ManifestReport = ReturnType<typeof compareManifests>;
