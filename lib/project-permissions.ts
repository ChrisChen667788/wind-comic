export const projectActions = {
  view: '查看',
  comment: '评论',
  edit: '修改',
  export: '导出',
  spend: '付费',
} as const;
export const teamLabels = { owner: '制片人', editor: '编辑', commenter: '审阅者', viewer: '客户' } as const;
export type ProjectSeat = keyof typeof teamLabels;
export type ProjectAction = keyof typeof projectActions;
// Stored collaborators keep their three legacy role identifiers. Ownership is
// derived from projects.user_id only. An invitation can never assign it.
const permissions: Record<ProjectSeat, readonly ProjectAction[]> = {
  owner: ['view', 'comment', 'edit', 'export', 'spend'],
  editor: ['view', 'comment', 'edit', 'export'],
  commenter: ['view', 'comment'],
  viewer: ['view'],
};
export function allowsProjectAction(role: ProjectSeat | null, action: ProjectAction) {
  return !!role && Object.hasOwn(permissions, role) && permissions[role].includes(action);
}
