import { breakDown, lockProblem, sourceScript } from './script-intent';
import { resolveTemplateInputs } from './template-inputs';
import { shotDurations, type ShotDuration, type VideoReadiness } from './shot-video-capabilities';
import type { EngineKind } from './engine-readiness';
import { stylePresets } from './creation-styles';

export type SampleReadiness = VideoReadiness & {
  engines?: { kind: EngineKind; ready: boolean }[];
  mockEngines?: boolean;
};
export interface SampleSettings { duration: string; aspect: string; style?: string }
const example = '场景：天台 · 清晨\n△ 风吹动一张蓝色的纸。\n小夏：看，第一班车来了。';
const revision = 'template-sample';

export function runTemplateSample({ duration, aspect, style }: SampleSettings, report: SampleReadiness) {
  const form = resolveTemplateInputs({ idea: example, duration, aspect: aspect || undefined }, style);
  if (!form.ok) throw new Error(form.error);
  const parsed = breakDown(form.fields.idea, 'split');
  if (!parsed.ok) throw new Error(parsed.reason);
  const script = sourceScript(parsed, revision, parseInt(duration, 10));
  const mismatch = lockProblem(parsed, 'split', script, revision);
  if (mismatch) throw new Error(mismatch);
  const demo = report.mockEngines === true || report.videoPriority === 'demo';
  const state = (kind: EngineKind) => {
    const ready = Array.isArray(report.engines) && report.engines.find(e => e?.kind === kind);
    return ready && typeof ready.ready === 'boolean' ? ready.ready : undefined;
  };
  const chain = (seconds: string) => {
    const names = report.shotCapabilities?.[seconds]?.first;
    return Array.isArray(names) ? names.filter(s => typeof s === 'string' && s.trim().length > 0) : undefined;
  };
  const missing: string[] = [];
  const suggestions: string[] = [];
  const add = (label: string, fix: string) => { missing.push(label); suggestions.push(fix); };
  const check = (kind: EngineKind, label: string, fix: string) => {
    if (demo) return;
    const value = state(kind);
    if (value !== true) add(label + (value === false ? '未配置' : '未核实'), fix);
  };
  if (style && !stylePresets.some(s => s.en === style)) add('画风不在内置列表', '进入创作页重新选择画风。');
  check('llm', '创意扩写', '已有剧本可选择「只拆分镜」。');
  check('image', '分镜图', '先保留文字分镜，或配置图像引擎后再出图。');
  check('tts', '对白配音', '可先使用字幕，或配置配音引擎。');
  let candidates: string[] = [];
  let alternatives: ShotDuration[] = [];
  if (!demo) {
    if (report.videoPriority === 'registry' || report.videoPriority === 'seedance-ark') {
      candidates = chain(duration) || [];
      if (!candidates.length) {
        alternatives = shotDurations.filter(d => d !== duration && chain(d)?.length);
        add(duration + ' 首帧视频没有可核实的候选', alternatives.length ? '可改用 ' + alternatives.join(' 或 ') + ' 再检查。' : '可先做静态分镜，或配置支持首帧的引擎。');
      }
    } else {
      add('首帧时长能力未核实', state('video') ? '请在创作页复核传统引擎。' : '请先配置视频引擎或使用示意模式。');
    }
  }
  return { shots: script.shots.map(s => s.dialogue || s.action), candidates, alternatives, demo, missing, suggestions,
    seconds: script.shots.reduce((sum, s) => sum + (s.duration || 0), 0) };
}
