export const channels = { feed: '信息流', cinema: '影院', screen: '大屏', store: '电商详情' } as const;
export const versionLanguages = {
  zh: '中文',
  en: '英文',
  ja: '日文',
  ko: '韩文',
  ru: '俄文',
  fr: '法文',
  es: '西班牙文',
  de: '德文',
  pt: '葡萄牙文',
} as const;
export const shapes = ['9:16', '16:9', '1:1', '4:5', '3:4', '4:3'] as const;
export type ClientTarget = {
  market: string;
  channel: keyof typeof channels;
  language: keyof typeof versionLanguages;
  aspect: (typeof shapes)[number];
  limit: number;
};
export type ClientFilm = {
  digest: string;
  stamp: string;
  width: number;
  height: number;
  milliseconds: number;
  kitRevision: number;
};
export type Decision = 'submit' | 'approve' | 'reject' | 'withdraw';
export const labels = {
  submit: '待确认',
  approve: '已登记通过',
  reject: '已退回',
  withdraw: '已撤回',
} as const;
export type ClientEvent = {
  target: ClientTarget;
  film: ClientFilm;
  sequence: number;
  slot: string;
  action: Decision;
  at: string;
  note: string;
};
export type ClientVersionReport = {
  revision: number;
  film: ClientFilm | null;
  events: ClientEvent[];
  canDecide: boolean;
  pending: number;
};
export function fitsTarget(film: ClientFilm, goal: ClientTarget) {
  const [x, y] = goal.aspect.split(':').map(Number);
  return film.width * y === film.height * x && film.milliseconds <= goal.limit * 1000;
}
export function currentVersions(events: ClientEvent[]) {
  const byTarget = new Map<string, ClientEvent>();
  for (const line of events) byTarget.set(line.slot, line);
  return [...byTarget.values()].sort((a, b) => b.sequence - a.sequence);
}
