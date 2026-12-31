import { workspaceViews, viewIds, titlesForView, type ViewItem } from './asset-views';
import { boardLabels, blockedLabel, type BoardCheck } from './board-lock';
import type { ScriptShot } from '@/types/agents';

type Context = Pick<ScriptShot, 'characters' | 'action' | 'dialogue' | 'emotion'> &
  Partial<Pick<ScriptShot, 'sceneDescription' | 'scriptSource'>>;
export interface SearchMetadata {
  scripts?: ReadonlyMap<number, Context>;
  checks?: BoardCheck[];
}
const states = new Map(Object.entries({
  completed: '已完成', success: '已完成', failed: '失败', error: '失败', processing: '生成中',
  running: '进行中', pending: '等待中', queued: '排队中', cancelled: '已取消', skipped: '已跳过',
}));
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const names = (v: unknown) => Array.isArray(v) ? v.map(text).join(' ') : text(v);
const folded = (str: string) => str.normalize('NFKC').toLowerCase();
const safeScene = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0 ? '第 ' + v + ' 场' : '';
export function workspaceSearchIndex(items: Iterable<ViewItem>, { scripts, checks }: SearchMetadata) {
  const review = new Map(checks?.map(check => [check.number, check]));
  const list = [...items];
  const labels = new Map(viewIds.map(view => [view, titlesForView(list.filter(row=>row.view===view))] as const));
  return list.map(item => {
    const { asset, view } = item;
    const data = asset.data || {};
    const number = asset.shotNumber;
    const shot = number && (view === 'storyboard' || view === 'videos') ? scripts?.get(number) : undefined;
    const check = number ? review.get(number) : undefined;
    const clip = view === 'videos' ? check?.videos.find(v => v.id === asset.id) : undefined;
    const scene = safeScene(shot?.scriptSource?.scene) || safeScene(data.sceneNumber)
      || text(shot?.scriptSource?.sceneId) || text(data.sceneId) || text(shot?.sceneDescription).slice(0, 48);
    const task = text(data.taskStatus) || text(data.status);
    const status = [
      states.get(task),
      view === 'storyboard' && check?.board === asset.id ? boardLabels[check.state] : '',
      clip?.blocked ? blockedLabel[clip.blocked] + ' · 暂不可复核'
        : clip ? (clip.reviewed ? '审片通过' : '待复核') : '',
    ].filter(Boolean).join(' · ');
    const title = [workspaceViews[view], scene, labels.get(view)?.get(asset.id), status].filter(Boolean).join(' · ');
    // Only index creative fields. Never stringify whole asset payloads, URLs or task logs.
    const terms = [title, title.replaceAll(' ', ''), states.has(task) && task,
      shot?.dialogue, shot?.sceneDescription, shot?.action, shot?.emotion, names(shot?.characters),
      data.description, data.dialogue, data.location, data.action, data.onScreenText, names(data.characters),
      data.characterName, data.prompt].map(text).join(' ');
    return { item, title, terms: folded(terms) };
  });
}

export function searchWorkspace(rows: ReturnType<typeof workspaceSearchIndex>, query: string) {
  const words = folded(query.slice(0, 150)).trim().split(/\s+/u).filter(Boolean);
  if (!words.length) return [];
  return rows.filter(row => words.every(word => row.terms.includes(word)));
}
