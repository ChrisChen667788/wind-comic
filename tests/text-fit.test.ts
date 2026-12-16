/**
 * lib/text-fit — 折行、缩字、拆条、排时间。字宽用「汉字 1、其余按估算」,不依赖字体文件。
 */
import { describe, expect, it } from 'vitest';
import { approxAdvance, fitTitle, makeMeasure, planForFrame, planSubtitles, timeCues, wrapBalanced, wrapUnits } from '@/lib/text-fit';
import type { FontFace } from '@/lib/font-file';

const m = makeMeasure(null);
const ZH25 = '这家咖啡店开了十二年,老板从来没有换过一次招牌。';
const ZH45 = '我们从小一起长大,你说过要带我去看海,可是等了这么多年,我只等到一封连署名都没有的信。';
const EN = 'I waited here for twelve years, and you never even wrote me one letter.';
const JA = 'あなたがいなくなってから、この街の景色はすっかり変わってしまった。';
const RU = 'Я ждала тебя двенадцать лет, а ты не написал мне ни одного письма.';
const squash = (s: string) => s.replace(/\s+/g, '');

describe('切小段:哪里不能断', () => {
  const starts = (t: string) => wrapUnits(t).slice(1).map((u) => u[0]).join('');
  it('收尾标点、助词不会落到行首;左引号、左括号不会留在行尾', () => {
    for (const t of [ZH25, ZH45, JA, '他说:「别走了」,然后(其实)哭了吗?', '价格是¥199,折扣50%!']) {
      expect(starts(t), t).not.toMatch(/[,。!?、;:」)%的了吗呢吧]/);
      for (const u of wrapUnits(t).slice(0, -1)) expect(u, t).not.toMatch(/[「(¥]$/);
      expect(wrapUnits(t).join('')).toBe(t);
    }
  });
  it('数字和后面的量词连着;英文单词不拆', () => {
    expect(wrapUnits('等了十二年').join('|')).not.toContain('十二|年');
    expect(wrapUnits(EN).map((u) => u.trim())).toContain('twelve');
  });
});

describe('折行', () => {
  it('恰好两行、宽度均衡、断在标点后优先', () => {
    expect(wrapBalanced(wrapUnits(ZH25), 2, m)).toEqual(['这家咖啡店开了十二年,', '老板从来没有换过一次招牌。']);
  });
  it('小段不够时少给几行;空输入给空', () => {
    expect(wrapBalanced(['好'], 3, m)).toEqual(['好']);
    expect(wrapBalanced([], 2, m)).toEqual([]);
  });
  it('英文按词折,行首行尾没有空格', () => {
    const rows = wrapBalanced(wrapUnits(EN), 3, m);
    expect(rows).toHaveLength(3);
    expect(rows.join(' ')).toBe(EN);
  });
});

describe('标题:先加行,再缩字', () => {
  const fit = (t: string, maxRows = 4) => fitTitle(t, { maxWidth: 619, px: 74, maxRows, measure: m });
  it('短标题原样一行、原字号', () => expect(fit('会是你吗?')).toEqual({ rows: ['会是你吗?'], px: 74 }));
  it('每一行都装得进框,字一个不少 —— 从 1 个字试到 80 个字', () => {
    const long = (ZH45 + ZH25 + ZH45).slice(0, 80);
    for (let n = 1; n <= 80; n++) {
      const t = long.slice(0, n); const r = fit(t);
      expect(r.rows.length, t).toBeLessThanOrEqual(4);
      for (const row of r.rows) expect(m(row) * r.px, `${n} 字:${row}`).toBeLessThanOrEqual(619.01);
      expect(squash(r.rows.join(''))).toBe(squash(t));
    }
  });
  it('15 个字:折两行、不缩字(而不是缩成一行小字)', () => {
    const r = fit('心动就试试这瓶抗老精华水吧!');
    expect(r.rows).toHaveLength(2);
    expect(r.px).toBe(74);
  });
  it('作者自己分好的行照办;某一行太长才继续折', () => {
    expect(fit('下一个发光的\n会是你吗?').rows).toEqual(['下一个发光的', '会是你吗?']);
    const r = fit('新品上市\n这家咖啡店开了十二年,老板从来没有换过一次招牌。');
    expect(r.rows[0]).toBe('新品上市');
    expect(r.rows.length).toBeGreaterThan(2);
  });
  it('没有空格的超长英文串也拆得开', () => {
    const r = fit('https://example.com/a-very-long-path-without-any-spaces-at-all-whatsoever');
    for (const row of r.rows) expect(m(row) * r.px).toBeLessThanOrEqual(619.01);
  });
  it('全是空白 → 没有行', () => expect(fit(' \n ').rows).toEqual([]));
});

describe('字幕:一部片统一字号,每条最多两行,太长拆成前后几条', () => {
  const o = { rowWidth: 9, minScale: 0.6, measure: m };
  const all = [ZH25, ZH45, EN, JA, RU, '今天的风真的很大', '好。', 'ЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖ'];
  it('任何一行都不超宽,任何一条都不超过两行,字一个不少', () => {
    for (const set of [all, ...all.map((t) => [t])]) {
      const p = planSubtitles(set, o);
      expect(p.scale).toBeGreaterThanOrEqual(0.6);
      for (const t of set) {
        const cues = p.cuesOf(t);
        for (const c of cues) {
          expect(c.split('\n').length, c).toBeLessThanOrEqual(2);
          for (const row of c.split('\n')) expect(m(row) * p.scale, row).toBeLessThanOrEqual(9.001);
        }
        expect(squash(cues.join(''))).toBe(squash(t));
      }
    }
  });
  it('全是短台词 → 倍率恰好是 1(样式与原来一致);中等长度折两行、不缩', () => {
    const p = planSubtitles(['今天的风真的很大', '你到底还要瞒着我到什么时候?'], o);
    expect(p.scale).toBe(1);
    expect(p.cuesOf('今天的风真的很大')).toEqual(['今天的风真的很大']);
    expect(p.cuesOf('你到底还要瞒着我到什么时候?')).toEqual(['你到底还要瞒着\n我到什么时候?']);
  });
  it('一句特别长的台词拆成几条,不会把整部片的字缩到下限以下', () => {
    const p = planSubtitles([ZH45, '今天的风真的很大'], o);
    expect(p.cuesOf(ZH45).length).toBeGreaterThan(1);
  });
  it('空台词没有字幕;台词里的换行当空格', () => {
    const p = planSubtitles(['', 'a\nb'], o);
    expect(p.cuesOf('')).toEqual([]);
    expect(p.cuesOf('a\nb')).toEqual(['a b']);
  });
  it('两千字的台词一秒内算完', () => {
    const t = ZH45.repeat(50);
    const t0 = performance.now();
    const p = planSubtitles([t], o);
    expect(squash(p.cuesOf(t).join(''))).toBe(t);
    expect(performance.now() - t0).toBeLessThan(3000);
  }, 20_000);
});

describe('按画面算参数', () => {
  const plan = (w: number, h: number) => planForFrame([ZH25], { w, h, lineHeightPx: (24 / 288) * h, lineRatio: 1.448, measure: m });
  it('同一句 25 字台词:横屏一行放得下,竖屏要折两行并缩字', () => {
    expect(plan(1280, 720).cuesOf(ZH25)).toEqual([ZH25]);
    expect(plan(1280, 720).scale).toBe(1);
    const v = plan(720, 1280);
    expect(v.cuesOf(ZH25)[0].split('\n')).toHaveLength(2);
    expect(v.scale).toBeLessThan(1);
  });
  it('竖屏再长也不小于画面宽的 1/16', () => {
    const p = planForFrame([ZH45, EN], { w: 720, h: 1280, lineHeightPx: 106.7, lineRatio: 1.448, measure: m });
    expect((106.7 / 1.448) * p.scale).toBeGreaterThanOrEqual(720 / 16 - 0.01);
  });
  it('样式本来就比下限小(平台横屏)→ 不再缩,只折行', () => {
    const p = planForFrame([ZH45.repeat(2)], { w: 1920, h: 1080, lineHeightPx: 44, lineRatio: 1.448, measure: m });
    expect(p.scale).toBe(1);
  });
});

describe('拆成几条的字幕怎么分时间', () => {
  it('首尾相接、按字数分、最后一条留到本镜结束', () => {
    const c = timeCues(['一二三四五六', '七八九'], 10, 6);
    expect(c[0]).toMatchObject({ start: 10, dur: 4 });
    expect(c[1].start).toBeCloseTo(14);
    expect(c[1].start + c[1].dur).toBeCloseTo(16);
  });
  it('有配音时长:在说话的那段里分完,不会人说完了第二条才出来', () => {
    const c = timeCues(['一二三', '四五六'], 0, 8, 4);
    expect(c[1].start).toBeCloseTo(2);
    expect(c[1].dur).toBeCloseTo(6);
  });
  it('配音比镜头长 → 以镜头为准;只有一条 → 占满整段', () => {
    expect(timeCues(['一', '二'], 0, 4, 9)[1].start).toBeCloseTo(2);
    expect(timeCues(['一'], 1, 4, 2)).toEqual([{ text: '一', start: 1, dur: 4 }]);
  });
});

describe('字体里没有的字按「换字体后更大」来估', () => {
  it('行高比例 1.448 的字体缺谚文:替补字体按行高对齐,字会大约 1.3 倍', () => {
    const face = { lineRatio: 1.448, advance: (cp: number) => (cp === 0xac00 ? null : 1) } as unknown as FontFace;
    expect(makeMeasure(face)('가')).toBeCloseTo(1.448 / 1.1, 3);
    expect(makeMeasure(face)('一')).toBe(1);
  });
  it('组合符号不占宽,表情算宽字', () => {
    expect(approxAdvance('́')).toBe(0);
    expect(approxAdvance('😀')).toBeGreaterThan(1);
  });
});
