export const changeRoles = { unassigned: '未指派', owner: '制片人', editor: '编辑', departed: '需重新指派' };
export const changeStates = {
  open: '待处理',
  returned: '已退回',
  submitted: '待复审',
  discussion: '普通评论',
};
export type ChangeEntry = {
  shot: number | null;
  time: string;
  frame: number | null;
  version: number | null;
  stage: keyof typeof changeStates;
  role: keyof typeof changeRoles;
  source: string;
  request: string;
  reason: string;
};
export type ChangePreview = {
  summary: string;
  total: number;
  matched: number;
  preview: ChangeEntry[];
  revision: string;
};
export function reviewTime(milliseconds: number) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    pad(Math.floor(milliseconds / 3600000)) +
    ':' +
    pad(Math.floor(milliseconds / 60000) % 60) +
    ':' +
    pad(Math.floor(milliseconds / 1000) % 60) +
    '.' +
    String(milliseconds % 1000).padStart(3, '0')
  );
}
