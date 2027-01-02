import { trials, type Trial } from './trial-scenes';

// All artwork is drawn here. Only internal scene IDs and shot ordinals select artwork.
const inks = {
  drama: ['#532f41', '#f09765', '#ffda91', '#261e39'],
  comic: ['#185bae', '#76c5db', '#fff6cf', '#142f55'],
  cinema: ['#482d29', '#b45736', '#ffc577', '#211d24'],
  campaign: ['#344d43', '#68917e', '#ffdea3', '#162d29'],
  tourism: ['#286978', '#7fbdac', '#f7d693', '#163748'],
};
export const targets: Record<Trial, [string, string, string]> = {
  drama: ['全景 · 闸口与湿船票', '特写 · 拇指按住左下角', '反打 · 另一半从右边入画'],
  comic: ['中景 · 邮戳压在左上角', '近景 · 蓝围巾向右扬起', '远景 · 信封落进红色信箱'],
  cinema: ['中景 · 放映员装上空盘', '微距 · 白色接片向右滑动', '远景 · 投影光束照向右前方'],
  campaign: ['俯拍 · 桌面与书页', '侧拍 · 展开灯臂照明', '收起 · 右侧保留文案区'],
  tourism: ['全景 · 纸桥连接两岸', '特写 · 拱桥上的折痕', '回望 · 纸屋与桥的关系'],
};
export function boardArt(id: Trial, shot: number) {
  if (!Object.hasOwn(trials, id) || !Number.isInteger(shot) || shot < 0 || shot > 2)
    throw Error('Invalid storyboard');
  const [a, b, c, d] = inks[id],
    ratio = trials[id].ratio;
  const [w, h] = ratio === '9:16' ? [540, 960] : ratio === '1:1' ? [640, 640] : [960, 540];
  const path = (fill: string, points: string) => '<path fill="' + fill + '" d="' + points + '"/>';
  const ring = (x: number, y: number, r: number, fill: string) =>
    '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + fill + '"/>';
  const box = (x: number, y: number, width: number, height: number, fill: string, round = 0) =>
    '<rect x="' +
    x +
    '" y="' +
    y +
    '" width="' +
    width +
    '" height="' +
    height +
    '" rx="' +
    round +
    '" fill="' +
    fill +
    '"/>';
  const group = (x: number, y: number, scale: number, art: string) =>
    '<g transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' + art + '</g>';
  const line = (points: string, stroke: string, size: number) =>
    '<path d="' +
    points +
    '" stroke="' +
    stroke +
    '" stroke-width="' +
    size +
    '" stroke-linecap="round" fill="none"/>';
  let art = '';
  const letter =
    box(-64, -41, 128, 82, c, 5) + path('#ffb872', 'M-64 -40L0 14L64 -40Z') + ring(-41, -19, 11, '#ed634b');
  if (id === 'drama') {
    const ticket =
      box(-67, -45, 134, 90, c, 4) +
      box(-49, -28, 72, 9, a) +
      box(-49, -8, 49, 5, b) +
      box(-49, 6, 32, 5, b) +
      line('M36 -45V45', a, 2) +
      ring(66, 0, 10, a);
    const hand =
      path(d, 'M-230 130L-95 0Q-72 -20 -46 -8L-22 49L-73 103L-100 190Z') +
      ticket +
      line('M-72 43L-30 14', a, 21);
    art =
      ring(88, -78, 82, c) +
      box(-500, 17, 1000, 260, a) +
      line('M40 35H125M5 58H128M50 79H87', b, 5) +
      box(-258, -180, 22, 440, d) +
      box(201, -180, 12, 410, d) +
      box(-236, -165, 454, 10, d);
    art +=
      shot === 0
        ? ring(-103, -42, 38, d) +
          path(d, 'M-160 175L-147 11L-54 -14L-26 119L-56 175Z') +
          group(7, 66, 0.7, hand)
        : shot === 1
          ? group(12, -2, 2.25, hand)
          : group(-93, 58, 0.84, hand) + group(116, -40, 0.88, ticket) + line('M250 -24L166 -17', d, 36);
  } else if (id === 'comic') {
    const postman =
      ring(0, -72, 48, c) +
      box(-47, -61, 94, 156, d, 32) +
      ring(-18, -77, 4, d) +
      ring(10, -77, 4, d) +
      box(-68, -105, 118, 14, d, 6) +
      path(d, 'M-42 -95Q-22 -184 43 -132L48 -95Z') +
      box(-52, -40, 104, 24, '#279eff', 12) +
      path(
        '#279eff',
        shot === 1 ? 'M18 -29Q87 -75 146 -43L137 -14Q91 -42 23 -15Z' : 'M19 -30L88 12L77 31L2 -23Z',
      );
    art =
      ring(-139, -74, 62, c) +
      ring(-186, 44, 97, b) +
      ring(84, 171, 143, b) +
      ring(227, 34, 94, c) +
      box(-500, 100, 1000, 240, b);
    art +=
      shot === 2
        ? group(-120, -15, 0.61, postman) +
          box(34, -20, 138, 215, '#e45539', 22) +
          box(46, 10, 114, 14, d, 4) +
          group(104, -42, 0.85, letter)
        : group(-55, 3, shot === 1 ? 1.35 : 1, postman) + group(-5, 82, 0.88, letter);
  } else if (id === 'cinema') {
    const reel =
      ring(0, 0, 87, d) +
      ring(0, 0, 73, b) +
      [0, 1, 2, 3, 4].map((i) => ring(45 * Math.cos(i * 1.257), 45 * Math.sin(i * 1.257), 18, d)).join('') +
      ring(0, 0, 10, c);
    art = box(-500, -187, 1000, 406, a) + box(-500, 114, 1000, 200, d);
    if (shot === 1)
      art +=
        '<g transform="rotate(-16)">' +
        box(-520, -77, 1040, 154, d) +
        Array.from(
          { length: 20 },
          (_, i) =>
            box(-499 + i * 51, -66, 23, 10, c) +
            box(-499 + i * 51, 55, 23, 10, c) +
            box(-499 + i * 51, -42, 46, 84, a),
        ).join('') +
        box(11, -77, 12, 154, c) +
        '</g>';
    else
      art +=
        (shot === 2
          ? path(c, 'M-48 -1L380 -151V158L-48 19Z') + box(268, -139, 87, 277, '#fff0cf')
          : ring(179, -35, 46, d) +
            path(d, 'M97 120L119 23L200 -17L288 196Z') +
            line('M149 61L34 -47', b, 22)) +
        group(-188, -71, 0.81, reel) +
        group(-58, -74, 0.8, reel) +
        box(-239, -7, 179, 150, d, 17) +
        box(-91, -23, 56, 71, d, 5) +
        ring(-194, 49, 19, b);
  } else if (id === 'campaign') {
    const book = path(c, 'M-148 95L-44 75L0 90L87 80L145 121L13 141L-148 125Z') + line('M0 90L14 139', a, 3);
    art = box(-440, 83, 880, 350, b) + book;
    if (shot === 1) art += path('#ffe5a7', 'M35 -74L141 108H-92Z') + book;
    if (shot > 0)
      art +=
        box(-211, 96, 123, 15, d, 7) +
        line(shot === 1 ? 'M-152 95L-174 -132L38 -120' : 'M-152 95L-189 42L-86 55', d, 16) +
        group(
          shot === 1 ? 38 : -83,
          shot === 1 ? -110 : 57,
          shot === 1 ? 1 : 0.66,
          path(d, 'M-19 -19H19L47 26H-47Z') + box(-34, 25, 69, 6, c),
        );
    else art += box(-54, -138, 120, 120, a, 60) + ring(6, -78, 51, b) + ring(6, -78, 39, d);
  } else {
    const roof =
      path(c, 'M-44 0H43V68H-44Z') + path('#df6e49', 'M-61 0L-8 -49L58 0Z') + box(-21, 17, 21, 51, a);
    const bridge =
      path(c, 'M-197 126Q0 -169 197 126L169 126Q0 -71 -169 126Z') +
      line('M-118 38L-102 52M-53 -13L-41 11M23 -22L21 6M86 8L73 27M145 64L123 75', '#b16746', 5);
    art =
      ring(103, -93, 68, c) +
      path(b, 'M-500 -95L-246 32L-72 -101L90 45L188 -54L500 -99V172H-500Z') +
      box(-500, 94, 1000, 215, a);
    art +=
      shot === 1
        ? group(33, 4, 2.26, bridge)
        : group(-161, shot === 2 ? -66 : 38, shot === 2 ? 2 : 0.81, roof) +
          group(191, shot === 2 ? -45 : 24, shot === 2 ? 1.65 : 1, roof) +
          group(0, shot === 2 ? 41 : 0, shot === 2 ? 0.65 : 1, bridge);
    art += line('M-116 149H4M81 160H172M-34 175H38', c, 3);
  }
  const y = h / 2;
  const label = (x: number, y: number, txt: string, size: number) =>
    '<text fill="#fff4d6" font-family="sans-serif" x="' +
    x +
    '" y="' +
    y +
    '" font-size="' +
    size +
    '">' +
    txt +
    '</text>';
  return {
    w,
    h,
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w +
      '" height="' +
      h +
      '" viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '">' +
      box(0, 0, w, h, d) +
      box(0, y - 190, w, 380, id === 'campaign' || id === 'cinema' ? a : b) +
      group(w / 2, y, 1, art) +
      box(0, 0, w, y - 186, d) +
      box(0, y + 186, w, y - 186, d) +
      label(
        32,
        y - 215,
        'WIND    /    STUDY   0' + (shot + 1) + '     ·     ' + ratio + '     /     DEMO',
        18,
      ) +
      label(32, y + 236, targets[id][shot], 24) +
      (h > w
        ? label(32, 123, trials[id].title, 46) +
          label(32, 184, trials[id].style + '   /   ' + trials[id].label, 24) +
          label(32, 788, trials[id].shots[shot], 26) +
          box(32, 857, w - 64, 4, a) +
          box(32, 857, (w - 64) * [0.3, 0.7, 1][shot], 4, c) +
          label(32, 904, ['00 — 03 s', '03 — 07 s', '07 — 10 s'][shot], 20)
        : '') +
      '</svg>',
  };
}
