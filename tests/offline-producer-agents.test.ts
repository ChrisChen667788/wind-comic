import { expect, it, vi } from 'vitest';
import { offlineDirectorPlan, offlineScript } from '@/services/agents/offline-script';
import { producerReview } from '@/services/agents/producer-agent';
import type { ParsedScript } from '@/lib/script-parser';
import type { Script, VideoClip } from '@/types/agents';

const setup = () => ({
  parsedScript: null,
  lockedCharacters: [],
  userSelectedStyle: '',
  genre: '',
  styleKeywords: '',
});
it('keeps user style when the fallback infers an era, and hands inferred styles back to the director', () => {
  const saved = { ...setup(), userSelectedStyle: 'Ink Wash', styleKeywords: 'ink', genre: '水墨' };
  expect(offlineDirectorPlan(saved, '太空').genre).toBe('水墨');
  expect(saved.styleKeywords).toBe('ink');
  const fresh = setup();
  expect(offlineDirectorPlan(fresh, '太空').genre).toBe('赛博科幻');
  expect(fresh.styleKeywords).toBe('cyberpunk neon style');
});

it('retains the original dialogue groups and source line numbers when a scene requires another shot', () => {
  const plan = offlineDirectorPlan(setup(), '夜市的风筝');
  const parsedScript = {
    plotSummary: '菜市',
    scenes: [
      {
        location: '菜市',
        timeOfDay: '清晨',
        actions: ['收摊'],
        characters: ['小夏'],
        dialogues: ['甲', '乙', '丙', '丁'].map((line) => ({ character: '小夏', line })),
      },
    ],
  } as unknown as ParsedScript;
  const script = offlineScript({ parsedScript, targetLanguage: () => 'zh' }, plan);
  expect(script.shots).toHaveLength(4);
  expect(script.shots[1]).toMatchObject({
    sourceScene: 1,
    sourceLine: 4,
    dialogue: '丁',
    characters: ['小夏'],
  });
  expect(script.synopsis).toBe('菜市');
});

const script = { title: '菜市', shots: [{ shotNumber: 1, duration: 5, action: '收摊' }] } as Script;
const inputs = () => ({
  characterBible: [],
  characterAppearanceMap: {},
  genre: '',
  update: vi.fn(),
  emit: vi.fn(),
  sleep: vi.fn(async () => {}),
});
it('preserves the local review when a shot failed or when parsing failed', async () => {
  for (const callLLM of [undefined, async () => 'not-json']) {
    const ctx = { ...inputs(), callLLM };
    const out = await producerReview(ctx, script, [{ shotNumber: 1, videoUrl: '' }] as VideoClip[]);
    expect(out.passed).toBe(false);
    expect(out.items).toContainEqual(expect.objectContaining({ stage: 'video', shotNumber: 1 }));
    expect(out.producerReports?.characterBibleSize).toBe(0);
    expect(ctx.sleep).toHaveBeenCalledTimes(callLLM ? 0 : 1);
  }
});
it('keeps the remote assessment and sends completion through the existing callbacks', async () => {
  const callLLM = vi.fn(async () =>
    JSON.stringify({ passed: true, items: [], overallScore: 87, summary: '完成' }),
  );
  const ctx = { ...inputs(), callLLM };
  const out = await producerReview(ctx, script, [
    { shotNumber: 1, videoUrl: 'https://example.invalid/shot' },
  ] as VideoClip[]);
  expect(out).toMatchObject({ status: 'passed', overallScore: 87, summary: '完成' });
  expect(callLLM).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('剧本标题：菜市'));
  expect(ctx.update).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ progress: 100, output: out }),
  );
  expect(ctx.emit).toHaveBeenLastCalledWith(
    'agentTalk',
    expect.objectContaining({ text: expect.stringContaining('87/100') }),
  );
});
