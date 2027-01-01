import type { BrandLink } from './brand-kits';
export const factKinds = { parameter: '商品参数', claim: '卖点', usage: '适用范围', price: '价签图层', caption: '文案图层' };
export const factStatus = {
  pending: '待核对',
  noProof: '缺少凭据',
  stale: '凭据有变动',
  kit: '商品版本有变化',
  blocked: '需复核用语',
  approved: '已批准',
  withdrawn: '已撤回',
};
export type FactKind = keyof typeof factKinds;
export type ProductFact = {
  id: string;
  kind: FactKind;
  text: string;
  scope: string;
  proof?: BrandLink;
  kitRevision: number;
};
export type FactView = ProductFact & {
  status: keyof typeof factStatus;
  approvedAt?: string;
  locked: boolean;
};
export type FactSheet = { revision: number; rows: FactView[]; canApprove: boolean; editable: boolean };
export function factLine(row: ProductFact) {
  return row.text + '（' + row.scope + '）';
}
