export const reviewTypes = { fact: '地方顾问 · 事实', visual: '景区 · 画面', caption: '后期 · 字幕' };
export type ReviewType = keyof typeof reviewTypes;
export const reviewStates = {
  open: '未分配',
  assigned: '待审核',
  pass: '已通过',
  return: '已退回',
  stale: '待复核',
  missing: '需补资料',
};
export type Target = {
  key: string;
  type: ReviewType;
  binding: string;
  shot: number;
  title: string;
  ready: boolean;
  startMs?: number;
  endMs?: number;
};
export type ReviewRow = Target & {
  revision: number;
  state: keyof typeof reviewStates;
  assignee: string;
  note: string;
  mine: boolean;
};
export type ReviewBoard = {
  returns: { key: string; revision: number; shot: number; type: ReviewType; note: string; seat: string }[];
  owner: boolean;
  people: { seat: string; label: string }[];
  rows: ReviewRow[];
};
