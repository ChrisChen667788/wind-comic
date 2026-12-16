/**
 * 往画面里烧的字:真的渲染一遍,数像素。
 *
 * 原来五处(字幕、片头片尾卡、封面标题、品牌片头、平台导出)都没看过画面宽度,竖屏超过九个来字就从左右切掉;
 * 而且 ffmpeg 退出码是 0,不看画面发现不了。所以这里不检查命令长什么样,只检查画出来的结果:
 * 字离左右边都有距离、最多几行、一个字不少。字体是现造的「每个字一个实心方块」,不依赖机器上装了什么字体。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';
import { BOX_AREA, writeBoxFont } from './helpers/box-font';

const ff = resolveFFmpegPath();
const HAS_LIBASS = (() => {
  try { return /\bsubtitles\b/.test(execFileSync(ff, ['-hide_banner', '-filters'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()); } catch { return false; }
})();
const SLOW = 180_000;
const run = (args: string[]) => execFileSync(ff, ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });

let dir = '';
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'text-burn-'));
  writeBoxFont(path.join(dir, 'box.ttf'), [{ family: 'Box Sans', ps: 'BoxSans-Regular' }]);
  vi.stubEnv('CJK_FONT_FILE', path.join(dir, 'box.ttf'));
  vi.stubEnv('COVER_FONT_FILE', '');
  vi.stubEnv('SUBTITLE_FONT_FILE', '');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

function clip(w: number, h: number, dur: number): string {
  const p = path.join(dir, `clip-${w}x${h}-${dur}.mp4`);
  if (!fs.existsSync(p)) run(['-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:r=24:d=${dur}`, '-f', 'lavfi', '-i', `anullsrc=r=44100:cl=stereo:d=${dur}`, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', p]);
  return p;
}

interface Ink { left: number; right: number; rows: Array<[number, number]>; area: number; w: number; h: number }
/** 取一帧,量亮的部分:左右边界、分成几行(横向空白隔开)、总面积。 */
function ink(file: string, at: number, w: number, h: number, floor = 190): Ink {
  const px = run([...(at ? ['-ss', String(at)] : []), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  expect(px.length, '窗口自证:取到了一整帧').toBe(w * h);
  let left = w; let right = -1; let area = 0;
  const rows: Array<[number, number]> = []; let open = -1;
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0; x < w; x++) if (px[y * w + x] >= floor) { n++; if (x < left) left = x; if (x > right) right = x; }
    area += n;
    if (n && open < 0) open = y;
    if (!n && open >= 0) { if (y - open > 5) rows.push([open, y]); open = -1; }
  }
  if (open >= 0) rows.push([open, h]);
  return { left, right, rows, area, w, h };
}
/** 左右都要留出至少 2.5% 的边;左右大致对称(居中)。 */
function expectInside(i: Ink, label: string) {
  expect(i.right, `${label}:窗口自证,画面里有字`).toBeGreaterThan(0);
  expect(i.left, `${label}:左边离画面边`).toBeGreaterThanOrEqual(i.w * 0.025);
  expect(i.w - 1 - i.right, `${label}:右边离画面边`).toBeGreaterThanOrEqual(i.w * 0.025);
  expect(Math.abs(i.left - (i.w - 1 - i.right)), `${label}:居中`).toBeLessThan(i.w * 0.06);
}
/** 行高 ÷ 0.9 = 字身高 → 由面积反推画了几个汉字方块。 */
const boxes = (i: Ink) => i.area / (BOX_AREA * ((i.rows[0][1] - i.rows[0][0]) / 0.9) ** 2);

const L8 = '今天的风真的很大';
const L24 = '这家咖啡店开了十二年老板从来没有换过一次招牌呢';
const L44 = '我们从小一起长大你说过要带我去看海可是等了这么多年我只等到一封连署名都没有的信真是可笑';

describe.skipIf(!HAS_LIBASS)('成片字幕(composeVideo 真合成)', () => {
  afterEach(() => vi.restoreAllMocks());
  /** 真合成一部片,返回成片和**最后一次**写下的字幕文件(时间轴定稿后那份)。 */
  async function film(aspect: string, w: number, h: number, dialogues: string[], extra: Record<string, unknown> = {}) {
    const { composeVideo } = await import('@/services/video-composer');
    const written: Record<string, string> = {};
    const real = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((f: any, d: any, o: any) => { if (/subtitles\.(srt|ass)$/.test(String(f))) written[path.extname(String(f))] = String(d); return real(f, d, o); }) as any);
    const r = await composeVideo({
      clips: dialogues.map((dialogue, i) => ({ shotNumber: i + 1, videoUrl: clip(w, h, 4), duration: 4, dialogue, transition: 'cut' })),
      aspect, outputDir: dir, ...extra,
    } as any);
    expect(fs.existsSync(r.outputPath)).toBe(true);
    return { file: r.outputPath, srt: written['.srt'], ass: written['.ass'] };
  }
  const cuesIn = (srt: string) => [...srt.matchAll(/(\d+):(\d+):(\d+),(\d+) --> (\d+):(\d+):(\d+),(\d+)\n([\s\S]*?)(?=\n\n|\n*$)/g)]
    .map((m) => ({ s: +m[3] + +m[4] / 1000 + +m[2] * 60, e: +m[7] + +m[8] / 1000 + +m[6] * 60, text: m[9] }));

  for (const style of ['clean', 'social', 'bold'] as const) {
    it(`**竖屏 ${style}:8 / 24 / 44 个字的台词都完整出现在画面里**`, async () => {
      const { file, srt } = await film('9:16', 720, 1280, [L8, L24, L44], { captionStyle: style });
      const cues = cuesIn(srt);
      expect(cues.map((c) => c.text.replace(/\n/g, '')).join('')).toBe(L8 + L24 + L44);
      expect(cues.length, '44 个字拆成了前后几条').toBeGreaterThan(3);
      cues.slice(1).forEach((c, k) => expect(c.s, '前一条收了后一条才出来').toBeGreaterThanOrEqual(cues[k].e - 0.002));
      expect(cues[1].s, '第二镜的字幕跟着画面走:转场把它提前了,不是傻等 4 秒').toBeLessThan(3.95);
      const heights: number[] = [];
      for (const c of cues) {
        const i = ink(file, (c.s + c.e) / 2, 720, 1280);
        expectInside(i, `${style}「${c.text}」`);
        expect(i.rows.length).toBe(c.text.split('\n').length);
        expect(i.rows.length).toBeLessThanOrEqual(2);
        expect(i.rows[0][0], '没有顶出画面上沿').toBeGreaterThan(1280 * 0.2);
        expect(Math.abs(boxes(i) - c.text.replace(/\n/g, '').length), `${style}「${c.text}」字数`).toBeLessThan(1.6);
        heights.push(i.rows[0][1] - i.rows[0][0]);
      }
      expect(Math.max(...heights) - Math.min(...heights), '整部片字号一致').toBeLessThanOrEqual(2);
      expect(Math.min(...heights) / 0.9, '竖屏字身高不小于画面宽的 1/16').toBeGreaterThanOrEqual(720 / 16 - 2);
    }, SLOW);
  }

  it('横屏:44 个字折两行,不切;短台词和原来一样大', async () => {
    const { file, srt } = await film('16:9', 1280, 720, [L8, L44]);
    const cues = cuesIn(srt);
    expect(cues).toHaveLength(2);
    const [a, b] = cues.map((c) => ink(file, (c.s + c.e) / 2, 1280, 720));
    expectInside(a, '短'); expectInside(b, '长');
    expect([a.rows.length, b.rows.length]).toEqual([1, 2]);
    const base = (24 / 288) * 720 / 1.448 * 0.9;
    expect(Math.abs(a.rows[0][1] - a.rows[0][0] - base)).toBeLessThanOrEqual(2);
  }, SLOW);

  it('**卡拉 OK:长台词不再缩成小字,舞台提示不进字幕,扫光在说话的那段时间里扫完**', async () => {
    const { file, ass } = await film('9:16', 720, 1280, [`(沉稳)${L24}(音乐渐强)`, L44], { captionStyle: 'karaoke', voiceoverDurations: { 1: 3, 2: 3 } });
    const events = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    const plain = events.map((e) => e.split(',,').pop()!.replace(/\{[^}]*\}/g, '').replace(/\\N/g, '')).join('');
    expect(plain).toBe(L24 + L44);
    const i = ink(file, 1.5, 720, 1280, 150);
    expectInside(i, '扫光');
    expect((i.rows[0][1] - i.rows[0][0]) / 0.9).toBeGreaterThanOrEqual(720 / 16 - 2);
    const second = events.slice(1).map((e) => ({ t: e.split(',').slice(1, 3), cs: [...e.matchAll(/\\kf(\d+)/g)].reduce((a, m) => a + +m[1], 0) }));
    expect(second.length, '第二句拆成了几条').toBeGreaterThan(1);
    expect(second.reduce((a, s) => a + s.cs, 0) / 100, '几条的扫光合起来 = 配音时长').toBeCloseTo(3, 0);
  }, SLOW);

  it('**没人告诉它配音多长也会自己量**(重新合成那条路从来不传):第二条字幕不等到话说完才出来', async () => {
    const wav = path.join(dir, 'vo.mp3');
    run(['-f', 'lavfi', '-i', 'sine=frequency=300:duration=2', '-c:a', 'libmp3lame', wav]);
    const audioUrl = `data:audio/mp3;base64,${fs.readFileSync(wav).toString('base64')}`;
    const { srt } = await film('9:16', 720, 1280, [L44, L8], { voiceoverClips: [{ shotNumber: 1, audioUrl }] });
    const cues = cuesIn(srt).filter((c) => !c.text.includes(L8));
    expect(cues.length).toBeGreaterThan(1);
    expect(cues[cues.length - 1].s, '话说到一半就换下一条(配音 2 秒 → 1 秒左右),不是等到镜头过半').toBeLessThan(1.4);
    expect(cues[cues.length - 1].e, '并留到本镜结束').toBeGreaterThan(3);
  }, SLOW);

  it('**只有一个镜头的卡拉 OK**:按定稿时长重写字幕,折两行、扫光 = 配音时长', async () => {
    const { file, ass } = await film('9:16', 720, 1280, [L24], { captionStyle: 'karaoke', voiceoverDurations: { 1: 3 } });
    const events = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(events).toHaveLength(1);
    expect([...events[0].matchAll(/\\kf(\d+)/g)].reduce((a, m) => a + +m[1], 0)).toBe(300);
    const i = ink(file, 2, 720, 1280, 150);
    expectInside(i, '单镜扫光');
    expect(i.rows).toHaveLength(2);
  }, SLOW);
  it('单镜被调速:扫光字幕跟着定稿时长走(原来只有多镜那条路重写)', async () => {
    const { composeVideo } = await import('@/services/video-composer');
    let ass = ''; const real = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((f: any, d: any, o: any) => { if (String(f).endsWith('subtitles.ass')) ass = String(d); return real(f, d, o); }) as any);
    const r = await composeVideo({ clips: [{ shotNumber: 1, videoUrl: clip(720, 1280, 4), duration: 4, dialogue: L8, transition: 'cut', speedMultiplier: 2 }], aspect: '9:16', captionStyle: 'karaoke', outputDir: dir } as any);
    const end = ass.match(/Dialogue: 0,[^,]+,0:00:(\d+\.\d+)/)!;
    expect(r.totalDuration, '窗口自证:真的被调速了').toBeLessThan(3.9);
    expect(Number(end[1])).toBeCloseTo(r.totalDuration, 0);
  }, SLOW);

  it('只有一个镜头的片子也一样', async () => {
    const { file, srt } = await film('9:16', 720, 1280, [L24]);
    const i = ink(file, 2, 720, 1280);
    expectInside(i, '单镜');
    expect(i.rows).toHaveLength(2);
    expect(cuesIn(srt)[0].text).toContain('\n');
  }, SLOW);
});

describe.skipIf(!HAS_LIBASS)('临时目录', () => {
  afterEach(() => vi.restoreAllMocks());
  it('**自己建的目录合成完就删,成片留着**(原来每次合成都留下片段、配音、字幕);调用方给的目录不动', async () => {
    const { composeVideo } = await import('@/services/video-composer');
    const made: string[] = []; const real = fs.mkdtempSync;
    vi.spyOn(fs, 'mkdtempSync').mockImplementation(((p: any, o: any) => { const d = real(p, o) as unknown as string; if (String(p).includes('qf-compose-')) made.push(d); return d; }) as any);
    const c = (n: number) => ({ shotNumber: n, videoUrl: clip(720, 1280, 1), duration: 1, dialogue: L8, transition: 'cut' });
    for (const clips of [[c(1)], [c(1), c(2)]]) {
      const r = await composeVideo({ clips, aspect: '9:16' } as any);
      expect(fs.existsSync(r.outputPath)).toBe(true);
    }
    await expect(composeVideo({ clips: [{ ...c(1), videoUrl: path.join(dir, 'nope.mp4') }], aspect: '9:16' } as any)).rejects.toThrow();
    expect(made, '窗口自证:三次合成各建了一个').toHaveLength(3);
    expect(made.filter((d) => fs.existsSync(d))).toEqual([]);
    const mine = fs.mkdtempSync(path.join(dir, 'mine-'));
    await composeVideo({ clips: [c(1), c(2)], aspect: '9:16', outputDir: mine } as any);
    expect(fs.existsSync(path.join(mine, 'subtitles.srt'))).toBe(true);
  }, SLOW);
});

describe.skipIf(!HAS_LIBASS)('路径里有特殊字符', () => {
  it('**目录名里有单引号、方括号、百分号、逗号、分号、美元号:照样画得出来**', async () => {
    const odd = path.join(dir, "Tom's [a] 100% 字体,1;2 $x"); fs.mkdirSync(odd, { recursive: true });
    const { assFilter, buildTextAss, shQuoteFilter, textFont } = await import('@/lib/ass-text');
    const { buildSubtitlesFilter } = await import('@/lib/subtitle-burn');
    fs.copyFileSync(path.join(dir, 'box.ttf'), path.join(odd, 'box.ttf'));
    const ass = path.join(odd, 'a.ass'); const srt = path.join(odd, 'a.srt');
    fs.writeFileSync(ass, buildTextAss({ w: 720, h: 300, durSec: 2, font: textFont(path.join(odd, 'box.ttf')), blocks: [{ rows: ['四个汉字'], px: 80, top: 100, color: '0xFFFFFF' }] }));
    fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\n四个汉字\n');
    const black = ['-f', 'lavfi', '-i', 'color=c=black:s=720x300:d=1:r=24'];
    const out = path.join(dir, 'odd.mp4');
    for (const vf of [assFilter(ass, odd), buildSubtitlesFilter(srt, 'default', { fontName: 'Box Sans' }, null, odd)]) {
      run([...black, '-vf', vf, '-pix_fmt', 'yuv420p', out]);
      const i = ink(out, 0.5, 720, 300);
      expect(i.rows, vf).toHaveLength(1);
      expect(Math.abs(boxes(i) - 4), `${vf}:画的是方块字体,不是系统替补字体`).toBeLessThan(0.5);
    }
    if (process.platform !== 'win32') {   // 合成器把滤镜串放进 shell 的双引号里
      const seen = execFileSync('/bin/sh', ['-c', `printf %s "${shQuoteFilter(assFilter(ass, odd))}"`]).toString();
      expect(seen).toBe(assFilter(ass, odd));
    }
  }, SLOW);
});

describe.skipIf(!HAS_LIBASS)('片头片尾文字卡', () => {
  const card = async (w: number, h: number, title: string, slogan?: string) => {
    const { appendEndCard } = await import('@/services/video-composer');
    const r = await appendEndCard(clip(w, h, 1), { title, slogan, w, h, bg: 'solid', solidColor: '0x000000', outputDir: fs.mkdtempSync(path.join(dir, 'card-')) });
    expect(r.appended).toBe(true);
    return ink(r.outputPath, 2.5, w, h);
  };
  it('**竖屏 24 个字的标题:折两行、不切、字数对得上**', async () => {
    const i = await card(720, 1280, L24.slice(0, 22));
    expectInside(i, '竖屏卡');
    expect(i.rows).toHaveLength(2);
    expect(Math.abs(boxes(i) - 22)).toBeLessThan(1.2);
  }, SLOW);
  it('**标题里有 % 也画得出来**(原来整行消失,ffmpeg 还报成功)', async () => {
    const i = await card(720, 1280, '限时立减50%');
    expectInside(i, '百分号');
    expect(i.rows).toHaveLength(1);
  }, SLOW);
  it('横屏 44 个字、外加 30 个字的副标:互不重叠,都在画面里', async () => {
    const i = await card(1280, 720, L44, L44.slice(0, 30));
    expectInside(i, '横屏卡');
    expect(i.rows.length, '标题两行以上 + 副标').toBeGreaterThanOrEqual(3);
    expect(i.rows.every(([a, b], k, all) => k === 0 || a > all[k - 1][1]), '行与行不叠').toBe(true);
  }, SLOW);
  it('点缀线在正中(原来一直贴在最左边)', async () => {
    const { appendEndCard } = await import('@/services/video-composer');
    const r = await appendEndCard(clip(720, 1280, 1), { title: '好', accentColor: '#FFFFFF', w: 720, h: 1280, bg: 'solid', solidColor: '0x000000', outputDir: fs.mkdtempSync(path.join(dir, 'card-')) });
    const px = run(['-ss', '2.5', '-i', r.outputPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
    const y = Math.round(1280 * 0.52) + 1;
    const lit = Array.from(px.subarray(y * 720, (y + 1) * 720)).flatMap((v, x) => (v > 120 ? [x] : []));
    expect(lit.length, '窗口自证:找到了线').toBeGreaterThan(80);
    expect(Math.abs(lit[0] + lit[lit.length - 1] - 719)).toBeLessThanOrEqual(6);
  }, SLOW);
});

describe.skipIf(!HAS_LIBASS)('封面标题', () => {
  const cover = async (w: number, h: number, title: string) => {
    const img = path.join(dir, `cover-${w}x${h}.png`);
    run(['-f', 'lavfi', '-i', `color=c=0x808080:s=${w}x${h}`, '-frames:v', '1', img]);   // 灰底:半透明黑的底框看得出来
    const { burnCoverTitle } = await import('@/services/cover-title-service');
    const r = await burnCoverTitle(img, title, { outputDir: fs.mkdtempSync(path.join(dir, 'cov-')) });
    expect(r).toMatchObject({ burned: true });
    const i = ink(r.outputPath, 0, w, h);
    // 底框(比灰底暗)要正好垫在字下面:四边都比字大一圈,又不出画面
    const px = run(['-i', r.outputPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
    let [l, rt, t, b] = [w, -1, h, -1];
    px.forEach((v, k) => { if (v < 95) { const x = k % w; const y = (k / w) | 0; l = Math.min(l, x); rt = Math.max(rt, x); t = Math.min(t, y); b = Math.max(b, y); } });
    const last = i.rows[i.rows.length - 1][1];
    for (const [gap, side] of [[i.left - l, '左'], [rt - i.right, '右'], [i.rows[0][0] - t, '上'], [b - last, '下']] as const) {
      expect(gap, `${w}x${h} 底框${side}边留白`).toBeGreaterThan(4);
      expect(gap, `${w}x${h} 底框${side}边留白`).toBeLessThan(h * 0.045);
    }
    expect(l).toBeGreaterThan(0); expect(rt).toBeLessThan(w - 1);
    return i;
  };
  it('**按图的真实宽度排:720 宽的封面放 24 个字也不切**(原来不管图多大都按 1080 宽定字号)', async () => {
    for (const [w, h] of [[720, 1280], [1080, 1920], [1280, 720]]) {
      const i = await cover(w, h, L24.slice(0, 22));
      expectInside(i, `${w}x${h}`);
      expect(Math.abs(boxes(i) - 22), `${w}x${h} 字数`).toBeLessThan(1.5);
      expect(i.rows[0][0], '在标题安全区里').toBeGreaterThan(h * 0.1);
      expect(i.rows[i.rows.length - 1][1]).toBeLessThan(h * 0.34);
    }
  }, SLOW);
  it('标题里有 % 也画得出来', async () => {
    expect((await cover(720, 1280, '99%的人不知道')).rows).toHaveLength(1);
  }, SLOW);
});

describe.skipIf(!HAS_LIBASS)('品牌片头片尾', () => {
  it('**30 个字的作品名不切**(项目名的上限就是 30;原来 72px 一行,超过 26 个就出界)', async () => {
    const { generateIntroOutro } = await import('@/services/intro-outro');
    const r = await generateIntroOutro({ title: L44.slice(0, 30), characters: Array.from({ length: 6 }, () => ({ name: L8 })), fontFile: path.join(dir, 'box.ttf'), outputDir: path.join(dir, 'io') });
    const a = ink(r.introPath, 1.4, 1920, 1080); const b = ink(r.outroPath, 1.9, 1920, 1080, 120);
    expectInside(a, '片头'); expectInside(b, '片尾');
    expect(a.rows.length, '作品名两行 + 品牌一行').toBe(3);
    expect(Math.abs(a.left + a.right - 1919)).toBeLessThan(20);
  }, SLOW);
});

describe.skipIf(!HAS_LIBASS)('平台导出的字幕', () => {
  it('**同一份字幕导成竖屏:重新折行,不切**', async () => {
    vi.stubEnv('SUBTITLE_FONT', 'Box Sans');
    try {
      const { exportForPlatform, fitPlatformSubtitles } = await import('@/services/video-export-service');
      const srt = path.join(dir, 'narration.srt');
      fs.writeFileSync(srt, `1\n00:00:00,000 --> 00:00:04,000\n${L44}\n`);
      const r = await exportForPlatform({ inputPath: clip(1280, 720, 4), aspect: '9:16', subtitlePlatform: 'douyin', subtitlePath: srt, outputDir: dir, outName: 'plat' });
      for (const t of [0.8, 3.2]) { const i = ink(r.outputPath, t, r.width, r.height); expectInside(i, `第 ${t} 秒`); expect(i.rows.length).toBeLessThanOrEqual(2); }
      expect(fs.readFileSync(srt, 'utf-8'), '不改用户的字幕文件').toContain(L44);
      // 要缩字才装得下的:画出来的字号就是算出来的那个
      const one = `1\n00:00:00,000 --> 00:00:04,000\n${L44.slice(0, 27)}\n`;
      fs.writeFileSync(srt, one);
      const want = fitPlatformSubtitles(one, { w: 1080, h: 1920, platform: 'kuaishou' })!;
      expect(want.fontSize, '窗口自证:快手样式原字号 60,这句要缩一点').toBeLessThan(59);
      const k = await exportForPlatform({ inputPath: clip(1280, 720, 4), aspect: '9:16', subtitlePlatform: 'kuaishou', subtitlePath: srt, outputDir: dir, outName: 'plat2' });
      const i = ink(k.outputPath, 2, k.width, k.height);
      expectInside(i, '快手');
      expect(Math.abs((i.rows[0][1] - i.rows[0][0]) - (want.fontSize / 1080) * 1920 / 1.448 * 0.9), '不缩的话会高 2 像素').toBeLessThan(1.2);
    } finally { vi.stubEnv('SUBTITLE_FONT', ''); }
  }, SLOW);
});
