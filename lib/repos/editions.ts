import { LANGUAGE_EDITIONS_TYPE } from '../asset-visibility';
import { createHash } from 'node:crypto';
import { nanoid } from 'nanoid';
import { getDbDriver, type DbExecutor } from '@/lib/db-driver';
import { createAsset, listAssetsByType, updateAssetBySelector, type AssetRow } from '@/lib/repos/asset-repo';
import { pickScriptAsset, localizedLangOf } from '@/lib/script-asset';
import {
  snapshot,
  reviseTranslation,
  type TranslationRevision,
  compareLines,
  applyLines,
  EditionError,
  type History,
  type Snapshot,
  type ScriptText,
} from '@/lib/language-editions';

const type = LANGUAGE_EDITIONS_TYPE;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type RecordEntry = {
  review?: import('../culture-review').ReviewRecord;
  id: string;
  parent: string | null;
  created: string;
  source: string;
  legacy: boolean;
  saved: Snapshot;
  finalized: string | null;
};
type Branch = { lang: string; active: string | null; items: RecordEntry[] };
function parse(data: string | null | undefined) {
  try {
    return JSON.parse(data || 'null');
  } catch {
    return null;
  }
}
export function readBranch(rows: AssetRow[], lang: string): Branch {
  const matches = rows.filter((r) => r.name === lang);
  if (!matches.length) return { lang, active: null, items: [] };
  const value = parse(matches[0].data);
  if (matches.length !== 1 || value?.lang !== lang || !Array.isArray(value.items))
    throw new EditionError('译稿记录异常，已保留原数据。');
  return value;
}

export async function editionState(id: string, user: string, tx: DbExecutor, lock = '') {
  const project = await tx.get<{ script_data: string | null }>(
    'SELECT script_data FROM projects WHERE id=? AND user_id=?' + lock,
    [id, user],
  );
  if (!project) throw new EditionError('仅项目所有者可管理译稿。', 403);
  if (lock)
    await tx.query(
      "SELECT id FROM project_assets WHERE project_id=? AND type IN ('script',?) ORDER BY id FOR UPDATE",
      [id, type],
    );
  const scripts = await listAssetsByType(id, 'script', tx);
  const rows = await listAssetsByType(id, type, tx);
  const primary = pickScriptAsset(scripts).row;
  const master = parse(primary ? primary.data : project.script_data);
  let current: Snapshot | null = null;
  try {
    current = snapshot(master);
  } catch (e) {
    if (!(e instanceof EditionError)) throw e;
  }
  const revision = hash([
    id,
    master,
    ...[...rows, ...scripts].map((r) => [r.id, r.data]).sort(([a], [b]) => a.localeCompare(b)),
  ]);
  return { master, revision, rows, scripts, current, primary };
}
// Compare the working copy in production order while keeping the saved version immutable.
export function matchesWorkingEdition(
  scripts: AssetRow[], lang: string, saved: Snapshot, current: Snapshot | null,
) {
  const work = scripts.filter((r) => localizedLangOf(r.name) === lang);
  if (work.length !== 1 || !current) return false;
  try {
    const actual = snapshot(JSON.parse(work[0].data || 'null'));
    const targets = new Map(saved.pairs.map((l) => [l.key, l.target]));
    return (
      actual.ids.length === current.ids.length &&
      actual.ids.every((id, i) => id === current.ids[i]) &&
      actual.pairs.length === saved.pairs.length &&
      actual.pairs.length === current.pairs.length &&
      actual.pairs.every((line, i) => {
        const source = current.pairs[i];
        return line.key === source.key && line.shot === source.shot && targets.get(line.key) === line.source;
      })
    );
  } catch {
    return false;
  }
}

export async function readEditions(id: string, user: string): Promise<History> {
  const { rows, scripts, current, revision } = await editionState(id, user, getDbDriver());
  return {
    draftScope: hash(['translation-tab', user, id]),
    masterAvailable: !!current,
    revision,
    editions: rows.flatMap((r) => {
      const branch = readBranch(rows, r.name);
      // A locked append defines version order even if clocks tie or move backwards.
      return branch.items
        .slice()
        .reverse()
        .map(({ saved, review: _review, ...item }) => ({
          ...item,
          lang: branch.lang,
          active: branch.active === item.id,
          needsSync: branch.active === item.id && !matchesWorkingEdition(scripts, branch.lang, saved, current),
          lines: compareLines(saved, current, item.legacy),
        }));
    }),
  };
}

type Action =
  | { kind: 'generate'; original: ScriptText; translated: ScriptText; apply: boolean }
  | { kind: 'revise'; revision: string; edition: string; change: TranslationRevision }
  | { kind: 'finalize'; revision: string; edition: string };
export async function saveEdition(id: string, user: string, lang: string, action: Action) {
  const driver = getDbDriver();
  return driver.transaction(async (tx) => {
    const { master, current, revision, rows, scripts, primary } = await editionState(
      id,
      user,
      tx,
      driver.dialect === 'postgres' ? ' FOR UPDATE' : '',
    );
    if (!current) throw new EditionError('找不到结构完整的源稿，请先检查镜号和文字。');
    const branch = readBranch(rows, lang);
    const scriptName = 'script-' + lang;
    const matches = scripts.filter((r) => localizedLangOf(r.name) === lang);
    if (matches.length > 1) throw new EditionError('同一语言有多份工作稿，请先核对。');
    const now = new Date().toISOString();
    let entry: RecordEntry;
    let publish = false;
    if (action.kind === 'generate') {
      if (hash(action.original) !== hash(master))
        throw new EditionError('翻译期间源稿有变，本次结果未套用。');
      if (action.apply && branch.active)
        throw new EditionError('已有定稿，请先保存新译稿，再在历史中确认替换。');
      const saved = snapshot(master, action.translated);
      if (!saved.pairs.length) throw new EditionError('剧本没有可译制的文案。', 422);
      if (!branch.items.length && matches.length) {
        const previous = snapshot(parse(matches[0].data));
        for (const pair of previous.pairs) {
          pair.target = pair.source;
          pair.source = '';
        }
        branch.items.push({
          id: nanoid(),
          parent: null,
          created: matches[0].updated_at,
          source: '',
          legacy: true,
          saved: previous,
          finalized: null,
        });
      }
      entry = {
        id: nanoid(),
        parent: branch.items.at(-1)?.id ?? null,
        created: now,
        source: hash(current),
        saved,
        legacy: false,
        finalized: null,
      };
      branch.items.push(entry);
      publish = !branch.active;
      if (action.apply) {
        if (!primary) await createAsset({ projectId: id, type: 'script', name: 'script', data: master }, tx);
        if (!scripts.some((r) => r.name === 'script-original'))
          await createAsset({ projectId: id, type: 'script', name: 'script-original', data: master }, tx);
        await tx.run('UPDATE projects SET script_data=?,updated_at=? WHERE id=? AND user_id=?', [
          JSON.stringify(applyLines(master, saved)),
          now,
          id,
          user,
        ]);
      }
    } else {
      if (revision !== action.revision) throw new EditionError('项目或定稿状态已变化，请刷新核对。');
      const found = branch.items.find((v) => v.id === action.edition);
      if (!found || found.legacy) throw new EditionError('此版本没有可核对的源稿。');
      if (action.kind === 'revise') {
        const saved = reviseTranslation(found.saved, current, action.change);
        const source = hash({ ...saved, pairs: saved.pairs.map((l) => ({ ...l, target: '' })) });
        entry = {
          id: nanoid(),
          parent: found.id,
          created: now,
          source,
          saved,
          legacy: false,
          finalized: null,
        };
        branch.items.push(entry);
        // A reviewer's working revision must not change the shared script until approved.
      } else {
        entry = found;
        if (branch.active !== entry.id) delete entry.review;
        entry.finalized ??= now;
        branch.active = entry.id;
        publish = true;
      }
    }
    if (Buffer.byteLength(JSON.stringify(branch)) > 4 * 1024 * 1024)
      throw new EditionError('此语言的版本记录太大，已保留旧稿。', 413);
    if (publish) {
      const data = applyLines(master, entry.saved);
      if (matches.length)
        await updateAssetBySelector(
          id,
          { type: 'script', name: matches[0].name },
          { data, bumpVersion: true },
          tx,
        );
      else await createAsset({ projectId: id, type: 'script', name: scriptName, data }, tx);
    }
    if (rows.some((r) => r.name === lang))
      await updateAssetBySelector(id, { type, name: lang }, { data: branch, bumpVersion: true }, tx);
    else await createAsset({ projectId: id, type, name: lang, data: branch }, tx);
    return { edition: entry.id, selected: publish };
  });
}
