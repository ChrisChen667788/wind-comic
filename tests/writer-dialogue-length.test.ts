/**
 * issue #2:编剧对台词长度的要求按语言换算。
 *
 * 原来自检一律「超过 25 个字符就退回重写」:25 个汉字是一长句,25 个俄文字母只有四五个词。
 * 俄语、英语项目几乎每部都多花一次模型调用,台词还被压成电报体。
 * 这里既测判定,也真跑编剧环节看它到底有没有发出「请精炼」的重写请求。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMcKeeWriterPrompt, validateWriterOutput } from '@/lib/mckee-skill';
import { dialogueCharLimit, dialogueLengthNote } from '@/lib/project-language';
import { runWriter } from '@/services/agents/writer-agent';
import type { TargetLanguage } from '@/lib/language-detect';

const RU = 'Я ждал тебя всю ночь под дождём, а ты даже не позвонил.'; // 10 个词,55 个字符
const ZH_26 = '他'.repeat(26);
const dialogueIssues = (dialogue: string, lang?: TargetLanguage) =>
  validateWriterOutput({ shots: [{ shotNumber: 1, dialogue }] }, lang).issues.filter((i) => i.includes('dialogue'));

describe('自检:多长算太长', () => {
  it('俄文、英文十来个词的一句不算长;真的太长还是会拦', () => {
    expect(dialogueIssues(RU, 'ru')).toEqual([]);
    expect(dialogueIssues('I waited for you all night in the rain, you never called.', 'en')).toEqual([]);
    expect(dialogueIssues(`${RU} ${RU}`, 'ru')).toEqual([expect.stringContaining('超过63字')]);
  });

  it('中文、日文、韩文仍是 25 字;不传语言等于中文(原有行为)', () => {
    for (const lang of ['zh', 'ja', 'ko', undefined] as const) {
      expect(dialogueIssues(ZH_26, lang), String(lang)).toEqual([expect.stringContaining('超过25字(26字)')]);
      expect(dialogueIssues('他'.repeat(25), lang), String(lang)).toEqual([]);
    }
  });
});

describe('提示词里的台词长度', () => {
  const prompt = (language?: TargetLanguage) => getMcKeeWriterPrompt('剧情', 'cinematic', { language } as never);

  it('俄语:说清楚「字」是按汉字算的,换成多少个字符、多少个词', () => {
    expect(prompt('ru')).toContain(`In Russian, keep each shot's \`dialogue\` within about ${dialogueCharLimit('ru')} characters`);
    expect(dialogueLengthNote('ru')).toContain('roughly 11 words');
  });

  it('中、日、韩不加这一句;中文提示词和不传语言时逐字相同', () => {
    for (const lang of ['zh', 'ja', 'ko', undefined] as const) expect(dialogueLengthNote(lang), String(lang)).toBe('');
    expect(prompt('zh')).toBe(prompt(undefined));
    expect(prompt('zh')).not.toContain('Dialogue length');
  });
});

describe('真跑编剧环节', () => {
  beforeEach(() => { for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  /** 除台词外都达标的剧本;返回编剧发给模型的每一次请求 */
  async function requests(target: TargetLanguage, dialogue: string): Promise<string[]> {
    const sent: string[] = [];
    const shot = (n: number) => ({
      shotNumber: n, duration: 5, dialogue, characters: ['Ваня'], emotion: '平静', sceneDescription: '景'.repeat(130), action: '动作'.repeat(12),
      visualPrompt: Array(70).fill('word').join(' '), subtext: '无', cameraAngle: 'eye-level', beats: [],
    });
    const script = { title: 't', synopsis: '梗'.repeat(220), theme: '', shots: [1, 2, 3, 4, 5, 6].map(shot) };
    const ctx = {
      parsedScript: null, originalIdea: 'idea', projectId: '', template: null, characterAppearanceMap: {}, qualityLedger: [], openai: {},
      emit: () => {}, update: () => {}, targetLanguage: () => target, fallbackScript: () => script,
      callLLM: async (_system: string, user: string) => { sent.push(user); return sent.length === 1 ? '镜头1 镜头2 镜头3 镜头4 镜头5 镜头6' : JSON.stringify(script); },
    };
    await runWriter(ctx as never, { genre: '剧情', style: 'cinematic', characters: [], scenes: [], storyStructure: { totalShots: 6 } } as never).catch(() => {});
    return sent;
  }

  it('**俄语项目、十个词的台词:不会被要求「请精炼」**;对照:同样的剧本按中文算会', async () => {
    const ru = await requests('ru', RU);
    expect(ru.length, '窗口自证:规划、成稿两次都发了').toBeGreaterThanOrEqual(2);
    expect(ru.join('\n')).not.toContain('请精炼');
    expect(ru.join('\n'), '成稿请求末尾带上换算后的长度').toContain('In Russian, keep each shot');
    expect((await requests('zh', RU)).join('\n')).toContain('请精炼');
  }, 60_000);
});
