export type SearchHit = {
  kind: 'project' | 'character' | 'shot' | 'task';
  label: string;
  context: string;
  href: string;
};
export type SearchPage = { items: SearchHit[]; next: number | null; limited: boolean };
export const shortcuts = [
  ['我的项目', '/dashboard/projects', 'projects'],
  ['新建项目', '/dashboard/create', 'create'],
  ['资产库', '/dashboard/assets', 'assets'],
  ['角色库', '/dashboard/characters', 'characters'],
  ['任务队列', '/dashboard/jobs', 'jobs'],
] as const;
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export function matchQuery(query: string) {
  const words = normalize(query).split(' ');
  return (...fields: unknown[]) => {
    const text = normalize(fields.filter((v) => typeof v === 'string' || typeof v === 'number').join(' '));
    return words.every((w) => text.includes(w));
  };
}
