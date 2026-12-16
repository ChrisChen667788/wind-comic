/**
 * Sprint B.4 — 片头/片尾 filter 生成器单测
 *
 * 不打 ffmpeg 二进制(那需要真实文件 + 真 codec), 只锁住 filter 字符串语义:
 *   · intro 有 cover → scale + crop + drawbox 暗化 + 标题淡入 + brand
 *   · intro 无 cover → 退到 color 黑底
 *   · outro 默认包含 brand + title + character roster (≤6)
 *   · 文字按画面宽度排好(真渲染的检查在 text-burn-render.test.ts)
 *   · duration 常量与 ROADMAP 决策值锁住
 */

import { describe, it, expect } from 'vitest';
import {
  buildIntroFilters,
  buildOutroFilters,
  layoutIntroText,
  layoutOutroText,
  INTRO_DURATION_S,
  OUTRO_DURATION_S,
  INTRO_OUTRO_RESOLUTION,
} from '@/services/intro-outro';
import { blockHeight, escapeAssText, textFont } from '@/lib/ass-text';

const font = textFont(null);
const TEXT = "subtitles='/t/x.ass'";

describe('片名里的特殊字符', () => {
  it('引号、冒号、百分号原样保留;花括号和反斜杠(ASS 指令)换成全角;换行变空格', () => {
    expect(escapeAssText("8:30 PM — it's 50% done")).toBe("8:30 PM — it's 50% done");
    expect(escapeAssText('a%{pts}b{x}\\N')).toBe('a%｛pts｝b｛x｝＼N');
    expect(escapeAssText('line1\nline2\r\nline3')).toBe('line1 line2 line3');
  });
});

describe('片头(Sprint B.4)', () => {
  it('有封面:铺满 + 压暗 + 文字 + 静音音轨', () => {
    const joined = buildIntroFilters({ textFilter: TEXT, hasCover: true }).join('\n');
    expect(joined).toContain('scale=1920:1080');
    expect(joined).toContain('crop=1920:1080');
    expect(joined).toContain('black@0.45'); // 暗化遮罩
    expect(joined).toContain(`[bgdim]${TEXT}[vout]`);
    expect(joined).toContain('anullsrc');
    expect(joined).toContain('[aout]');
  });
  it('没有封面:纯黑底', () => {
    const joined = buildIntroFilters({ textFilter: TEXT, hasCover: false, duration: 3 }).join('\n');
    expect(joined).toContain('color=c=black');
    expect(joined).not.toContain('scale=1920:1080'); // 没有 input 视频, 不需要 scale
    expect(joined).toContain(':d=3');
    expect(joined).toContain('atrim=0:3');
  });
  it('短片名:一行 72px,0.6 秒淡入;品牌 0.4 秒后出现', () => {
    const [t, b] = layoutIntroText({ title: '雨夜重逢', brand: 'Wind Comic', font });
    expect(t).toMatchObject({ rows: ['雨夜重逢'], px: 72, fadeInSec: 0.6 });
    expect(t.startSec ?? 0).toBe(0);
    expect(b).toMatchObject({ rows: ['by Wind Comic'], startSec: 0.4 });
  });
  it('长片名:折两行、往上长,不压到品牌那行', () => {
    const [t, b] = layoutIntroText({ title: '重生之我在古代开咖啡馆后全京城的达官贵人都来排队等我上菜', brand: 'Wind Comic', font });
    expect(t.rows).toHaveLength(2);
    expect(t.top + blockHeight(2, t.px)).toBeLessThan(b.top);
  });
});

describe('片尾(Sprint B.4)', () => {
  const text = (n: number, title = '雨夜重逢') => layoutOutroText({ title, brand: 'Wind Comic', characters: Array.from({ length: n }, (_, i) => ({ name: `角色${i + 1}` })), font });
  it('品牌 + 作品名 + 角色名单', () => {
    const [brand, title, roster] = text(3);
    expect(brand.rows).toEqual(['Made by Wind Comic']);
    expect(title.rows).toEqual(['「雨夜重逢」']);
    expect(roster.rows.join('')).toMatch(/角色1.*角色2.*角色3/);
    expect(buildOutroFilters({ textFilter: TEXT }).join('\n')).toContain(`[bg]${TEXT}[vout]`);
  });
  it('名单最多 6 个;没有角色就没有名单', () => {
    const all = text(10)[2].rows.join('');
    expect(all).toContain('角色6');
    expect(all).not.toContain('角色7');
    expect(text(0)).toHaveLength(2);
  });
});

describe('Sprint B.4 design constants', () => {
  it('INTRO_DURATION_S = 1.5 (ROADMAP §B.4)', () => {
    expect(INTRO_DURATION_S).toBe(1.5);
  });

  it('OUTRO_DURATION_S = 2.0 (ROADMAP §B.4)', () => {
    expect(OUTRO_DURATION_S).toBe(2.0);
  });

  it('output resolution is 1920x1080', () => {
    expect(INTRO_OUTRO_RESOLUTION.width).toBe(1920);
    expect(INTRO_OUTRO_RESOLUTION.height).toBe(1080);
  });
});
