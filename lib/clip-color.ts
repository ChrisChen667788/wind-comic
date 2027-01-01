export type ClipColor = {
  primaries: string;
  transfer: string;
  matrix: string;
  range: string;
  format: string;
};
const code = (value: unknown) =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9._-]{1,30}$/.test(value) &&
  !['unknown', 'unspecified', 'reserved', 'n/a'].includes(value)
    ? value
    : '';
export function readClipColor(video: Record<string, unknown>): ClipColor {
  return {
    primaries: code(video.color_primaries),
    transfer: code(video.color_transfer),
    matrix: code(video.color_space),
    range: code(video.color_range),
    format: code(video.pix_fmt),
  };
}
export function describeClipColor(c: ClipColor) {
  const hdr = c.transfer === 'arib-std-b67' || c.transfer === 'smpte2084';
  const complete = !!(c.primaries && c.transfer && c.matrix && ['tv', 'pc'].includes(c.range));
  const known =
    complete &&
    [c.primaries, c.transfer, c.matrix].every((x) => x === 'bt709') &&
    ['yuv420p', 'yuvj420p'].includes(c.format);
  const range = c.range === 'tv' ? '视频范围' : c.range === 'pc' ? '全范围' : '范围未标';
  return {
    known,
    complete,
    hdr,
    range,
    details: [
      ...(known
        ? ['BT.709（色域、传递函数、矩阵）']
        : [
            '色域 ' + (c.primaries || '未标'),
            '传递函数 ' +
              (c.transfer === 'smpte2084'
                ? 'PQ'
                : c.transfer === 'arib-std-b67'
                  ? 'HLG'
                  : c.transfer || '未标'),
            '矩阵 ' + (c.matrix || '未标'),
          ]),
      range,
      c.format || '像素格式未标',
    ].join(' · '),
  };
}
export function planClipColor(a: ClipColor, b: ClipColor) {
  const left = describeClipColor(a),
    right = describeClipColor(b);
  if (left.hdr || right.hdr)
    return {
      allowed: false,
      convert: false,
      known: false,
      reason: '检测到 PQ 或 HLG。请先在调色工具中完成 HDR 映射并统一输出格式。',
    };
  if (left.known && right.known) {
    const convert = a.range === 'pc' || b.range === 'pc';
    return {
      allowed: true,
      convert,
      known: true,
      reason: convert
        ? '全范围镜头将转换至视频范围，统一以 BT.709 视频范围导出。'
        : '两镜均为 BT.709 视频范围，按原标记导出。',
    };
  }
  const untagged = (c: ClipColor) =>
    !c.primaries && !c.transfer && !c.matrix && !c.range && c.format === 'yuv420p';
  if (untagged(a) && untagged(b))
    return {
      allowed: true,
      convert: false,
      known: false,
      reason: '两镜均未标色彩来源。输出不添加色彩标记，请自行核对黑位与亮部。',
    };
  return {
    allowed: false,
    convert: false,
    known: false,
    reason: '色彩标记不完整、互相冲突或暂不支持，请先核实源片并统一到 8 位 BT.709。',
  };
}
