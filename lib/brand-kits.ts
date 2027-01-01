import type { RightsReport, RightsRow } from './asset-rights';

export type BrandLink = Pick<RightsRow, 'ref' | 'fingerprint' | 'revision'>;
export type BrandSpec = {
  client: string;
  brand: string;
  product: string;
  color: string;
  font: string;
  mark: BrandLink;
  license: BrandLink;
};
export type BrandSelection = { id: string; revision: number };
export type BrandKit = BrandSpec & BrandSelection & { ready: boolean };
export type BrandReport = { rights: RightsReport; kits: BrandKit[] };
export const brandIssues = {
  removed: '当前项目找不到此素材',
  changed: '原件已替换',
  expired: '授权已到期',
  limited: '无商业使用授权',
  missing: '尚未登记',
  renewed: '授权登记有变化',
  ok: '可商用',
};
export function checkBrandLink(expected: BrandLink, row?: RightsRow): keyof typeof brandIssues {
  if (!row) return 'removed';
  if (row.ref !== expected.ref || row.fingerprint !== expected.fingerprint) return 'changed';
  if (row.state !== 'ok') return row.state;
  return row.revision === expected.revision ? 'ok' : 'renewed';
}
export function brandLink(row: BrandLink): BrandLink {
  return { ref: row.ref, fingerprint: row.fingerprint, revision: row.revision };
}

export type BrandRun = BrandSelection & { run: string };
export function sameBrandRun(a?: BrandRun, b?: BrandRun) {
  if (a === undefined && b === undefined) return true;
  return (
    !!a &&
    !!b &&
    typeof a.run === 'string' &&
    a.run.length > 0 &&
    a.run === b.run &&
    a.id === b.id &&
    a.revision === b.revision
  );
}

// Only the selected product may contribute to an identified brand cut.
export function brandCopy(card: { title: string; slogan: string }) {
  return { titles: [card.title + ' · ' + card.slogan], hashtags: [] as string[], coverTitle: card.slogan };
}
