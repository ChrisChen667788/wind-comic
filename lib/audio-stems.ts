import type { RightsUse } from './asset-rights';
export const stemNames = { dialogue: '对白', ambience: '环境声', music: '配乐' } as const;
export type Stem = keyof typeof stemNames;
export const stemOrder = Object.keys(stemNames) as Stem[];
export const speechLabels = {
  zh: '中文',
  yue: '粤语',
  wuu: '吴语',
  nan: '闽南语',
  en: '英语',
  ja: '日语',
  ko: '韩语',
  fr: '法语',
  es: '西班牙语',
  ru: '俄语',
  de: '德语',
  pt: '葡萄牙语',
  und: '未注明',
} as const;
export type StemLanguage = keyof typeof speechLabels;
export type StemSource = {
  ref: string;
  kind: Stem;
  startMs: number | null;
  shot: number | null;
  name: string;
  issue: string;
  entryMs: number;
};
export type StemOffer = {
  revision: string;
  purpose: RightsUse;
  language: StemLanguage;
  sources: StemSource[];
  shots: number[];
  captions: boolean;
  withheld: number;
  gaps: string[];
};
export function spokenLanguage(value: unknown): value is StemLanguage {
  return typeof value === 'string' && Object.hasOwn(speechLabels, value);
}
