import { breakDown, type Breakdown, type LockedIntent } from './script-intent';

type Draft = Extract<Breakdown, { ok: true }>;
export function speakerGroups(draft: Draft) {
  const groups = new Map<string, Draft['shots']>();
  for (const shot of draft.shots) {
    const name = shot.characters[0];
    if (!shot.dialogue || !name || name === '旁白') continue;
    const lines = groups.get(name) || [];
    lines.push(shot);
    groups.set(name, lines);
  }
  return groups;
}

const familiarPrefixes = new Set(['小', '老', '阿']);
const honorifics = new Set(['叔', '叔叔', '阿姨', '哥', '姐', '老师', '先生', '女士', '总', '师傅', '医生']);
function addressedSurname(label: string) {
  const [first, ...rest] = Array.from(label);
  if (rest.length === 1 && familiarPrefixes.has(first) && /^\p{Script=Han}$/u.test(rest[0])) return rest[0];
  if (honorifics.has(rest.join('')) && /^\p{Script=Han}$/u.test(first)) return first;
  return '';
}

// These are hints for sorting the cast list, never identity matches.
export function speakerHint(from: string, to: string) {
  const simple = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[ ·._’'-]/gu, '');
  const a = simple(from),
    b = simple(to);
  if (a === b) return '写法相近';
  if (!a || !b || honorifics.has(a) || honorifics.has(b)) return '';
  if (Math.min([...a].length, [...b].length) >= 2 && (a.includes(b) || b.includes(a))) return '可能是别名';
  const left = addressedSurname(a);
  const right = addressedSurname(b);
  const related = left && right ? left === right : (left && b.startsWith(left)) || (right && a.startsWith(right));
  return related ? '可能是称谓' : '';
}

type Review = { ok: true; text: string; count: number; merge: boolean } | { ok: false; reason: string };
/** Change only selected speaker prefixes. Reparse before offering the edit to the author. */
export function reviewSpeakers(
  text: string,
  mode: LockedIntent,
  from: string,
  to: string,
  lines: number[],
): Review {
  const name = to.trim();
  if (!name || name === from || name === '旁白' || !/^[\p{L}·][\p{L}\p{N}· ._’'-]{0,39}$/u.test(name))
    return { ok: false, reason: '请填写另一位有效角色名，不含冒号、换行或旁白。' };
  const original = breakDown(text, mode);
  if (!original.ok) return original;
  const groups = speakerGroups(original);
  const valid = new Set(groups.get(from)?.map((s) => s.line));
  const selected = new Set(lines);
  if (!selected.size || selected.size !== lines.length || lines.some((n) => !valid.has(n)))
    return { ok: false, reason: '请重新核对要改动的台词。' };
  const source = text.trim();
  const offset = text.length - text.trimStart().length;
  const chunks = source.split(/(\r\n?|\n)/);
  for (const line of selected) {
    const i = 2 * (line - 1);
    const before = chunks[i];
    const start = before.length - before.trimStart().length;
    if (before.slice(start, start + from.length) !== from)
      return { ok: false, reason: '发言位置已变化，请重新核对。' };
    chunks[i] = before.slice(0, start) + name + before.slice(start + from.length);
  }
  const next = text.slice(0, offset) + chunks.join('') + text.slice(offset + source.length);
  const after = breakDown(next, mode);
  if (!after.ok) return after;
  if (
    after.shots.length !== original.shots.length ||
    original.shots.some((s, i) => {
      const updated = after.shots[i];
      return (
        s.dialogue !== updated.dialogue ||
        s.scene !== updated.scene ||
        s.line !== updated.line ||
        updated.characters[0] !== (selected.has(s.line) ? name : s.characters[0])
      );
    })
  )
    return { ok: false, reason: '这个名字会改变分镜或被识别成场景、动作，请换一个名字。' };
  return { ok: true, text: next, count: selected.size, merge: groups.has(name) };
}
