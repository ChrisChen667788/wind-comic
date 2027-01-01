/**
 * 字幕风格预设(v12.52.0)。
 *
 * 调研开源「embedded-captions」技能(scene-embedded 动效字幕,10 种 identity)+ 短视频电商
 * 实践得出:**社媒/电商竖屏成片的字幕要更大、更粗、抬离底边**(避开平台 UI 和 CTA 区,
 * 提升可读性与转化)。本模块把字幕风格抽成预设,走 libass `force_style`(ffmpeg 原生、确定性、
 * 零新依赖),按题材/画幅选档。`clean` 与改造前的硬编码逐字符一致 → 旧链路零回归。
 */

export type CaptionPreset = 'clean' | 'social' | 'bold' | 'karaoke';

/** 各样式的字号(libass 默认坐标系:画面高 = 288)。 */
export function captionFontSize(preset: CaptionPreset, vertical: boolean): number {
  if (preset === 'social') return vertical ? 30 : 26;
  if (preset === 'bold') return vertical ? 32 : 28;
  return 24;
}

/**
 * 生成 libass force_style 串。
 *  - clean(默认):与旧版硬编码一致(FontSize=24,白字黑边,底部居中,MarginV=40)。
 *  - social(电商/广告短视频):大号 + 加粗 + 更厚描边 + 抬高(竖屏 MarginV 给 CTA/UI 留白)。
 *  - bold(强叙事/燃向):特大粗体 + 重描边、无阴影。
 */
export function buildCaptionForceStyle(
  preset: CaptionPreset,
  fontName: string,
  opts?: { vertical?: boolean; scale?: number },   // scale:整部片统一的字号倍率(lib/text-fit 的 planSubtitles),缺省 1
): string {
  const vertical = !!opts?.vertical;
  const size = Number((captionFontSize(preset, vertical) * (opts?.scale ?? 1)).toFixed(2));
  // 注意:此串走 SRT 默认坐标系(libass PlayResY=288),数值均为 288 空间设计值 ——
  // MarginV=40 即 14%H。v12.196:clean 竖屏抬到 58(≈20%H,抖音进度条/文案区之上)。
  switch (preset) {
    case 'social':
      // v12.196:BorderStyle=4 半透明底板(libass 原生),复杂画面上可读性远超纯描边
      return `FontName=${fontName},FontSize=${size},Bold=1,PrimaryColour=&H00FFFFFF&,OutlineColour=&H00101010&,BackColour=&H99000000&,BorderStyle=4,Outline=3,Shadow=1,Alignment=2,MarginV=${vertical ? 120 : 56}`;
    case 'bold':
      return `FontName=${fontName},FontSize=${size},Bold=1,PrimaryColour=&H00FFFFFF&,OutlineColour=&H00202020&,BackColour=&H99000000&,BorderStyle=4,Outline=4,Shadow=0,Alignment=2,MarginV=${vertical ? 100 : 48}`;
    case 'clean':
    default:
      return `FontName=${fontName},FontSize=${size},PrimaryColour=&H00FFFFFF&,OutlineColour=&H00000000&,Outline=2,Shadow=1,Alignment=2,MarginV=${vertical ? 58 : 40}`;
  }
}

/** 按题材自动选字幕风格:商业题材 → karaoke(词级扫光,短视频质感最高);否则 clean(零回归)。
 *  v12.56.0:广告默认从 social 升级为 karaoke(逐字亮起,留存/质感更强)。 */
export function pickCaptionPreset(isCommercial: boolean): CaptionPreset {
  return isCommercial ? 'karaoke' : 'clean';
}

export type CaptionPlatform = 'douyin' | 'xiaohongshu' | 'none';

/**
 * v12.79.0 平台安全区(竖屏信息流 UI 避让):抖音底部进度条+文案区 ~18-20%H、
 * 小红书 ~16%H 会盖住贴底字幕。返回字幕底边距占画面高的比例;横屏/none 用缺省。
 */
export function captionSafeBottomRatio(platform: CaptionPlatform | undefined, vertical: boolean): number {
  if (!vertical || !platform || platform === 'none') return 0.10; // 缺省 = karaoke 现行 10%H(零回归)
  if (platform === 'douyin') return 0.20;
  return 0.17; // xiaohongshu
}

/** 预览和合成共用的扫光字幕行高，单位为画面像素。 */
export const karaokeFontSize = (h: number, vertical: boolean): number => Math.round(h * (vertical ? 0.075 : 0.06));
