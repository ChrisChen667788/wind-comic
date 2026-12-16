/**
 * lib/ai-watermark — 成片右上角的「AI 生成」角标(v12.222 合规:深度合成显著标识)。
 *
 * 默认关;出海 / 合规场景设 AI_WATERMARK=1 打开。固定位置的一小行短文本,缺省 AI-GENERATED(ASCII,不依赖中文字体),
 * 可用 AI_WATERMARK_TEXT 覆盖;引号 / 冒号 / 反斜杠 / 百分号先去掉,不会把滤镜串撑破。
 * 单独一个文件:它是产品里唯一还用 drawtext 的地方,门禁(burned-text-must-be-laid-out)只放行这一个文件,
 * 不必把整个合成器都放行。
 */
export function aiWatermarkFilter(): string {
  if (process.env.AI_WATERMARK !== '1') return '';
  const txt = (process.env.AI_WATERMARK_TEXT || 'AI-GENERATED').replace(/[\\:'%]/g, '').slice(0, 32);
  return `drawtext=text='${txt}':fontcolor=white@0.75:fontsize=h/32:x=w-tw-14:y=14:box=1:boxcolor=black@0.35:boxborderw=6`;
}
