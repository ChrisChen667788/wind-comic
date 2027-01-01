import type { GlyphEngine } from './text-in-frame';

export type TextPurpose = 'none' | 'frame' | 'subtitle' | 'logo';
export type FrameChoice = { engine: GlyphEngine | null; reason: string };

export function frameChoice(engines: string[], count: number, blocked?: string): FrameChoice {
  if (blocked) return { engine: null, reason: blocked };
  if (engines.includes('seedream')) return {
    engine: 'seedream', reason: count ? 'Seedream 可结合参考图绘制场景文字。' : 'Seedream 可将文字融入场景透视和光线。',
  };
  if (!count && engines.includes('qwen-image')) return {
    engine: 'qwen-image', reason: '千问图像可绘制场景文字。当前未带参考图，适用纯文字输入。',
  };
  return { engine: null, reason: count
    ? '没有可同时保留这些参考图和文字的引擎。可减少参考图，或改用后期字幕。'
    : '当前没有可用的字形引擎。可配置 Seedream 或千问图像，也可改用后期字幕。' };
}

export function textAction(purpose: TextPurpose, value: string, choice?: FrameChoice) {
  const text = value.trim();
  if (purpose === 'none') return { reason: '', generate: true };
  if (purpose === 'subtitle') return {
    reason: '字幕需要跟随时间轴。导出纯文本后在字幕编辑器中对时，正文不会随提示词发送。', generate: false,
  };
  if (purpose === 'logo') return {
    reason: '字标需要保持字形一致。可在本机导出透明底白字 PNG，正式品牌标志请使用授权原稿。', generate: false,
  };
  return { reason: choice?.reason ?? '正在核对字形引擎…', generate: !!choice?.engine && !!text && text.length <= 160 };
}
