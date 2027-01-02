import { defaultWorkflow, STEP_CATALOG, type StepKind } from './agent-workflow-core';
import { executeWorkflow, type StepRunner } from './workflow-engine';

import { trials, type Trial } from './trial-scenes';
export { trials, type Trial } from './trial-scenes';
type Shot = { index: number; caption: string; seconds: number };
type Cut = Shot & { start: number; end: number; clip: string };
type Output = {
  simulated: true;
  step: StepKind;
  inputs: string[];
  products: string[];
  values: Record<string, unknown>;
};

export async function simulateDelivery(key: Trial, signal?: AbortSignal) {
  if (!Object.hasOwn(trials, key)) throw Error('不支持的演练类型');
  const source = trials[key];
  const graph = defaultWorkflow('离线演练');
  graph.id = 'offline_' + key;
  const runners: Partial<Record<StepKind, StepRunner>> = {};
  for (const n of graph.nodes) {
    const catalog = STEP_CATALOG[n.kind];
    runners[n.kind] = async ({ node, input, upstreamByKind }) => {
      const read = <T>(step: StepKind, name: string): T => {
        const output = upstreamByKind[step] as Output | undefined;
        if (!output?.simulated || !Object.hasOwn(output.values, name)) throw Error('缺少离线上游');
        return output.values[name] as T;
      };
      let values: Record<string, unknown>;
      switch (node.kind) {
        case 'director':
          if (input.idea !== source.title) throw Error();
          values = { plan: { title: source.title, format: source.ratio, beats: [...source.shots] } };
          break;
        case 'writer': {
          const { beats } = read<{ beats: string[] }>('director', 'plan');
          values = { script: beats.map((caption, i) => ({ index: i + 1, caption, seconds: [3, 4, 3][i] })) };
          break;
        }
        case 'style_bible':
          read('director', 'plan');
          values = { styleBible: source.style };
          break;
        case 'character_designer':
          read('writer', 'script');
          values = { characters: [source.subject] };
          break;
        case 'scene_designer':
          read('writer', 'script');
          values = { scenes: [source.place] };
          break;
        case 'storyboard': {
          const script = read<Shot[]>('writer', 'script');
          const subject = read<string[]>('character_designer', 'characters')[0];
          const location = read<string[]>('scene_designer', 'scenes')[0];
          const style = read<string>('style_bible', 'styleBible');
          values = { storyboards: script.map((s) => ({ ...s, subject, location, style })) };
          break;
        }
        case 'video_producer': {
          const boards = read<Shot[]>('storyboard', 'storyboards');
          values = { videos: boards.map((s) => ({ ...s, clip: 'mock-' + key + '-' + s.index })) };
          break;
        }
        case 'editor': {
          const clips = read<(Shot & { clip: string })[]>('video_producer', 'videos');
          let time = 0;
          values = {
            cut: clips.map((c) => {
              const start = time;
              time += c.seconds;
              return { ...c, start, end: time };
            }),
          };
          break;
        }
        case 'producer': {
          const timeline = read<Cut[]>('editor', 'cut');
          if (timeline.length !== 3 || timeline.at(-1)?.end !== 10) throw Error('时长不一致');
          values = { final: { timeline, review: source.check, playable: false } };
          break;
        }
        default:
          throw Error('没有离线适配器');
      }
      return {
        simulated: true,
        step: node.kind,
        inputs: [...catalog.consumes],
        products: [...catalog.produces],
        values,
      } satisfies Output;
    };
  }
  if (graph.nodes.some((node) => !runners[node.kind])) throw Error('缺少离线适配器');
  const result = await executeWorkflow(graph, { input: { idea: source.title }, runners, signal });
  if (signal?.aborted || !result.ok || result.steps.some((s) => s.status !== 'done'))
    throw Error('离线演练未完成');
  const steps = graph.nodes.map((n) => result.outputs[n.id] as Output);
  const final = steps.find((s) => s.step === 'producer')?.values.final as {
    timeline: Cut[];
    review: string;
    playable: false;
  };
  if (!final || steps.some((s) => !s?.simulated)) throw Error('缺少模拟结果');
  return {
    format: 'wind-comic-offline-v1' as const,
    simulated: true,
    paidRequests: 0,
    scenario: key,
    title: source.title,
    ratio: source.ratio,
    steps,
    final,
  };
}
export type OfflineDelivery = Awaited<ReturnType<typeof simulateDelivery>>;
