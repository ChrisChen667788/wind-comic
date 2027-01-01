import type { ProductSource } from './product-protection';
import type { BrandLink } from './brand-kits';
export const viewLabels = { front: '正面', side: '侧面', back: '背面', detail: '细节' } as const;
export type Angle = keyof typeof viewLabels;
export const angles = Object.keys(viewLabels) as Angle[];
export const isAngle = (v: unknown): v is Angle => typeof v === 'string' && Object.hasOwn(viewLabels, v);
export type PhotoOption = BrandLink & { name: string };
export type BoardRef = { shot: number; stamp: string };
export type ViewReport = {
  revision: number;
  kitRevision: number;
  photos: PhotoOption[];
  boards: (BoardRef & { angle?: Angle; expired?: boolean })[];
  views: Partial<Record<Angle, ProductSource & { current: boolean }>>;
  canApprove: boolean;
};
