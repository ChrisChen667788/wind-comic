/**
 * OpenAI 兼容语音端点改为「显式配了型号才启用」(v13.25)。
 *
 * 原先只要有网关 key,它就排在默认配音链最前面,用的是一个已被 OpenAI 公告停服的型号。
 * 现在:没设 VE_TTS_MODEL → 这一档不参与,默认配音是 MiniMax;设的型号已过停服日 → 同样不参与。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import '@/lib/tts-providers/builtins';
import { getTTSProvider, selectProviders } from '@/lib/tts-providers/registry';
import { speechModelInUse } from '@/lib/tts-providers/vectorengine-tts';
import { retirementOf } from '@/lib/model-retirements';
import { missingVoiceWarning } from '@/lib/tts-providers/no-voice-hint';
import fs from 'node:fs';
import ts from 'typescript';

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
afterEach(() => vi.unstubAllEnvs());

describe('这一档用哪个型号', () => {
  it('没设 VE_TTS_MODEL:不启用,代码不再带默认型号', () => {
    expect(speechModelInUse(env({}))).toBe('');
    expect(speechModelInUse(env({ VE_TTS_MODEL: '   ' }))).toBe('');
  });

  it('设了一个不在下线清单上的型号:就用它', () => {
    expect(speechModelInUse(env({ VE_TTS_MODEL: 'my-gateway-voice-1' }))).toBe('my-gateway-voice-1');
  });

  it('设的型号已公告停服日:到期前照用,停服日当天起不再参与', () => {
    const dying = 'gpt-4o-mini-' + 'tts';                       // 拼出来,免得这份测试自己成了「把已公告停服的型号当值用」
    const on = retirementOf(dying)!.on;
    expect(on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const dayBefore = new Date(new Date(`${on}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
    expect(speechModelInUse(env({ VE_TTS_MODEL: dying, NODE_ENV: 'test' }), dayBefore)).toBe(dying);
    expect(speechModelInUse(env({ VE_TTS_MODEL: dying, NODE_ENV: 'test' }), on)).toBe('');
  });
});

describe('接进配音链之后', () => {
  it('只有网关 key、没设型号:这一档不可用,配音链里排第一的是 MiniMax', () => {
    vi.stubEnv('VECTORENGINE_API_KEY', 'k'); vi.stubEnv('VE_TTS_MODEL', ''); vi.stubEnv('MINIMAX_API_KEY', 'mk');
    expect(getTTSProvider('vectorengine-tts')!.available()).toBe(false);
    const chain = selectProviders({ text: '你好' } as never).map((p) => p.id);
    expect(chain).not.toContain('vectorengine-tts');
    // 只看这两档内置的:MiniMax 在链里。不断言它排第一 —— 本机若还配了别的配音服务的 key,链里会多出别的档。
    expect(chain).toContain('minimax-tts');
  });

  it('key 和型号都配了:可用,并且排在 MiniMax 前面(使用者自己选的)', () => {
    vi.stubEnv('VECTORENGINE_API_KEY', 'k'); vi.stubEnv('VE_TTS_MODEL', 'my-gateway-voice-1'); vi.stubEnv('MINIMAX_API_KEY', 'mk');
    expect(getTTSProvider('vectorengine-tts')!.available()).toBe(true);
    const chain = selectProviders({ text: '你好' } as never).map((p) => p.id);
    expect(chain.indexOf('vectorengine-tts')).toBeGreaterThanOrEqual(0);
    expect(chain.indexOf('vectorengine-tts')).toBeLessThan(chain.indexOf('minimax-tts'));
  });

  it('设了型号但没有 key:不可用', () => {
    vi.stubEnv('VECTORENGINE_API_KEY', ''); vi.stubEnv('KELING_API_KEY', ''); vi.stubEnv('VE_TTS_MODEL', 'my-gateway-voice-1');
    expect(getTTSProvider('vectorengine-tts')!.available()).toBe(false);
  });

  it('界面上显示的名字不再带那个已公告停服的型号', () => {
    expect(getTTSProvider('vectorengine-tts')!.name).not.toMatch(/gpt-4o/i);
  });
});

describe('有台词却没有配音服务:要说出来,不能一声不吭地出一条没有配音的片子', () => {
  it('有配音服务、或全片没有台词:不提示', () => {
    expect(missingVoiceWarning({ hasDialogue: true, ttsAvailable: true }, env({}))).toBe('');
    expect(missingVoiceWarning({ hasDialogue: false, ttsAvailable: false }, env({ VECTORENGINE_API_KEY: 'k' }))).toBe('');
  });

  it('只配了网关 key、没设型号(升级前这样是有配音的):点名 VE_TTS_MODEL 和 MINIMAX_API_KEY', () => {
    const w = missingVoiceWarning({ hasDialogue: true, ttsAvailable: false }, env({ KELING_API_KEY: 'k' }));
    expect(w).toContain('本片没有配音');
    expect(w).toContain('VE_TTS_MODEL');
    expect(w).toContain('MINIMAX_API_KEY');
  });

  it('设的型号已停服:说的是「型号已停服」,并带上那个型号名', () => {
    const w = missingVoiceWarning({ hasDialogue: true, ttsAvailable: false }, env({ VECTORENGINE_API_KEY: 'k', VE_TTS_MODEL: 'some-dead-voice' }));
    expect(w).toContain('some-dead-voice');
    expect(w).toContain('停服');
  });

  it('什么 key 都没有:只提 MiniMax,不提网关的变量', () => {
    const w = missingVoiceWarning({ hasDialogue: true, ttsAvailable: false }, env({}));
    expect(w).toContain('MINIMAX_API_KEY');
    expect(w).not.toContain('VE_TTS_MODEL');
  });

  it('剪辑那一步真的接上了:配音分支有 else,里面把提示推进 audioWarnings(解析语法树,不是搜文本)', () => {
    const file = 'services/agents/editor-agent.ts';
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf-8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const hits: ts.IfStatement[] = [];
    const walk = (n: ts.Node) => {
      if (ts.isIfStatement(n) && n.expression.getText(sf).replace(/\s+/g, '') === 'ctx.minimaxService||ttsEngineConfigured()') hits.push(n);
      ts.forEachChild(n, walk);
    };
    walk(sf);
    expect(hits).toHaveLength(1);
    const elseText = hits[0].elseStatement?.getText(sf) ?? '';
    expect(elseText).toContain('missingVoiceWarning(');
    expect(elseText).toContain('audioWarnings.push(warn)');
  });
});
