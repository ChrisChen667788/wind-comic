/**
 * 首页「生成层 · 接入当下最强引擎」那一排标签,只能列已经接进视频 provider 注册表的引擎。
 *
 * 起因(2026-12 竞品复核):这排标签自 2026-07-24 起挂着「Gemini Omni Flash」,而它的视频能力
 * 我们从没接过(接的是 Gemini 的出图)—— 写文案时想的是「榜上谁最强」,不是「我们接了谁」,
 * 一挂就是四个多月。对外写「接入」而实际没接,和 README 里那四条被收回的「独有」是同一种毛病。
 *
 * 这条测试不管标签写得漂不漂亮,只管一件事:每个标签都要在下面这张表里登记
 * 「它对应注册表里的哪个 provider、凭什么说对得上」,并且那个 provider 真的注册了。
 * 想往首页加一个新引擎 → 先把它接进注册表,再来这里登记。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listVideoProviders } from '@/lib/video-providers/registry';
import '@/lib/video-providers/builtins';
import { defaultVideoModel } from '@/lib/minimax-video-api';

/** 标签 → 注册表里的 provider id + 一条能对上型号的证据 */
const CHIP_TO_PROVIDER: Record<string, { id: string; evidence: (name: string) => boolean }> = {
  'Wan 3.0': { id: 'wan', evidence: (name) => name.includes('Wan 3.0') },
  'MiniMax H3': { id: 'minimax-video', evidence: () => defaultVideoModel() === 'MiniMax-H3' },
  'Seedance 2.0': { id: 'seedance', evidence: (name) => name.includes('Seedance 2.0') },
  'Kling 3.0': {
    id: 'kling',
    // 注册表里的名字还写着 v1 / v1-6;真正发出去的默认型号在 service 里
    evidence: () => /KELING_VIDEO_MODEL \|\| 'kling-v3'/.test(readFileSync(join(process.cwd(), 'services/kling.service.ts'), 'utf8')),
  },
  'Veo 3.1': { id: 'veo', evidence: (name) => name.includes('Veo 3.1') },
  'LTX-2.3': { id: 'ltx', evidence: (name) => name.includes('LTX-2.3') },
};

/** 从 app/page.tsx 里取出那一排标签(heroEngines 标题后面的第一个字符串数组) */
function heroChips(): string[] {
  const src = readFileSync(join(process.cwd(), 'app/page.tsx'), 'utf8');
  const at = src.indexOf('{t.home.heroEngines}');
  expect(at, 'app/page.tsx 里应有 heroEngines 这一块').toBeGreaterThan(-1);
  expect(src.indexOf('{t.home.heroEngines}', at + 1), 'heroEngines 应只出现一次,否则取到的可能不是那一排').toBe(-1);
  const m = /\{\[([^\]]+)\]\.map\(/.exec(src.slice(at));
  expect(m, 'heroEngines 后面应紧跟一个标签数组').toBeTruthy();
  return m![1].split(',').map((s) => s.trim().replace(/^['"`]|['"`]$/g, '')).filter(Boolean);
}

describe('首页引擎标签只列已接入的引擎', () => {
  const chips = heroChips();
  const registered = new Map(listVideoProviders().map((p) => [p.id, p.name]));

  it('取到了标签,而且注册表不是空的(否则下面全是空过)', () => {
    expect(chips.length).toBeGreaterThanOrEqual(3);
    expect(registered.size).toBeGreaterThanOrEqual(6);
  });

  it.each(chips)('「%s」对得上一个已注册的视频 provider', (chip) => {
    const row = CHIP_TO_PROVIDER[chip];
    expect(row, `「${chip}」没有登记对应的 provider —— 先把引擎接进注册表,再往首页加`).toBeTruthy();
    expect(registered.has(row.id), `「${chip}」登记的 provider「${row.id}」不在注册表里`).toBe(true);
    expect(row.evidence(registered.get(row.id) || ''), `「${chip}」和 provider「${row.id}」现在的型号对不上`).toBe(true);
  });

  it('没接的引擎不在标签里(本轮榜上更新、但我们没接的四个)', () => {
    for (const notWired of ['Gemini Omni Flash', 'Kling 4.0', 'Seedance 2.5', 'MAGI-2']) {
      expect(chips.some((c) => c.startsWith(notWired)), `「${notWired}」还没接,不该出现在首页`).toBe(false);
    }
  });
});
