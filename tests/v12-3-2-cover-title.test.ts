/**
 * v12.3.2 — 封面标题烧入(阶段二十二):标题版式 / 底框 / 字体候选 纯逻辑。
 */
import { describe, it, expect } from 'vitest';
import { buildCoverTitleVf, coverFontCandidates, layoutCoverTitle } from '@/lib/cover-title-burn';
import { textFont } from '@/lib/ass-text';
import { cjkFontCandidates } from '@/lib/text-control';
import { getTitleSafeArea } from '@/lib/cover-candidates';

const safe = getTitleSafeArea();

const font = textFont(null);
const lay = (w: number, h: number, title: string) => layoutCoverTitle({ w, h, title, safeArea: safe, font });

describe('v12.3.2 · 封面标题版式', () => {
  it('短标题一行:字号随图高 ~4.5%(1920 → ~86),从安全区顶部排起', () => {
    const { block } = lay(1080, 1920, '风起');
    expect(block).toMatchObject({ rows: ['风起'], px: Math.round(1920 * 0.045), top: 1920 * safe.topPct / 100 });
  });
  it('小图用小字号 —— 原来不管图多大都按 1920 高算', () => {
    expect(lay(720, 1280, '风起').block.px).toBe(Math.round(1280 * 0.045));
  });
  it('18 个字:折成两行,字号不缩(而不是挤成一行小字)', () => {
    const { block } = lay(1080, 1920, '被总裁误认成替身的那三百六十五天啊呀');
    expect(block.rows).toHaveLength(2);
    expect(block.px).toBe(Math.round(1920 * 0.045));
  });
  it('1 到 60 个字:文字连同底框都在安全区宽度里、在图里', () => {
    const long = '重生之我在古代开咖啡馆后全京城的达官贵人都来排队等我上菜'.repeat(3);
    for (const [w, h] of [[720, 1280], [1080, 1920], [1280, 720]]) for (let n = 1; n <= 60; n++) {
      const { block, box } = lay(w, h, long.slice(0, n));
      expect(box.w, `${w}x${h} ${n} 字`).toBeLessThanOrEqual(Math.ceil(w * safe.widthPct / 100) + 1);
      expect(box.x).toBeGreaterThanOrEqual(Math.floor(w * safe.leftPct / 100) - 1);
      expect(box.y + box.h).toBeLessThan(h * (safe.topPct + safe.heightPct + 1) / 100);
      expect(block.rows.join('')).toBe(long.slice(0, n));
    }
  });
  it('底框 + 文字:文字在文件里,不内联', () => {
    const f = buildCoverTitleVf({ x: 1, y: 2, w: 3, h: 4 }, '/t/title.ass', '/t/fonts');
    expect(f).toBe("drawbox=x=1:y=2:w=3:h=4:color=black@0.5:t=fill,subtitles='/t/title.ass':fontsdir='/t/fonts'");
  });

  it('coverFontCandidates:env 优先 + 含 macOS/Linux CJK 字体', () => {
    const prev = process.env.COVER_FONT_FILE;
    process.env.COVER_FONT_FILE = '/my/font.ttf';
    const list = coverFontCandidates();
    expect(list[0]).toBe('/my/font.ttf');
    expect(list.some((p) => p.includes('PingFang'))).toBe(true);
    expect(list.some((p) => p.includes('NotoSansCJK'))).toBe(true);
    expect(list.slice(1), '其余与字幕、片尾卡同一份清单').toEqual(cjkFontCandidates());
    if (prev === undefined) delete process.env.COVER_FONT_FILE; else process.env.COVER_FONT_FILE = prev;
  });
  it('**官方镜像(Alpine)放字体的目录在清单里** —— 原来不在,镜像出的片一直没有字幕', () => {
    expect(cjkFontCandidates()).toContain('/usr/share/fonts/noto/NotoSansCJK-Regular.ttc');
  });
});
