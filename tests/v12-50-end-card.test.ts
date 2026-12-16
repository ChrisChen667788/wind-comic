/**
 * v12.50 — 结构化片尾卡(CTA 文字走后期烧录,根治模型烤乱码)。
 * 纯模块 lib/end-card:布局随画布缩放 + 文字排版 + filter 串组装。真渲染的检查在 text-burn-render.test.ts。
 */
import { describe, it, expect } from 'vitest';
import { buildEndCardAss, buildEndCardVf, endCardLayout, layoutEndCardText } from '@/lib/end-card';
import { blockHeight, escapeFilterPath, textFont } from '@/lib/ass-text';

const font = textFont(null);   // 不指定字体文件:字宽走估算

describe('v12.50 · end-card 纯函数', () => {
  it('布局随画布缩放:竖屏字号按高度算、横屏更小', () => {
    const v = endCardLayout(720, 1280);  // 竖屏
    const h = endCardLayout(1280, 720);  // 横屏
    expect(v.titleSize).toBeGreaterThan(0);
    expect(v.sloganSize).toBeGreaterThan(0);
    expect(v.titleSize).toBeGreaterThan(v.sloganSize); // 主标比副标大
    // 竖屏 1280 高 × 0.058 ≈ 74;横屏 720 高 × 0.095 ≈ 68
    expect(v.titleSize).toBe(Math.round(1280 * 0.058));
    expect(h.titleSize).toBe(Math.round(720 * 0.095));
  });

  it('滤镜里的路径:转义冒号(Win 盘符)与反斜杠', () => {
    expect(escapeFilterPath('C:\\fonts\\a.ttc')).toBe('C\\:/fonts/a.ttc');
    expect(escapeFilterPath('/System/Fonts/STHeiti Light.ttc')).toBe('/System/Fonts/STHeiti Light.ttc');
  });

  it('buildEndCardVf:文字在 ASS 文件里(绝不内联进命令)、字体目录单引号包裹、含点缀线与 format', () => {
    const vf = buildEndCardVf({ w: 720, h: 1280, assFile: '/tmp/a b/card.ass', fontsDir: '/tmp/a b/fonts', bg: 'blur' });
    expect(vf).toContain("subtitles='/tmp/a b/card.ass':fontsdir='/tmp/a b/fonts'");
    expect(vf).toContain('drawbox=');          // 玫瑰点缀线
    expect(vf).toContain('gblur=sigma=16');     // blur 背景
    expect(vf).toContain('crop=720:1280');      // 放大裁满
    expect(vf.endsWith('format=yuv420p')).toBe(true);
    expect(vf).not.toContain('drawtext');       // drawtext 会吃掉文案里的 %
  });

  it('点缀线水平居中:x 是算好的数,不用 drawbox 表达式(它的 w 是方框自己的宽)', () => {
    const vf = buildEndCardVf({ w: 720, h: 1280, assFile: '/c.ass', fontsDir: null, bg: 'solid' });
    const [, x, w] = vf.match(/drawbox=x=(\d+):y=\d+:w=(\d+)/)!.map(Number);
    expect(x * 2 + w).toBeGreaterThanOrEqual(719);
    expect(x * 2 + w).toBeLessThanOrEqual(721);
  });

  it('bg=solid:不 scale/blur 背景(纯色卡),仍可叠字', () => {
    const vf = buildEndCardVf({ w: 1280, h: 720, assFile: '/c.ass', fontsDir: null, bg: 'solid' });
    expect(vf).not.toContain('gblur');
    expect(vf).not.toContain('crop=');
    expect(vf).toContain("subtitles='/c.ass'");
  });

  it('短标题:位置和字号与折行之前一样;只给 slogan 不给 title:只有副标', () => {
    const L = endCardLayout(720, 1280);
    expect(layoutEndCardText({ w: 720, h: 1280, title: '会是你吗?', font })).toMatchObject([{ rows: ['会是你吗?'], px: L.titleSize, top: L.titleY }]);
    expect(layoutEndCardText({ w: 720, h: 1280, slogan: '熬夜肌救星', font })).toMatchObject([{ rows: ['熬夜肌救星'], px: L.sloganSize, top: L.sloganY }]);
  });

  it('标题从 1 个字到 60 个字:都不压到点缀线,也不顶出上沿', () => {
    const long = '心动就试试山茶花精华水,下一个惊喜就是你自己。'.repeat(3);
    for (const [w, h] of [[720, 1280], [1280, 720], [1080, 1080]]) for (let n = 1; n <= 60; n++) {
      const [t] = layoutEndCardText({ w, h, title: long.slice(0, n), font });
      expect(t.top + blockHeight(t.rows.length, t.px), `${w}x${h} ${n} 字`).toBeLessThan(endCardLayout(w, h).accentY);
      expect(t.top, `${w}x${h} ${n} 字`).toBeGreaterThanOrEqual(h * 0.06);
    }
  });

  it('文案里的花括号、反斜杠、百分号都按字面画出来', () => {
    const ass = buildEndCardAss({ w: 720, h: 1280, durSec: 3, title: '减50%{\\b1}', font });
    const ev = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toContain('减50%｛＼b1｝');
  });
});
