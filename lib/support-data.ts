export const groups = {
  version: '应用版本、运行时大版本与数据库类型',
  counts: '账号、项目、素材和任务总数',
  codes: '近 24 小时 HTTP 状态码分布',
  events: '最近 20 次调用的类别、结果和耗时区间',
} as const;
export type Group = keyof typeof groups;
export const categories = ['image', 'video', 'speech', 'text', 'other'] as const;
export const times = ['under1s', '1to10s', '10to60s', 'over60s', 'unknown'] as const;
type Row = { category: (typeof categories)[number]; ok: boolean; elapsed: (typeof times)[number] };
export type SupportData = {
  version?: { app: string; node: number; database: 'sqlite' | 'postgres' };
  counts?: { users: number; projects: number; assets: number; jobs: number };
  codes?: { status: number | null; count: number }[];
  events?: Row[];
};
export function validGroups(input: unknown): input is Group[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.length <= 4 &&
    new Set(input).size === input.length &&
    input.every((k) => typeof k === 'string' && Object.hasOwn(groups, k))
  );
}
function must(value: unknown): asserts value {
  if (!value) throw Error('invalid_diagnostics');
}
function count(n: number) {
  must(Number.isSafeInteger(n) && n >= 0);
  return n;
}
// Reconstruct on both sides. Do not pass raw objects through to a download,
// even when a later server version supplies additional fields.
export function cleanSupportData(input: SupportData, selected: Group[]): SupportData {
  must(validGroups(selected));
  const out: SupportData = {};
  if (selected.includes('version')) {
    const v = input.version;
    must(
      v &&
        typeof v.app === 'string' &&
        /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v.app) &&
        ['sqlite', 'postgres'].includes(v.database) &&
        v.node <= 999,
    );
    out.version = { app: v.app, node: count(v.node), database: v.database };
  }
  if (selected.includes('counts')) {
    const c = input.counts;
    must(c);
    out.counts = {
      users: count(c.users),
      projects: count(c.projects),
      assets: count(c.assets),
      jobs: count(c.jobs),
    };
  }
  if (selected.includes('codes')) {
    must(Array.isArray(input.codes) && input.codes.length <= 501);
    out.codes = input.codes.map((r) => {
      must(r.status === null || (Number.isInteger(r.status) && r.status >= 100 && r.status <= 599));
      return { status: r.status, count: count(r.count) };
    });
  }
  if (selected.includes('events')) {
    must(Array.isArray(input.events) && input.events.length <= 20);
    out.events = input.events.map((row) => {
      must(categories.includes(row.category) && typeof row.ok === 'boolean' && times.includes(row.elapsed));
      return { category: row.category, ok: row.ok, elapsed: row.elapsed };
    });
  }
  return out;
}
