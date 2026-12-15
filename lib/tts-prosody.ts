/**
 * TTS Prosody Derivation (v2.9 Bug 3)
 *
 * 把 (emotion, emotionTemperature, character) 翻译成 MiniMax TTS 的
 * (speed, pitch, vol) 三元组。
 *
 * 问题:
 *   之前每个 shot 的 TTS 都固定 speed=1.0, pitch=0, vol=0.85,
 *   悲伤和愤怒听起来一样平,画面情绪爆到 emotionTemperature=+8
 *   但台词仍然波澜不惊 —— 声画脱节的廉价感。
 *
 * 方案:
 *   - emotion 关键词匹配 → 基线 prosody (粗略分档)
 *   - emotionTemperature -10~+10 → ±20% 幅度细调(速度 ±0.08,音调 ±3 半音,音量 ±0.05)
 *   - 结果 clamp 到 MiniMax 合法区间:speed 0.5~2.0 / pitch -12~+12 / vol 0.3~1.0
 *
 * 为什么不用 LLM 去算:
 *   TTS 调用本就是逐 shot 串行的瓶颈,再塞个 LLM 就是灾难。
 *   这个函数纯规则 <1ms 出结果,emotion 覆盖 8 档 + temperature 连续细调
 *   已经足够把"画面走情绪,配音也跟着走"做出来了。
 */

export interface ProsodyParams {
  speed: number;   // 0.5 ~ 2.0, 默认 1.0
  pitch: number;   // -12 ~ +12 半音, 默认 0
  vol: number;     // 0.3 ~ 1.0, 默认 0.85
}

interface ProsodyInput {
  emotion?: string;               // 如"悲伤"、"愤怒"、"激动"
  emotionTemperature?: number;    // -10(谷底) ~ 0(中性) ~ +10(巅峰)
  character?: string;             // 角色名(可用于性别/年龄线索,暂未使用)
}

// 情绪关键词 → 基线 prosody
// 负值 pitch 听起来更低沉,正值更明亮;speed 越高越急促
const EMOTION_BASELINE: Array<{ match: RegExp; p: ProsodyParams }> = [
  { match: /狂怒|暴怒|爆炸|咆哮/,        p: { speed: 1.18, pitch: +2, vol: 1.00 } },
  { match: /愤怒|恼怒|怒火/,             p: { speed: 1.12, pitch: +2, vol: 0.95 } },
  { match: /狂喜|欣喜|大笑|兴奋|亢奋/,   p: { speed: 1.12, pitch: +3, vol: 0.95 } },
  { match: /激动|热烈/,                  p: { speed: 1.08, pitch: +2, vol: 0.92 } },
  { match: /惊恐|恐惧|吓|害怕/,          p: { speed: 1.15, pitch: +4, vol: 0.90 } },
  { match: /惊讶|诧异|错愕/,             p: { speed: 1.10, pitch: +3, vol: 0.88 } },
  { match: /紧张|焦虑|急促|急切/,        p: { speed: 1.10, pitch: +1, vol: 0.88 } },
  { match: /悲痛|绝望|崩溃/,             p: { speed: 0.85, pitch: -3, vol: 0.72 } },
  { match: /悲伤|哭泣|哀伤|难过/,        p: { speed: 0.90, pitch: -2, vol: 0.75 } },
  { match: /委屈|哽咽/,                  p: { speed: 0.92, pitch: -1, vol: 0.72 } },
  { match: /深沉|沉思|凝重/,             p: { speed: 0.88, pitch: -3, vol: 0.78 } },
  { match: /低落|忧郁|落寞/,             p: { speed: 0.92, pitch: -2, vol: 0.75 } },
  { match: /温柔|温暖|轻柔|亲切/,        p: { speed: 0.96, pitch: +1, vol: 0.80 } },
  { match: /俏皮|活泼|调皮|搞笑/,        p: { speed: 1.10, pitch: +2, vol: 0.92 } },
  { match: /冷静|理性|沉稳/,             p: { speed: 0.98, pitch: 0,  vol: 0.85 } },
  { match: /旁白|叙述|解说/,             p: { speed: 1.00, pitch: 0,  vol: 0.88 } },
];

const NEUTRAL: ProsodyParams = { speed: 1.00, pitch: 0, vol: 0.85 };

/**
 * v10.6.4 台词级情绪标签 —— retake 面板的可选项,每个都命中 EMOTION_BASELINE
 * 的一档(「中性」= 不匹配走 NEUTRAL)。改标签 → deriveProsody 直接出新 prosody。
 */
export const EMOTION_LABELS = [
  '中性', '愤怒', '狂喜', '激动', '恐惧', '惊讶', '紧张',
  '绝望', '悲伤', '委屈', '深沉', '低落', '温柔', '俏皮', '冷静', '旁白',
] as const;

/**
 * 从情绪语义生成 MiniMax TTS prosody 参数。
 *
 * @example
 *   deriveProsody({ emotion: '悲伤', emotionTemperature: -7 })
 *   // → { speed: 0.84, pitch: -4, vol: 0.72 } (在悲伤基线上再往谷底拉)
 *
 *   deriveProsody({ emotion: '激动', emotionTemperature: +8 })
 *   // → { speed: 1.14, pitch: +4, vol: 0.96 } (在激动基线上再推高)
 */
export function deriveProsody(input: ProsodyInput = {}): ProsodyParams {
  const emotion = (input.emotion || '').trim();
  const temperature = typeof input.emotionTemperature === 'number' ? input.emotionTemperature : 0;

  // 1) emotion 关键词匹配基线
  let base: ProsodyParams = NEUTRAL;
  if (emotion) {
    const hit = EMOTION_BASELINE.find(({ match }) => match.test(emotion));
    if (hit) base = hit.p;
  }

  // 2) emotionTemperature ±20% 幅度细调
  //    t ∈ [-1, +1] 之后:speed ±0.08 / pitch ±3 半音 / vol ±0.05
  const t = Math.max(-10, Math.min(10, temperature)) / 10;
  let speed = clamp(base.speed + t * 0.08, 0.5, 2.0);
  let pitch = clampInt(base.pitch + t * 3, -12, 12);
  const vol = clamp(base.vol + t * 0.05, 0.3, 1.0);

  // 3) v12.203:角色名性别/年龄线索微调(legacy #5「character 暂未使用」落地)——
  //    男角默认女声语调、老者用少年语速的廉价感,低成本靠角色名纠偏。保守幅度,叠加后 clamp。
  const bias = characterProsodyBias(input.character);
  speed = clamp(speed * bias.speedMul, 0.5, 2.0);
  pitch = clampInt(pitch + bias.pitchDelta, -12, 12);

  return {
    speed: round2(speed),
    pitch,
    vol: round2(vol),
  };
}

/**
 * v12.203:角色名 → prosody 偏置(纯函数,可测)。中英线索松匹配;无线索 → 零偏置。
 * 年龄优先级高于性别(老者/孩童的语速特征比音高更显著)。
 */
/**
 * v12.288:角色名 → {性别, 年龄段} 推断(与 `characterProsodyBias` **共用同一套线索词表**)。
 *
 * 为什么要抽出来:选音色与调韵律本该基于**同一个**对角色的判断,但此前
 *   · 韵律侧用 `characterProsodyBias`(线索丰富:老/爷/婆/翁/叟 + 中英性别词);
 *   · 音色侧根本没做推断 —— editor-agent 是拿**这句台词的情绪**猜性别(见 v12.288 病根)。
 * 两处口径不一,就会出现「按老者调慢语速、却配了个少女嗓」的割裂。
 *
 * 诚实边界:纯词表启发式,**多数中文人名判不出**(如「顾行舟」「林晚」)—— 返回 undefined,
 * 由调用方退回哈希散列。这不是缺陷,是不瞎猜:宁可散列也不要把男主判成女声。
 */
/**
 * v12.296:**称谓词表的唯一定义**。
 *
 * 此前同一套「名字 → 性别」的正则散在**五处**:本文件的 `inferTraitsFromName`(两条)、
 * `characterProsodyBias`(两条),外加 `lib/voice-routing.ts` 的 `FEMALE_HINT`/`MALE_HINT`。
 * 各写各的,于是「戊姑」「己嫂」在 voice-routing 判 female、在这里判 unknown ——
 * 音色选路与韵律纠偏对同一个角色给出不同性别。
 *
 * v12.288 曾断言「与 prosody 口径一致」,但用例只挑了「王大爷」这个两边都认的名字,
 * **结论下大了**。这次合成一份:取两处词表的并集,并补上两边都漏的「婶」。
 *
 * 注意:词表变动会改变受影响角色的音色分配(已出片的项目不受影响,不会重生成)。
 */
/**
 * v12.364:年龄档判定词表。
 *
 * **原来用裸字 `老` 判「老年」,而 `老X` 是中文里对任意年龄成年人的通称。** 实测:
 *   老陈 / 老王 / 老师 / 老板 / 老公 → **全部判成老年**
 * owner 的出租车故事里正是「司机老陈」(中年人),会被配上老年音色。
 * `婆` 同理 —— 「老婆」是妻子,不是老人。
 *
 * 收紧时漏过一种真正的老年称谓:**「老X头」**(老张头/老王头)——
 * 是 v12.288 的既有测试拦住的。已补 `老[一-龥]?头`;
 * 教训:收紧词表时,先跑既有测试再下结论「收紧完成」。
 *
 * 改成**必须出现明确表示年长的词**;判不出就不给年龄档,由下游按「青年」兜底
 * (v12.296 已立的规矩:知性别不知年龄时默认青年,避免落到童声/老声)。
 */
const ELDERLY_HINT = /老年|年迈|年老|苍老|老人|老者|老[\u4e00-\u9fa5]?头|老太|老大爷|老奶奶|老婆婆|老爷爷|爷爷|奶奶|大爷|大娘|翁|叟|白发|花甲|古稀|\bold\s+man\b|\bold\s+woman\b|\belderly\b|\belder\b/;

/** 童年档。`孩`/`娃`/`童` 在中文里几乎只表小孩,保留;补常见写法。 */
const CHILD_HINT = /孩|童|娃|幼|少年|小学生|幼儿|\bkid\b|\bchild\b|\bboy\b|\bgirl\b/;

export const MALE_NAME_HINT = /[男叔爷伯汉][^女]?|先生|大爷|老汉|父亲|爸|哥|弟|父|少爷|公子|郎|侠|帝|将军|大叔|\bmr\b|\bsir\b|\bboy\b/;
export const FEMALE_NAME_HINT = /女|姐|妹|婆|娘|母亲|妈|母|小姐|夫人|姑|嫂|婶|奶|姨|嬷|妃|公主|\bmrs\b|\bms\b|\bmiss\b|\bgirl\b|\blady\b/;

/** 名字 → 性别(共享词表;判不出返回 undefined,由调用方退回散列 —— 不瞎猜)。 */
export function genderFromNameHints(name?: string | null): 'male' | 'female' | undefined {
  const n = (name || '').toLowerCase();
  if (!n.trim()) return undefined;
  const male = MALE_NAME_HINT.test(n);
  const female = FEMALE_NAME_HINT.test(n);
  if (male && !female) return 'male';
  if (female && !male) return 'female';
  return undefined;
}

export function inferTraitsFromName(name?: string | null): { gender?: 'male' | 'female'; ageGroup?: string } {
  const n = (name || '').toLowerCase();
  if (!n.trim()) return {};
  const out: { gender?: 'male' | 'female'; ageGroup?: string } = {};
  const g = genderFromNameHints(n);
  if (g) out.gender = g;
  if (ELDERLY_HINT.test(n)) out.ageGroup = '老年';
  else if (CHILD_HINT.test(n)) out.ageGroup = '童年';
  return out;
}

export function characterProsodyBias(name?: string | null): { pitchDelta: number; speedMul: number } {
  const n = (name || '').toLowerCase();
  if (!n.trim()) return { pitchDelta: 0, speedMul: 1.0 };
  let pitchDelta = 0, speedMul = 1.0;
  // 性别线索
  // v12.296:与 inferTraitsFromName 共用同一份词表(英文代词是韵律独有的额外线索)
  if (MALE_NAME_HINT.test(n) || /\bhe\b|\bhim\b/.test(n)) { pitchDelta -= 2; speedMul *= 0.98; }
  else if (FEMALE_NAME_HINT.test(n) || /\bshe\b|\bher\b/.test(n)) { pitchDelta += 1; }
  // 年龄线索(覆盖性别的语速)
  if (ELDERLY_HINT.test(n)) { pitchDelta -= 1; speedMul = 0.92; }
  else if (CHILD_HINT.test(n)) { pitchDelta += 2; speedMul = Math.max(speedMul, 1.02); }
  return { pitchDelta, speedMul };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.round(clamp(v, lo, hi));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

// ─── v12.87.0 台词-镜长适配 ─────────────────────────────────────────────────
// 病根:台词按情绪定速,但不看镜头时长 —— 20 字台词塞 3s 镜,后半句被下一镜切走
// (或 adelay 链让台词溢进下一镜,口型/字幕全乱)。这里按「中文常速 ≈4.3 字/秒」估算,
// 说不完就在 MiniMax 合法区间内提速(上限 1.3,再快像倒带),仍不够 → 如实返回 overflow
// 让调用方记账告警(不擅自删词)。

/**
 * 估算一句台词的语音时长(秒,speed=1.0 基准)。汉字、假名、谚文逐字 4.3 字/s;字母文字(拉丁、西里尔)按 2.8 词/s。
 * 原来词只认 ASCII、字不认谚文:俄文和韩文估成 0 秒(永远判「说得完」),带重音的词被拆成几个(café 算两个)。
 */
export function estimateSpeechSec(text: string): number {
  const t = (text || '').trim();
  if (!t) return 0;
  const cjk = (t.match(/[一-鿿぀-ヿ가-힯]/g) || []).length;
  const words = (t.match(/[\p{Script=Latin}\p{Script=Cyrillic}\p{M}0-9]+/gu) || []).length;
  const punct = (t.match(/[,。!?、,.!?;;]/g) || []).length;
  return cjk / 4.3 + words / 2.8 + punct * 0.12;
}

/**
 * 让台词适配镜长:返回适配后的 speed 与是否仍溢出。
 * @param baseSpeed 情绪 prosody 给的速度(下限,不会降速去拖戏)
 * @param shotSec   镜头设计时长(留 0.25s 呼吸头)
 */
export function fitSpeechToShot(text: string, shotSec: number, baseSpeed: number): { speed: number; estimatedSec: number; overflow: boolean } {
  const est = estimateSpeechSec(text);
  const budget = Math.max(0.5, shotSec - 0.25);
  if (est <= 0 || est / baseSpeed <= budget) return { speed: baseSpeed, estimatedSec: est / baseSpeed, overflow: false };
  const needed = est / budget;
  const speed = Math.min(1.3, Math.max(baseSpeed, Math.round(needed * 100) / 100));
  const finalSec = est / speed;
  return { speed, estimatedSec: finalSec, overflow: finalSec > budget + 0.3 };
}
