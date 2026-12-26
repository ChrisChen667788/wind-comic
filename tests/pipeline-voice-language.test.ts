/**
 * issue #2:首次出片(主管线的剪辑环节)给哪些台词配音、按什么语言配。
 *
 * 修前这一步只给**含汉字**的台词配音:句子里没有汉字就跳过,只在服务端日志记一行。于是英语、俄语、韩语项目
 * 首次出片一句配音都没有,界面也不说 —— 尽管 v12.6.1 起就把目标语种传给了配音引擎(那一行根本走不到)。
 * 这里真跑 runEditor,只把配音的出站调用换成记录器,在合成开始之前停下。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as Array<{ text: string; language?: string }>,
  /** 配音文件的地址前缀:口型只处理 http 地址,本地地址会被跳过 */
  audioBase: '/api/serve-file?key=',
  lipsyncOn: false,
  lipsync: [] as Array<{ audio: string; language?: string }>,
}));
// 编辑器捕获进度回调的中止信号后仍可能尝试简化合成及拼接。配音测试不能访问示例 CDN。
vi.mock('@/services/video-composer', async (original) => ({
  ...await original<typeof import('@/services/video-composer')>(),
  composeVideo: async () => { throw new Error('composition disabled for speech tests'); },
  concatVideosSimple: async () => { throw new Error('concat disabled for speech tests'); },
}));

vi.mock('@/services/lipsync.service', () => ({
  getLipSyncService: () => ({
    isAvailable: () => h.lipsyncOn,
    syncMouthToAudio: async (_video: string, audio: string, opts: { language?: string }) => { h.lipsync.push({ audio, language: opts.language }); return { applied: false }; },
  }),
}));
vi.mock('@/lib/tts-providers/registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tts-providers/registry')>()),
  ttsEngineConfigured: () => true,
  dispatchTTSGenerate: async (input: { text: string; language?: string }) => {
    h.calls.push({ text: input.text, language: input.language });
    return { result: { audioUrl: `${h.audioBase}voice-${h.calls.length}.mp3`, duration: 1.5 }, tried: [] };
  },
}));

import { runEditor, type EditorAgentCtx } from '@/services/agents/editor-agent';
import { estimateSpeechSec } from '@/lib/tts-prosody';
import type { TargetLanguage } from '@/lib/language-detect';

const STOP = new Error('stop-before-compose');

/** 跑到合成之前停下,返回配音请求(按镜号顺序)和发给前端的文字。 */
async function voice(target: TargetLanguage, lines: string[], duration = 6) {
  const texts: string[] = [];
  const progress: number[] = [];
  const ctx = {
    aspect: '16:9', genre: '现代剧情', styleKeywords: '', editStyleInstruction: '', originalIdea: '', projectId: null,
    lockedCharacters: [], minimaxService: null, shotImageMap: new Map(), qualityLedger: [] as Array<{ kind: string; shot: number; detail: string }>,
    emit: (type: string, data: { text?: string }) => { if (type === 'agentTalk' && data?.text) texts.push(data.text); },
    // 配音阶段的进度在 30~45;到 50 以上就是配乐 / 合成了
    update: (_role: string, u: { progress?: number }) => { progress.push(u.progress ?? 0); if ((u.progress ?? 0) >= 50) throw STOP; },
    callLLM: async () => '',
    targetLanguage: () => target,
    regenerateShot: async () => { throw new Error('不该重生镜头'); },
  };
  const shots = lines.map((dialogue, i) => ({ shotNumber: i + 1, dialogue, duration, emotion: '平静', sceneDescription: '', characters: [] }));
  const videos = lines.map((_, i) => ({ shotNumber: i + 1, videoUrl: `https://cdn.example.com/${i + 1}.mp4`, duration }));
  await expect(runEditor(ctx as unknown as EditorAgentCtx, videos as never, { title: 't', synopsis: '', shots } as never)).rejects.toBe(STOP);
  expect(progress, '窗口自证:每一句都过了配音环节(全部处理完是 45),不是提前停下才没有请求').toContain(45);
  const order = (t: string) => lines.findIndex((l) => l === t);
  return { calls: [...h.calls].sort((a, b) => order(a.text) - order(b.text)), texts, ledger: ctx.qualityLedger };
}

beforeEach(() => {
  h.calls = []; h.lipsync = []; h.lipsyncOn = false; h.audioBase = '/api/serve-file?key=';
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('issue #2 · 首次出片:非中文项目的台词也要配音', () => {
  it.each([
    ['ru', ['Ты где пропадал?', 'Я ждал тебя всю ночь.'], 'ru-RU'],
    ['en', ['Where have you been?', 'I waited all night.'], 'en-US'],
    ['ko', ['어디 갔었어?', '밤새 기다렸어.'], 'ko-KR'],
    ['ja', ['どこにいたの?', 'ずっと待ってた。'], 'ja-JP'],
    ['es', ['¿Dónde estabas anoche?', 'Te esperé toda la noche.'], 'es-ES'],
  ] as Array<[TargetLanguage, string[], string]>)('**%s 项目:每句都送去配音,文字一字不少,语种码正确**', async (lang, lines, code) => {
    const { calls } = await voice(lang, lines);
    expect(calls).toEqual(lines.map((text) => ({ text, language: code })));
  }, 30_000);

  it('对照:中文项目和原来一样 —— 中文句去掉长英文单词后配音,整句英文不配', async () => {
    const { calls, texts } = await voice('zh', ['你去哪了?', '我用 iPhone 拍的', 'Welcome to the show']);
    expect(calls.map((c) => c.language)).toEqual(['zh-CN', 'zh-CN']);
    expect(calls.map((c) => c.text).sort()).toEqual(['你去哪了?', '我用 拍的'].sort());
    expect(texts.join('\n'), '配上了一部分就不提醒').not.toContain('改对');
  }, 30_000);

  it('**项目语言改过、剧本还是旧语言 → 按台词念**(俄语项目的中文台词、中文项目的俄文台词)', async () => {
    expect((await voice('ru', ['你去哪了?', '我等了你一夜。'])).calls.map((c) => c.language)).toEqual(['zh-CN', 'zh-CN']);
    h.calls = [];
    const ru = ['Ты где пропадал?', 'Я ждал тебя всю ночь.'];
    expect((await voice('zh', ru)).calls).toEqual(ru.map((text) => ({ text, language: 'ru-RU' })));
  }, 30_000);

  it('**中文项目、台词全是英文 → 一句都没配时要告诉用户怎么办**(原来只在服务端日志里记一行)', async () => {
    const { calls, texts } = await voice('zh', ['Where have you been?', 'I waited all night.']);
    expect(calls).toEqual([]);
    const hint = texts.filter((t) => t.includes('没有配音'));
    expect(hint).toHaveLength(1);
    expect(hint[0]).toContain('2 句台词没有配音');
    expect(hint[0]).toContain('「剧本语言」');
  }, 30_000);

  it('反面:台词只有省略号 → 没有可念的字,不提醒去改语言', async () => {
    const { calls, texts } = await voice('zh', ['……', '?!']);
    expect(calls).toEqual([]);
    expect(texts.join('\n')).not.toContain('没有配音');
  }, 30_000);

  it('俄文台词塞不进镜头时长 → 和中文一样报「台词偏长」(修前俄文估成 0 秒,永远判「说得完」)', async () => {
    const long = 'Я ждал тебя всю ночь под дождём и думал, что ты уже никогда не вернёшься домой';
    const { ledger, texts } = await voice('ru', [long], 2);
    expect(ledger.map((l) => l.kind)).toContain('dialogue-overflow');
    expect(texts.join('\n')).toContain('台词偏长');
    expect((await voice('ru', ['Да, иду.'], 4)).ledger, '对照:说得完的不报').toEqual([]);
  }, 30_000);
});

describe('口型按这段配音实际念的语言选,不按项目语言', () => {
  beforeEach(() => { h.lipsyncOn = true; h.audioBase = 'https://cdn.example.com/'; vi.stubEnv('SYNCSO_API_KEY', ''); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('俄语项目里的中文台词 → 按中文对口型(按项目语言会整段跳过)', async () => {
    await voice('ru', ['你去哪了?', '我等了你一夜。']);
    expect(h.lipsync.map((l) => l.language)).toEqual(['zh', 'zh']);
  }, 30_000);

  it('中文项目里的俄文台词 → 没有俄语音素表,跳过,不拿中文口型去套俄语', async () => {
    const { calls } = await voice('zh', ['Ты где пропадал?', 'Я ждал тебя всю ночь.']);
    expect(calls, '窗口自证:配音是有的').toHaveLength(2);
    expect(h.lipsync).toEqual([]);
  }, 30_000);
});

describe('一句台词要说多久(estimateSpeechSec)', () => {
  it('俄文、韩文不再估成 0;带重音的词不拆开算', () => {
    expect(estimateSpeechSec('Где ты был')).toBeCloseTo(3 / 2.8, 5);
    expect(estimateSpeechSec('어디 갔었어')).toBeCloseTo(5 / 4.3, 5);
    expect(estimateSpeechSec('café crème')).toBeCloseTo(2 / 2.8, 5);
  });

  it('中文、日文、英文和改之前逐例相同', () => {
    expect(estimateSpeechSec('你好世界')).toBeCloseTo(4 / 4.3, 5);
    expect(estimateSpeechSec('ありがとう')).toBeCloseTo(5 / 4.3, 5);
    expect(estimateSpeechSec('Hello world 2026')).toBeCloseTo(3 / 2.8, 5);
  });
});
