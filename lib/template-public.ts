import { revisionDefaults } from './template-revisions';
import { stylePresets } from './creation-styles';
import type { FilmTemplate } from './template-market';
import type { StoredTemplate } from './repos/template-repo';
import { isProjectAspect } from './video-aspect';

const roles = new Set(['character', 'style', 'scene', 'prop', 'motion', 'voice']);
const count = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? Math.min(v, 100000) : 0;
const preset = (value: unknown) => stylePresets.find(s => s.id === value || s.en === value || s.label === value);

// Build a fresh shape, even on reads of old rows. Never serialize arbitrary payload keys.
export function marketFields(item: FilmTemplate) {
  const look = preset(item.style);
  const style = look?.en ?? '';
  const pacingTone = ['快节奏', '慢节奏', '中速'].includes(item.pacingTone || '') ? item.pacingTone : undefined;
  const shotCount = count(item.shotCount);
  const elements = (Array.isArray(item.elements) ? item.elements : []).filter(e => roles.has(e?.role))
    .map(e => ({ role: e.role, count: count(e.count) }));
  const tags = [look?.label, pacingTone].filter((v): v is string => !!v);
  const title = [look?.label || '分镜模板', shotCount + ' 镜', pacingTone].filter(Boolean).join(' · ');
  return { id: item.id, title, style, pacingTone, shotCount, elements, tags, quality: Math.min(count(item.quality), 100) };
}
export function marketCard(row: StoredTemplate) {
  const fields = marketFields(row);
  const defaults = revisionDefaults(row.payload?.revision);
  return {
    ...(defaults ? { defaults } : {}),
    ...fields, payload: { style: fields.style }, visibility: 'public' as const,
    useCount: count(row.useCount), ratingCount: count(row.ratingCount),
    ratingAvg: Number.isFinite(row.ratingAvg) ? Math.max(0, Math.min(5, row.ratingAvg)) : 0,
  };
}

export function sharedStory(metadata: Record<string, unknown> = {}) {
  const look = preset(metadata.styleRecommendation);
  const range = metadata.shotCount as { min?: number; max?: number } | undefined;
  const min = count(range?.min) || 4;
  const max = Math.max(min, count(range?.max) || 8);
  const recommendedAspect = isProjectAspect(metadata.recommendedAspect) ? metadata.recommendedAspect : undefined;
  const recommendedDuration = [3, 5, 8].find(n => n === metadata.recommendedDuration);
  return {
    name: (look?.label || '故事') + ' · ' + min + '–' + max + ' 镜',
    description: '匿名结构模板。请在创作页填写自己的创意和角色。',
    metadata: { styleRecommendation: look?.en, recommendedAspect, recommendedDuration,
      shotCount: { min, max }, tags: look ? [look.label] : [] },
  };
}
