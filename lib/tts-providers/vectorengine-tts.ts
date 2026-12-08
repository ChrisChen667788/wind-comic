/**
 * OpenAI 兼容的语音端点(`POST /v1/audio/speech`)—— **按需开启**,不在默认配音链里。
 *
 * 开启条件:配了网关 key,**并且**显式设了 `VE_TTS_MODEL`(型号由使用者自己定,代码不再带默认值)。
 * 开了以后优先级 50 < minimax-tts(100),排在 MiniMax 前面;没开时默认配音就是 MiniMax T2A。
 *
 * 为什么不再默认启用:这条路原先默认调的那个 OpenAI 语音型号已被 OpenAI 公告停服,官方指定的替代走的是
 * 另一套实时接口,不是 `/v1/audio/speech`;同一天停服的还有 OpenAI 另外两个语音型号。也就是说 OpenAI 自己
 * 在这个接口形态下已经没有长期可用的型号了。保留这个 provider 是给「网关或自建服务仍在这个接口上
 * 提供语音型号」的人用的。配的型号若已在下线清单(lib/model-retirements.ts)里过了停服日,
 * 这一档自动不参与,配音落到 MiniMax,不会每一句都先失败一次。
 */

import { registerTTSProvider } from './registry';
import type { TTSGenerateInput } from './types';
import { VOICE_CATALOG } from '@/lib/character-studio';
import { retirementOf, isShutDown } from '@/lib/model-retirements';

/**
 * 项目内 voiceId (narrator_male_cn 等) → OpenAI tts voice. 纯函数, 可单测.
 *
 * v12.229:先查音色目录取该档**显式指定**的 OpenAI 音色;查不到(克隆音色 / 未知 id)才回落
 * 原来的性别正则。
 *
 * 病根:原实现**只有**那段正则,把所有音色压成 nova(女)/onyx(男)/alloy(其余)三个 ——
 * voice-routing 精心做的"同性别多角色池内轮转避免撞嗓"到这里被完全抹平,
 * 成片里全片女角一个嗓、男角一个嗓,与"每角色独立音色"的承诺不符。
 */
export function mapVoiceToOpenAI(voiceId?: string): string {
  const id = (voiceId || '').trim();
  if (id) {
    const hit = VOICE_CATALOG.find((m) => m.id === id);
    if (hit?.openai) return hit.openai;
  }
  const v = id.toLowerCase();
  if (/female|woman|girl|女/.test(v)) return 'nova';
  if (/male|man|boy|男/.test(v)) return 'onyx';
  return 'alloy';
}

function veCreds(): { key: string; base: string } {
  const key = process.env.VECTORENGINE_API_KEY || process.env.KELING_API_KEY || '';
  const base = process.env.VECTORENGINE_BASE_URL || process.env.KELING_BASE_URL || 'https://api.vectorengine.ai';
  return { key, base };
}

let warnedRetired = '';

/**
 * 这一档现在用哪个型号;不该启用时返回 ''。纯函数(today 可注入),可单测。
 *   · 没设 VE_TTS_MODEL → 不启用(不再有默认型号);
 *   · 设的型号在下线清单里且已过停服日 → 不启用。
 */
export function speechModelInUse(env: NodeJS.ProcessEnv = process.env, today = new Date().toISOString().slice(0, 10)): string {
  const model = (env.VE_TTS_MODEL || '').trim();
  if (!model) return '';
  const r = retirementOf(model);
  if (r && isShutDown(r, today)) {
    if (warnedRetired !== model && env.NODE_ENV !== 'test') {
      warnedRetired = model;
      console.warn(`[TTSProviders] VE_TTS_MODEL=${model} 已于 ${r.on || '此前'} 被 ${r.vendor} 停服,这一档不参与配音(改用 MiniMax)。请换一个网关仍在提供的型号,或删掉这一行。`);
    }
    return '';
  }
  return model;
}

registerTTSProvider({
  id: 'vectorengine-tts',
  name: 'OpenAI 兼容语音端点(按需)',
  priority: 50, // 显式开启后排在 minimax-tts(100) 前面
  supportsEmotion: false,
  supportsCloning: false,
  supportsStreaming: false,
  maxTextLen: 4000,
  supportedLanguages: [], // 任意语言
  available: () => !!(process.env.VECTORENGINE_API_KEY || process.env.KELING_API_KEY) && !!speechModelInUse(),
  async generate(input: TTSGenerateInput) {
    const { key, base } = veCreds();
    if (!key) throw new Error('vectorengine TTS: no key');
    const model = speechModelInUse();
    if (!model) throw new Error('vectorengine TTS: VE_TTS_MODEL 未设置或所设型号已停服');
    const res = await fetch(`${base}/v1/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: input.text,
        voice: mapVoiceToOpenAI(input.voiceId),
        response_format: 'mp3',
        ...(input.speed ? { speed: input.speed } : {}),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`vectorengine TTS ${res.status}: ${(await res.text()).slice(0, 100)}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error('vectorengine TTS: empty audio');
    const audioUrl = `data:audio/mpeg;base64,${buf.toString('base64')}`;
    const duration = Math.max(1, Math.ceil((input.text || '').length / 4.5)); // 中文 ~4.5 字/秒
    return {
      audioUrl,
      duration,
      subtitle: [{ start: 0, end: duration, text: input.text, character: input.character }],
      provider: 'vectorengine-tts',
    };
  },
});

if (process.env.NODE_ENV !== 'test') console.log(`[TTSProviders] OpenAI 兼容语音端点:${speechModelInUse() ? `已开启(VE_TTS_MODEL=${speechModelInUse()})` : '未开启(设 VE_TTS_MODEL 才启用)'}`);
