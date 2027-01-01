import { useState } from 'react';
import type { ReferenceAlert } from '@/lib/series-continuity';
import type { SeriesFact } from '@/lib/series-facts';
import { seriesMessages, type seriesCopy, type SeriesLabel } from './messages';

type Copy = ReturnType<typeof seriesCopy>;

// The API and the continuity checker use the original Chinese identifiers.
// Keep these values for filtering and PATCH requests, localizing only the label.
export const factLabels = {
  人物关系: 'relationships', 年代: 'era', 地点: 'location',
} as const satisfies Record<SeriesFact['kind'], string>;

export const issueLabels = {
  人物: 'people', 场景: 'scenes', 造型: 'style', 时间: 'time', 前情: 'previous', 剧本: 'story',
} as const satisfies Record<ReferenceAlert['category'], string>;

export function referenceMessage(ui: Copy, { message, category }: ReferenceAlert) {
  if (message === seriesMessages.invalidScript[0]) return ui('invalidScript');
  if (message === seriesMessages.noScript[0]) return ui('noScript');
  if (message === seriesMessages.checkRecap[0]) return ui('checkRecap');
  const days = /^整集剧情日从第 (\d+) 天回到第 (\d+) 天，请确认是否为倒叙。$/.exec(message);
  if (days) return ui('flashback', { from: days[1], to: days[2] });
  const key = category === '人物' ? 'missingPerson' : category === '场景' ? 'missingScene' : 'missingLook';
  const suffix = seriesMessages[key][0].slice('{name}'.length);
  return message.endsWith(suffix) ? ui(key, { name: message.slice(0, -suffix.length) }) : message;
}

// Only translate fixed stage names, never project titles, scripts or asset names.
const stages = [
  'direction', 'visualStyle', 'story', 'character', 'scenes', 'boards', 'frames', 'clips',
  'sample', 'editVideo', 'reviewVideo', 'deliver', 'checkVideo', 'videoEditing', 'framesVideo',
  'planFrames', 'scriptArt', 'noCheckpoints', 'plan', 'video', 'nothing', 'finalVideo', 'aspect',
  'duration', 'fps', 'bitrate', 'audio', 'completeness', 'animatic',
] as const;
const labels = new Map<string, (typeof stages)[number]>(stages.map(k => [seriesMessages[k][0], k]));

export function checkpointLabel(ui: Copy, saved: string) {
  return saved.split(' / ').map(item => {
    const suffix = item.match(/×\d+$/)?.[0] ?? '';
    const key = labels.get(item.slice(0, item.length - suffix.length));
    return key ? ui(key) + suffix : item;
  }).join(' / ');
}

// Until all series routes return codes, map their known messages at the UI boundary.
// Preserve unrecognized provider diagnostics rather than replacing them with a generic success.
const apiErrors = {
  Unauthorized: 'signIn',
  '请先登录。': 'signIn',
  '系列无剧集(或非本人)': 'notFound',
  '找不到此系列。': 'notFound',
  '找不到此系列或剧集。': 'notFound',
  '剧集或资料已更新，请重新读取。': 'changedData',
  '资料已变化，请重新读取后再保存。': 'changedData',
  '集序、前情原文或审核记录有更新，请重新读取。': 'changedData',
  '剧集已变化，请刷新核对。': 'staleOffer',
  '剧集、估价或并发设置已变化，请重新预览。': 'staleOffer',
  '本次预估上限不足以启动一集。': 'notEnough',
  '样片或审核状态已变化，请刷新重看。': 'pilotStale',
  '请核对试制集和审核操作。': 'reviewFailed',
  '请选择剧集。': 'choose',
  '请检查剧情日、镜头与本系列角色素材。': 'checkDay',
  '资料格式异常，请先检查备份。': 'checkBackup',
  '请填写代号、内容和有效集数。': 'checkFacts',
  '请选择本系列中已有的起止集。': 'checkFacts',
  '资料区间过多，请先整理。': 'limitFacts',
  '造型记录暂时无法核对，请先检查日历。': 'checkCalendar',
  '造型资料暂时无法读取或保存，请核对剧本镜号后重新读取。': 'checkDay',
  '只可保留前序集的原文片段，最多 100 段、1,600 字。': 'recapLimit',
  '单系列最多 50 集': 'tooMany',
  '至少需要 1 集': 'choose',
  '锚点项目不存在': 'badAnchor',
  '锚点项目非本人': 'badAnchor',
  '请求过于频繁,请稍后再试': 'rate',
  '该系列正在导出中,请稍候': 'exportBusy',
  '已完成剧集均无成片文件': 'missingFiles',
} as const;

interface ResponseIssue {
  error?: unknown;
  code?: string;
  guard?: { spentCny: number; pendingCostCny: number; hardCapCny: number | null };
}

export function seriesError(ui: Copy, result: ResponseIssue | null, fallback: string) {
  if (result?.code === 'pilot_review') return ui('pilotLocked');
  if (result?.code === 'budget_exceeded') {
    const guard = result.guard;
    return guard && guard.hardCapCny != null
      ? ui('budgetDetail', { spent: guard.spentCny, pending: guard.pendingCostCny, limit: guard.hardCapCny })
      : ui('budget');
  }
  const raw = result?.error;
  if (!raw || typeof raw !== 'string') return fallback;
  const recap = /^第 (\d+) 集前情来源已变/.exec(raw);
  if (recap) return ui('revisit', { n: recap[1] });
  return Object.prototype.hasOwnProperty.call(apiErrors, raw)
    ? ui(apiErrors[raw as keyof typeof apiErrors])
    : raw;
}

// Resolve notices at render time so changing UI language preserves unsaved edits.
export function useSeriesNotice(ui: Copy) {
  const [notice, set] = useState<SeriesLabel | '' | { error: unknown; fallback: SeriesLabel }>('');
  const text = typeof notice === 'string'
    ? notice && ui(notice)
    : seriesError(ui, notice, ui(notice.fallback));
  return [text, set] as const;
}
