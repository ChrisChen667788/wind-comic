import type { TurnaroundViewId } from './character-studio';
export const cardViews: Record<TurnaroundViewId, string> = {
  front: '正面',
  three_quarter: '四分之三侧',
  side: '正侧面',
  back: '背面',
};
export type CardList = {
  revision: string;
  roles: { index: number; name: string; slots: { index: number; label: string; usable: boolean }[] }[];
};
export const colorNames = { hair: '发色', clothing: '服装主色', accent: '点缀色' };
export type CardColors = Partial<Record<keyof typeof colorNames, string>>;
