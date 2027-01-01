export type InboxHandler = { id: string; name: string; group: string };
export type InboxItem = {
  id: string;
  projectId: string;
  title: string;
  episode: number | null;
  shots: number[];
  kind: 'failed' | 'review';
  reason?: string;
  stage: string;
  updated: string;
  version: string;
  read: boolean;
  handler: string;
  revision: number;
  choices: InboxHandler[];
};
export type InboxChange = Pick<InboxItem, 'id' | 'projectId' | 'version' | 'read' | 'handler' | 'revision'>;
export type InboxGroup = 'episode' | 'shot' | 'stage' | 'handler';

export function validInboxChange(x: unknown): x is InboxChange {
  if (!x || typeof x !== 'object') return false;
  const v = x as InboxChange;
  return (
    typeof v.read === 'boolean' &&
    Number.isSafeInteger(v.revision) &&
    v.revision >= 0 &&
    [v.id, v.projectId, v.version].every((s) => typeof s === 'string' && s.length > 0 && s.length <= 180) &&
    typeof v.handler === 'string' &&
    v.handler.length <= 180
  );
}

export function inboxGroups(items: InboxItem[], by: InboxGroup) {
  const groups = new Map<string, { key: string; label: string; items: InboxItem[] }>();
  for (const item of items) {
    const handler = item.choices.find((x) => x.id === item.handler);
    const title = item.title + (item.episode ? ' · 第 ' + item.episode + ' 集' : '');
    const add = (key: string, label: string) => {
      if (!groups.has(key)) groups.set(key, { key, label, items: [] });
      groups.get(key)!.items.push(item);
    };
    if (by === 'stage') add(item.stage, item.stage);
    else if (by === 'handler') add(handler?.group ?? '', handler?.name || '未指定');
    else if (by === 'episode') add(item.projectId, title);
    else if (!item.shots.length) add(item.projectId + '/all', title + ' · 全片');
    else for (const n of item.shots) add(item.projectId + '/' + n, title + ' · 镜头 ' + n);
  }
  return [...groups.values()];
}
