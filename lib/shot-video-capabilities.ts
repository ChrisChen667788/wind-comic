import { bindElements } from './reference-elements';
import type { VideoSelectInput, VideoProvider } from './video-providers/types';

export const shotDurations = ['3s', '5s', '8s'] as const;
export type ShotDuration = (typeof shotDurations)[number];
export const defaultShotDuration: ShotDuration = '5s';
export const isShotDuration = (value: unknown): value is ShotDuration =>
  typeof value === 'string' && (shotDurations as readonly string[]).includes(value);
export type ShotCapabilities = Record<
  string,
  { first: string[]; subject: string[]; last: string[]; subjectLast: string[] }
>;
export type VideoReadiness = {
  videoPriority?: string;
  videoOrder?: string[];
  shotCapabilities?: ShotCapabilities;
  shotRevisions?: Record<string, string>;
  storage?: { driver?: string };
};
const labels = new Map(
  Object.entries({
    'seedance-ark': 'Seedance（方舟）',
    seedance: 'Seedance',
    'minimax-video': 'MiniMax',
    minimax: 'MiniMax',
    happyhorse: 'HappyHorse',
    veo: 'Veo',
    kling: '可灵',
    selfhost: '自托管',
    'grok-imagine': 'Grok',
    'qyt-vidu': 'Vidu',
    vidu: 'Vidu',
    wan: '万相',
    ltx: 'LTX',
  }),
);
export const publicVideoLabels = (chain: Pick<VideoProvider, 'id'>[]) =>
  chain.map((provider) => labels.get(provider.id) ?? '其他插件');

export function availableShotChains(
  select: (s: VideoSelectInput) => Pick<VideoProvider, 'id'>[],
  inlineImages: boolean,
): ShotCapabilities {
  const result: ShotCapabilities = {};
  for (const duration of shotDurations) {
    const order = (hasSubjectReference: boolean, hasLastFrame: boolean) =>
      publicVideoLabels(
        select({
          durationSec: parseInt(duration, 10),
          inlineImages,
          hasFirstFrame: true,
          hasLastFrame,
          hasSubjectReference,
        }),
      );
    result[duration] = {
      first: order(false, false),
      subject: order(true, false),
      last: order(false, true),
      subjectLast: order(true, true),
    };
  }
  return result;
}

export function shotChainPreview(data: VideoReadiness | null, duration: string, subject: boolean) {
  if (data?.videoPriority === 'demo') return { text: '已开启演示模式。', confirm: false };
  if (!data || !['registry', 'seedance-ark'].includes(data.videoPriority ?? '')) {
    return { text: '实际使用的引擎取决于服务端配置和镜头要求。', confirm: false };
  }
  const profile = data.shotCapabilities?.[duration];
  const order = subject ? profile?.subject : profile?.first;
  if (!Array.isArray(order)) return { text: '当前无法核对插件能力。请刷新后再试。', confirm: true };
  const scope = [
    duration,
    data.storage?.driver === 'local' ? '本地首帧' : '首帧',
    subject ? '含角色参考' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (!order.length) {
    return {
      text: `${scope} 没有匹配的首选插件。继续时可能改用兜底路径或丢失参考，仍可能产生费用。`,
      confirm: true,
    };
  }
  return {
    text: `${scope} 的候选顺序为 ${order.join(' → ')}。实际时长和参考图以每镜为准。下方选择用于传统引擎兜底。`,
    confirm: false,
  };
}

export function hasShotSubject(locked: unknown, references: unknown, primary?: unknown) {
  const usable = (url: unknown) =>
    typeof url === 'string' && (url.startsWith('/api/serve-file?') || /^https?:[/][/]/i.test(url));
  return (
    usable(primary) ||
    (Array.isArray(locked) &&
      locked.some((c) => typeof c?.name === 'string' && c.name.trim() && usable(c.imageUrl))) ||
    (Array.isArray(references) && bindElements(references).crefImages.some(usable))
  );
}

export function shotProfileKey(duration: string, subject: boolean) {
  return duration + (subject ? '/subject' : '/first');
}

// Only include the reviewed class, public labels and its opaque revision.
export function shotSelection(data: VideoReadiness, duration: unknown, subject: boolean) {
  if (!isShotDuration(duration)) return null;
  const mode = data.videoPriority;
  if (mode === 'demo' || mode === 'legacy') return JSON.stringify([mode, duration, subject]);
  if (mode !== 'registry' && mode !== 'seedance-ark') return null;
  const order = data.shotCapabilities?.[duration]?.[subject ? 'subject' : 'first'];
  if (!Array.isArray(order)) return null;
  const revision = data.shotRevisions?.[shotProfileKey(duration, subject)];
  return JSON.stringify(['registry', duration, subject, data.storage?.driver, order, revision]);
}
