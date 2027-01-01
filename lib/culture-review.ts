import { EditionError, type ReviewLine } from './language-editions';
export const cultureKinds = {
  idiom: '俚语与表达',
  unit: '计量与货币',
  wardrobe: '服装与形象',
  region: '地域禁忌',
};
export type Category = keyof typeof cultureKinds;
export type Assignment = {
  key: string;
  category: Category;
  assignee: string;
  question: string;
  verdict: 'open' | 'pass' | 'change';
  comment: string;
};
export type ReviewRecord = { items: Assignment[]; approval: string | null };
export type ReviewPerson = { seat: string; name: string };
export type ReviewPage = {
  owner: boolean;
  self: string;
  people: ReviewPerson[];
  revision: string;
  entries: Array<{
    lang: string;
    id: string;
    ready: boolean;
    outdated: boolean;
    lines: Pick<ReviewLine, 'key' | 'shot' | 'field' | 'source' | 'target'>[];
    items: Assignment[];
  }>;
};
const valid = (s: unknown, n = 280): s is string =>
  typeof s === 'string' && s.length <= n && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s);
const known = (kind: unknown): kind is Category =>
  typeof kind === 'string' && Object.hasOwn(cultureKinds, kind);
const invalid = () => new EditionError('请检查复审条目、指派人和说明。', 400);
export const cleanReview = (value: ReviewRecord | undefined): ReviewRecord => {
  if (value === undefined) return { items: [], approval: null };
  const seen = new Set<string>();
  if (
    !value ||
    !Array.isArray(value.items) ||
    value.items.length > 500 ||
    !(
      value.approval === null ||
      (typeof value.approval === 'string' && /^[0-9a-f]{64}$/.test(value.approval))
    )
  )
    throw invalid();
  const items = value.items.map((r) => {
    if (
      !r ||
      !valid(r.key, 500) ||
      !known(r.category) ||
      !valid(r.assignee, 250) ||
      !valid(r.comment) ||
      !valid(r.question) ||
      !['open', 'pass', 'change'].includes(r.verdict)
    )
      throw invalid();
    const key = JSON.stringify([r.key, r.category]);
    if (seen.has(key)) throw invalid();
    seen.add(key);
    return {
      key: r.key,
      category: r.category,
      assignee: r.assignee,
      question: r.question,
      comment: r.comment,
      verdict: r.verdict,
    };
  });
  return { items, approval: value.approval };
};

export function applyReview(
  page: ReviewPage,
  entry: ReviewPage['entries'][number],
  record: ReviewRecord,
  body: Record<string, unknown>,
  stamp: string,
) {
  if (page.revision !== body.revision || entry.outdated)
    throw new EditionError('译稿、源稿、成员或复审进度已变化，请重新读取。');
  const items = record.items.slice();
  if (body.action === 'approve') {
    if (!page.owner) throw new EditionError('请由项目所有者确认。', 403);
    if (
      !items.length ||
      items.some((x) => x.verdict !== 'pass' || !page.people.some((p) => p.seat === x.assignee))
    )
      throw new EditionError('请至少登记一条复审，逐项通过后再确认全稿。');
    return { items, approval: stamp };
  }
  if (!known(body.category) || !valid(body.key, 500) || !entry.lines.some((l) => l.key === body.key))
    throw invalid();
  const index = items.findIndex((x) => x.key === body.key && x.category === body.category);
  const old = items[index];
  if (body.action === 'assign') {
    if (!page.owner) throw new EditionError('请由项目所有者指派。', 403);
    if (
      !valid(body.assignee, 250) ||
      !page.people.some((p) => p.seat === body.assignee) ||
      !valid(body.question) ||
      !body.question.trim()
    )
      throw invalid();
    if (!old && items.length >= 500) throw new EditionError('本稿已达到 500 条复审上限。', 413);
    const next: Assignment = {
      key: body.key,
      category: body.category,
      assignee: body.assignee,
      question: body.question.trim(),
      verdict: 'open',
      comment: '',
    };
    if (old) items[index] = next;
    else items.push(next);
  } else if (body.action === 'resolve') {
    if (!old || old.assignee !== page.self) throw new EditionError('只有当前指派人能填写结论。', 403);
    if (
      !valid(body.comment) ||
      !body.comment.trim() ||
      !(body.verdict === 'pass' || body.verdict === 'change')
    )
      throw invalid();
    items[index] = { ...old, verdict: body.verdict, comment: body.comment.trim() };
  } else throw invalid();
  return { items, approval: null };
}
