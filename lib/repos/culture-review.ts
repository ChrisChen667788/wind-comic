import { createHash } from 'node:crypto';
import { ADDRESS_TERMS_TYPE, LANGUAGE_EDITIONS_TYPE } from '../asset-visibility';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { compareLines, EditionError } from '../language-editions';
import { cleanReview, applyReview, type ReviewPage } from '../culture-review';
import { editionState, matchesWorkingEdition, readBranch } from './editions';
import { listAssetsByType, updateAssetBySelector } from './asset-repo';

const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const denied = () => new EditionError('仅制片人、编辑和审阅者能打开复审队列。', 403);
// Read both membership and the current working scripts in the same transaction.
// Assign to the collaboration row, not the account. A fresh invitation gets a new seat.
export async function reviewState(tx: DbExecutor, id: string, user: string, lock = '') {
  const project = await tx.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?' + lock, [id]);
  if (!project) throw denied();
  const owner = project.user_id === user;
  const members = await tx.query<{ id: string; user_id: string; name: string; role: string }>(
    "SELECT c.id,c.user_id,u.name,c.role FROM project_collaborators c JOIN users u ON u.id=c.user_id WHERE c.project_id=? AND c.role IN ('editor','commenter') ORDER BY c.id" +
      (lock ? ' FOR UPDATE OF c' : ''),
    [id],
  );
  const self = owner ? 'owner' : members.find((m) => m.user_id === user)?.id;
  if (!self) throw denied();
  const people = [{ seat: 'owner', name: '制片人' }, ...members.map((m) => ({ seat: m.id, name: m.name }))];
  const { rows, current, revision, scripts } = await editionState(id, project.user_id, tx, lock);
  // A glossary change needs producer signoff for that language only.
  const terms = (await listAssetsByType(id, ADDRESS_TERMS_TYPE, tx))
    .map((r) => [r.name, r.data] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  const page: ReviewPage = {
    owner,
    self,
    revision: hash([revision, members, terms]),
    people: owner ? people : [],
    entries: [],
  };
  const active = rows.flatMap((r) => {
    const branch = readBranch(rows, r.name);
    if (!branch.active) return [];
    const item = branch.items.find((v) => v.id === branch.active);
    if (!item?.finalized) throw new EditionError('请先核对当前制作定稿。');
    const lines = compareLines(item.saved, current, item.legacy);
    const outdated =
      !lines.length || lines.some((l) => l.issue) || !matchesWorkingEdition(scripts, branch.lang, item.saved, current);
    // Delivery uses this same list. A stable ID may point to a new shot number after an edit.
    const byKey = new Map(lines.map((l) => [l.key, l]));
    const ordered = !outdated && current
      ? current.pairs.map(({ key, shot }) => ({ ...byKey.get(key)!, shot }))
      : lines;
    const moved = ordered.some((row, index) => row.key !== lines[index].key || row.shot !== lines[index].shot);
    const record = cleanReview(item.review);
    const related = terms.filter(([lang]) => lang === branch.lang);
    const stamp = hash([id, branch.lang, item.id, item.saved, current, record.items, ...related]);
    // Old approvals made against a different display order need fresh confirmation.
    const reviewStamp = moved ? hash([stamp, 'production-order']) : stamp;
    const ready =
      !outdated &&
      record.approval === reviewStamp &&
      !!record.items.length &&
      record.items.every((x) => x.verdict === 'pass' && people.some((p) => p.seat === x.assignee));
    const items = record.items.filter((x) => owner || x.assignee === self);
    if (!owner && (outdated || !items.length)) return [];
    const keys = new Set(items.map((x) => x.key));
    const entry = {
      id: item.id,
      lang: branch.lang,
      ready,
      outdated,
      items,
      lines: ordered
        .filter((l) => owner || keys.has(l.key))
        .map(({ key, shot, field, source, target }) => ({ key, shot, field, source, target })),
    };
    page.entries.push(entry);
    return [{ entry, branch, item, record, stamp: reviewStamp }];
  });
  return { page, active };
}

export async function cultureQueue(id: string, user: string, change?: Record<string, unknown>) {
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const lock = change && db.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const { page, active } = await reviewState(tx, id, user, lock);
    if (!change) return page;
    const selected = active.find((a) => a.item.id === change.edition);
    if (!selected) throw new EditionError('当前译稿未指派或已撤换，请刷新复审队列。');
    const { item, entry, record, stamp, branch } = selected;
    item.review = applyReview(page, entry, record, change, stamp);
    if (Buffer.byteLength(JSON.stringify(branch)) > 4 * 1024 * 1024)
      throw new EditionError('此语言的记录太大，已保留原数据。', 413);
    await updateAssetBySelector(
      id,
      { type: LANGUAGE_EDITIONS_TYPE, name: branch.lang },
      { data: branch, bumpVersion: true },
      tx,
    );
    return (await reviewState(tx, id, user)).page;
  });
}
