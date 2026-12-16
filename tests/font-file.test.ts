/**
 * lib/font-file — 从字体文件里读字宽、行高比例、真实字体名。用现造的小字体,不依赖机器上装了什么。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { assFontName, pickFontFace, readFontFaces } from '@/lib/font-file';
import { writeBoxFont } from './helpers/box-font';

let dir = '';
const at = (n: string) => path.join(dir, n);
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'font-file-'));
  writeBoxFont(at('one.ttf'), [{ family: 'Box Sans', full: 'Box Sans Regular', ps: 'BoxSans-Regular' }]);
  writeBoxFont(at('old.ttf'), [{ family: 'Old Box', ps: 'OldBox', cmap4: true, ratio: 1.1 }]);
  writeBoxFont(at('NotoBoxCJK-Regular.ttc'), [
    { family: 'Box Sans Mono CJK SC', ps: 'BoxSansMonoCJKsc-Regular' },
    { family: 'Box Sans CJK JP', ps: 'BoxSansCJKjp-Regular' },
    { family: 'Box Sans CJK KR', ps: 'BoxSansCJKkr-Regular' },
    { family: 'Box Sans CJK SC', ps: 'BoxSansCJKsc-Regular' },
  ]);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('读字体文件', () => {
  it('字宽、行高比例、名字', () => {
    const [f] = readFontFaces(at('one.ttf'));
    expect([f.advance(0x4e00), f.advance(0x41), f.advance(0x20)]).toEqual([1, 0.5, 0.3]);
    expect(f.lineRatio).toBeCloseTo(1.448, 3);
    expect([f.family, f.fullName, f.psName]).toEqual(['Box Sans', 'Box Sans Regular', 'BoxSans-Regular']);
  });
  it('两张表写的行高不一样时,认 OS/2 的 win 值 —— libass 就是按它换算字号的', () => {
    writeBoxFont(at('two.ttf'), [{ family: 'Two', ps: 'Two', ratio: 1.448, hheaRatio: 1 }]);
    expect(readFontFaces(at('two.ttf'))[0].lineRatio).toBeCloseTo(1.448, 3);
  });
  it('字体里没有的字返回 null,不是 0(0 会让排版以为它不占地方)', () => {
    expect(readFontFaces(at('one.ttf'))[0].advance(0xac00)).toBeNull();
  });
  it('老字体的 format 4 字符表也认', () => {
    const [f] = readFontFaces(at('old.ttf'));
    expect([f.advance(0x20), f.advance(0x21), f.advance(0x7e), f.advance(0x4e00), f.advance(0x4e10)]).toEqual([0.3, 0.5, 0.5, 1, 1]);
    expect([f.advance(0x1f), f.advance(0x7f), f.advance(0x4e11), f.advance(0x20000)]).toEqual([null, null, null, null]);
    expect(f.lineRatio).toBeCloseTo(1.1, 3);
  });
  it('不是字体 / 不存在 / 空路径 → 空数组,不抛错', () => {
    fs.writeFileSync(at('junk.ttf'), Buffer.from('not a font at all, just text'));
    fs.writeFileSync(at('cut.ttf'), fs.readFileSync(at('one.ttf')).subarray(0, 400));
    for (const p of [at('junk.ttf'), at('cut.ttf'), at('nope.ttf'), '', null, undefined]) expect(readFontFaces(p), String(p)).toEqual([]);
    expect(pickFontFace(at('junk.ttf'), 'zh')).toBeNull();
  });
});

describe('字体集合(.ttc)按语种挑字形,名字用字体自己的', () => {
  const pick = (l?: string | null) => pickFontFace(at('NotoBoxCJK-Regular.ttc'), l)?.family;
  it('中文 → SC,日文 → JP,韩文 → KR;分不出语种按 SC;等宽款不选', () => {
    expect([pick('zh'), pick('ja'), pick('ko'), pick('en'), pick(null)]).toEqual(
      ['Box Sans CJK SC', 'Box Sans CJK JP', 'Box Sans CJK KR', 'Box Sans CJK SC', 'Box Sans CJK SC']);
  });
  it('**写进样式的字体名不是文件名** —— 官方镜像里「NotoSansCJK-Regular」这个名字对不上任何一款字体', () => {
    const f = at('NotoBoxCJK-Regular.ttc');
    expect(assFontName(pickFontFace(f, 'zh'), f)).toBe('Box Sans CJK SC');
  });
  it('OTF(CFF)用 PostScript 名,TrueType 用全名;读不出就退回文件名;去掉样式行的分隔符', () => {
    const [tt] = readFontFaces(at('one.ttf'));
    expect(assFontName(tt)).toBe('Box Sans Regular');
    expect(assFontName({ ...tt, isCff: true })).toBe('BoxSans-Regular');
    expect(assFontName(null, '/x/Foo-Bar.otf')).toBe('Foo-Bar');
    expect(assFontName({ ...tt, fullName: "A,B:C'{D}" })).not.toMatch(/[,:'{}]/);
  });
});
