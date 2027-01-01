import type { BrandLink } from './brand-kits';
export type ProductBox = { left: number; top: number; width: number; height: number };
export type ProductSize = { width: number; height: number };
export type ProductSource = ProductSize & {
  digest: string;
  asset: BrandLink;
  kitId: string;
  kitRevision: number;
};
export type ProductLock = ProductSource & { box: ProductBox; revision: number };
export function validProductBox(box: ProductBox, size: ProductSize) {
  if (
    !box ||
    ![box.left, box.top, box.width, box.height, size.width, size.height].every(Number.isSafeInteger)
  )
    return false;
  return (
    box.left >= 0 &&
    box.top >= 0 &&
    box.width > 0 &&
    box.height > 0 &&
    box.left + box.width <= size.width &&
    box.top + box.height <= size.height &&
    (box.width < size.width || box.height < size.height)
  );
}
export function dragProductBox(
  start: { x: number; y: number },
  end: { x: number; y: number },
  size: ProductSize,
): ProductBox {
  const x = (n: number) => Math.max(0, Math.min(size.width - 1, Math.floor(n * size.width)));
  const y = (n: number) => Math.max(0, Math.min(size.height - 1, Math.floor(n * size.height)));
  return {
    left: Math.min(x(start.x), x(end.x)),
    top: Math.min(y(start.y), y(end.y)),
    width: Math.abs(x(start.x) - x(end.x)) + 1,
    height: Math.abs(y(start.y) - y(end.y)) + 1,
  };
}
export const imageRoles = {
  packaging: '包装原件',
  photo: '商品实拍',
  trademark: '商标原件',
  font: '字体授权凭据',
  evidence: '商品凭据',
};
