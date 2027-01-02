import { defaultWorkflow, STEP_CATALOG, type StepKind } from './agent-workflow-core';
import { executeWorkflow, type StepRunner } from './workflow-engine';

export const trials = {
  drama: {
    label: '短剧',
    title: '末班船票',
    ratio: '9:16',
    subject: '渡口售票员',
    place: '末班船闸口',
    style: '傍晚逆光',
    shots: ['售票员捡起一张湿船票', '他指着票角已经褪色的日期', '闸口另一侧有人举起另一半'],
    check: '反打后船票仍在同一只手里',
  },
  comic: {
    label: '漫剧',
    title: '云朵邮递',
    ratio: '9:16',
    subject: '戴蓝围巾的邮差',
    place: '云中邮局',
    style: '双色版画',
    shots: ['邮差把一封信盖好邮戳', '一阵风掀起蓝围巾', '信件顺着云梯落进信箱'],
    check: '三个镜头的角色配色与信封形状一致',
  },
  cinema: {
    label: '电影',
    title: '换盘之前',
    ratio: '16:9',
    subject: '放映员',
    place: '旧放映室',
    style: '低照度暖光',
    shots: ['放映员挂好空胶片盘', '特写胶片的白色接片点', '光束重新照亮银幕'],
    check: '接片点与下个镜头的动作方向一致',
  },
  campaign: {
    label: '营销广告',
    title: '折叠灯',
    ratio: '1:1',
    subject: '无标识折叠台灯',
    place: '桌面布景',
    style: '柔光棚拍',
    shots: ['桌面留出空位', '台灯展开后照亮书页', '收起台灯并留出文案区'],
    check: '核对外观、功能演示和文案留白，不做性能承诺',
  },
  tourism: {
    label: '文旅宣传',
    title: '纸桥步道',
    ratio: '16:9',
    subject: '虚构的纸桥',
    place: '纸艺小镇模型',
    style: '微缩定格',
    shots: ['远景交代纸桥和步道', '近景观察拱桥折痕', '回望纸艺小镇的屋顶'],
    check: '虚构地标不得当成实景或真实旅行路线',
  },
} as const;
export type Trial = keyof typeof trials;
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
