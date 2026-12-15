/**
 * issue #2 第二部分:自动识别补上日文、韩文、俄文;文案的语言要求和字数上限。
 *
 * 只含汉字和拉丁字母的文字,判法和改之前逐例相同 —— 这里把改之前的函数原样抄一份当对照,
 * 拿一批样本逐条比(中文项目、英文项目的行为不能因为这次改动变)。
 * 中文(或不给语言)时,各文案提示词和改之前逐字相同 —— 改之前的提示词原文也抄在这里。
 */
import { describe, it, expect } from 'vitest';
import { detectLanguage, countScripts, normalizeLanguage } from '@/lib/language-detect';
import {
  lineLanguage, suggestLanguageFromLines, isFullWidthLanguage, copyCharLimit, viewerLanguageRule,
  polishLanguageRule, scriptLines, voiceLineFor,
} from '@/lib/project-language';
import {
  buildHookIdeasPrompt, parseHookIdeas, buildPublishCopyPrompt, parsePublishCopy, buildCopyMatrixPrompt, parseCopyMatrix,
} from '@/lib/publish-copy';
import { buildDistributionPrompt } from '@/lib/distribution';
import { buildSplitSystemPrompt } from '@/lib/series-ai';
import { getSlimWriterPrompt } from '@/lib/slim-prompts';

/** 改之前的 detectLanguage(v12.6.1 – v13.26),原样抄来当对照。 */
function detectBefore(text: string | null | undefined): 'zh' | 'en' {
  if (!text) return 'zh';
  const cjk = (text.match(/[一-鿿぀-ヿ가-힯]/g) || []).length;
  const latin = (text.match(/[a-zA-Z]/g) || []).length;
  if (cjk === 0 && latin > 0) return 'en';
  if (cjk === 0 && latin === 0) return 'zh';
  return cjk * 4 >= latin ? 'zh' : 'en';
}

const JA = '彼女はゆっくりとドアを開けて、立ち止まった。';
const KO = '그녀는 천천히 문을 열고 멈춰 섰다.';
const RU = 'Он медленно открыл дверь и замер на пороге.';
const ES = 'Abrió la puerta lentamente y se quedó inmóvil.';

describe('自动识别:日文、韩文、俄文', () => {
  it('判得出日文、韩文、俄文(改之前三者都判成中文)', () => {
    expect(detectLanguage(JA)).toBe('ja');
    expect(detectLanguage(KO)).toBe('ko');
    expect(detectLanguage(RU)).toBe('ru');
    for (const t of [JA, KO, RU]) expect(detectBefore(t), '对照:改之前').toBe('zh');
  });

  it('汉字多、假名少的日文也判得出(假名占两成以上)', () => {
    expect(detectLanguage('東京駅で待ち合わせ')).toBe('ja'); // 汉字 6、假名 3
    expect(detectLanguage('私は学生です')).toBe('ja');
  });

  it('中文里偶尔夹一个「の」、夹片假名中点「・」或长音「ー」,仍是中文', () => {
    expect(detectLanguage('我の青春恋爱物语果然有问题')).toBe('zh');
    expect(detectLanguage('汤姆・克鲁斯主演的新片')).toBe('zh');
    expect(detectLanguage('汤姆・克')).toBe('zh');
    expect(detectLanguage('哈哈哈ーー太好笑了')).toBe('zh');
  });

  it('中文里夹韩文品牌名、俄文里夹英文缩写:按主体判', () => {
    expect(detectLanguage('今天去明洞买了一支 이니스프리 面霜,效果很好,推荐给大家试试')).toBe('zh');
    expect(detectLanguage('Он купил iPhone и сразу позвонил маме, чтобы рассказать новости.')).toBe('ru');
    expect(detectLanguage('한국어 대사 with a few English words')).toBe('ko');
  });

  it('全是汉字的日文句子分不出,判成中文(靠项目语言兜,见下)', () => {
    expect(detectLanguage('東京駅。')).toBe('zh');
  });

  it('假名只有「の」→ 中文(常见的装饰写法);还有别的假名就照比例判', () => {
    for (const t of ['真红の剑', '你の心', '猫の手の温度']) expect(detectLanguage(t), t).toBe('zh');
    for (const t of ['私の本です', '彼女の涙を見た', '日本の経済の未来の展望を語る']) expect(detectLanguage(t), t).toBe('ja');
  });

  it('中文长句里夹一两个假名(拟声、口头禅)→ 仍是中文:假名要占到两成才算日文', () => {
    for (const t of ['她每次说「ね」的时候,语气总是很轻,像在试探我的反应', '招牌上写着カフェ三个字,他推门走进去,要了一杯热咖啡坐下']) {
      expect(detectLanguage(t), t).toBe('zh');
    }
  });

  it('西班牙文、法文、德文、葡萄牙文和英文同一套字母,都判成英文', () => {
    for (const t of [ES, 'Il ouvrit lentement la porte et resta figé.', 'Er öffnete langsam die Tür und blieb stehen.', 'Ele abriu a porta devagar e ficou parado.']) {
      expect(detectLanguage(t), t).toBe('en');
    }
  });

  it('很短的俄文感叹也判成俄文(改之前判成中文)', () => {
    expect(detectLanguage('Да!')).toBe('ru');
    expect(detectBefore('Да!')).toBe('zh');
  });

  it('只含汉字和拉丁字母的文字:和改之前逐例相同', () => {
    const samples = [
      '', '   ', '123 ... !!!', '暮色城市霓虹雨夜,失忆旅人追查身世', '第 1 章 绿皮书之约 粗鲁的意大利裔保镖 Tony Lip',
      'A cyberpunk detective chases a hacker in the neon rain', 'A long english story about a hero, 龙', 'pure english', '纯中文',
      'A cat wakes up\n默认单镜 5 秒。', 'iPhone 发布会', 'AI 短剧 Wind Comic 上线', 'OK', '好',
    ];
    // 再造一批:n 个汉字 + m 个字母,覆盖 4:1 边界两侧
    for (let n = 0; n <= 6; n++) for (let m = 0; m <= 30; m += 3) samples.push('漫'.repeat(n) + ' ' + 'a'.repeat(m));
    for (const s of samples) expect(detectLanguage(s), JSON.stringify(s)).toBe(detectBefore(s));
  });

  it('countScripts:假名不含「・」「ー」;各类分开计', () => {
    expect(countScripts('アイ・ー')).toMatchObject({ kana: 2 });
    expect(countScripts('漢字かなカナ한글abcДа')).toEqual({ han: 2, kana: 4, hangul: 2, latin: 3, cyrillic: 2 });
  });

  it('normalizeLanguage 的自动识别跟着变:俄文创意 → ru', () => {
    expect(normalizeLanguage('auto', RU)).toBe('ru');
    expect(normalizeLanguage('', JA)).toBe('ja');
    expect(normalizeLanguage('zh', RU), '显式选的仍优先').toBe('zh');
  });
});

describe('一句台词按什么语言配:日文项目的纯汉字句', () => {
  // 句子要够长:不到 4 个字的(「東京駅。」)守门函数一律放行、跟项目语言走,走不到这条例外
  const KANJI_ONLY = '東京駅前広場集合。';

  it('日文项目里全是汉字的一句 → 仍按日文配(按文字判会是中文)', () => {
    expect(lineLanguage('ja', KANJI_ONLY)).toBe('ja');
    expect(lineLanguage(null, KANJI_ONLY), '对照:项目没记').toBe('zh');
  });

  it('例外只放在日文项目:中文、韩文、俄文项目里的纯汉字句是中文;日文项目里的英文句仍是英文', () => {
    expect(lineLanguage('zh', KANJI_ONLY)).toBe('zh');
    expect(lineLanguage('ko', KANJI_ONLY)).toBe('zh');
    expect(lineLanguage('ru', KANJI_ONLY)).toBe('zh');
    expect(lineLanguage('ja', 'Where is the station?')).toBe('en');
    expect(lineLanguage('ru', 'Where is the station?'), '俄语项目里整句拉丁字母的是外文').toBe('en');
  });

  it('中文项目里假名很多的一句(日文翻译稿)→ 日文', () => {
    expect(lineLanguage('zh', JA)).toBe('ja');
  });

  it('中文项目里夹着「の」的一句 → 仍是中文', () => {
    expect(lineLanguage('zh', '真红の剑,出鞘!')).toBe('zh');
    expect(lineLanguage(null, '你の心')).toBe('zh');
  });
});

describe('首次出片:一句台词念什么、按什么语言', () => {
  it('中文:夹着的英文单词去掉、三个字母以内的缩写保留(主管线一直以来的规矩,一字不变)', () => {
    expect(voiceLineFor('zh', '我用 iPhone 拍的,AI 剪的')).toEqual({ text: '我用 拍的,AI 剪的', language: 'zh' });
    expect(voiceLineFor('zh', '你好,欢迎回来。')).toEqual({ text: '你好,欢迎回来。', language: 'zh' });
  });

  it('基本区末尾的生僻字也算汉字(原来只认到 U+9FA5,这类字单独成句会被跳过)', () => {
    expect(voiceLineFor('zh', '\u9fa6\u9fb4')).toEqual({ text: '\u9fa6\u9fb4', language: 'zh' });
  });

  it('中文项目里整句英文、只有标点 → 不配音(原规矩)', () => {
    expect(voiceLineFor('zh', 'Welcome to the show')).toBeNull();
    expect(voiceLineFor('zh', '……!')).toBeNull();
  });

  it('**中文项目里整句俄文、韩文、日文 → 按那种语言念**(项目语言改过、剧本没重写)', () => {
    expect(voiceLineFor('zh', RU)).toEqual({ text: RU, language: 'ru' });
    expect(voiceLineFor('zh', KO)).toEqual({ text: KO, language: 'ko' });
    expect(voiceLineFor('zh', JA)).toEqual({ text: JA, language: 'ja' });
  });

  it('非中文项目:整句照念,英文单词不删;没有可念的文字 → 不配音', () => {
    expect(voiceLineFor('ru', 'Мой iPhone опять сломался')).toEqual({ text: 'Мой iPhone опять сломался', language: 'ru' });
    expect(voiceLineFor('es', ES)).toEqual({ text: ES, language: 'es' });
    for (const blank of ['...', '?!', '  ']) expect(voiceLineFor('ru', blank), blank).toBeNull();
  });
});

describe('取剧本里观众听到、看到的文字', () => {
  it('台词和旁白都要;空的、不是字符串的、形状不对的跳过', () => {
    expect(scriptLines({ shots: [{ dialogue: '你好', narration: '夜深了。' }, { dialogue: '  ' }, { dialogue: 5 }, null, { narration: '天亮了。' }] }))
      .toEqual(['你好', '夜深了。', '天亮了。']);
    for (const bad of [null, undefined, 'x', {}, { shots: 'x' }]) expect(scriptLines(bad)).toEqual([]);
  });
});

describe('按台词给建议语言', () => {
  it('日文台词 → 日文,确定', () => {
    expect(suggestLanguageFromLines([JA, '東京駅。', 'ありがとう。'])).toEqual({ language: 'ja', confident: true });
  });

  it('韩文、俄文、中文 → 各自,确定', () => {
    expect(suggestLanguageFromLines([KO])).toEqual({ language: 'ko', confident: true });
    expect(suggestLanguageFromLines([RU])).toEqual({ language: 'ru', confident: true });
    expect(suggestLanguageFromLines(['他慢慢推开门,在门口停住了。'])).toEqual({ language: 'zh', confident: true });
  });

  it('判成英文时不确定(可能是西 / 法 / 德 / 葡)', () => {
    expect(suggestLanguageFromLines([ES])).toEqual({ language: 'en', confident: false });
    expect(suggestLanguageFromLines(['She opened the door and stopped.'])).toEqual({ language: 'en', confident: false });
  });

  it('台词太少、没有台词、不是字符串 → 不给建议', () => {
    expect(suggestLanguageFromLines([])).toBeNull();
    expect(suggestLanguageFromLines(['好。', '嗯'])).toBeNull();
    expect(suggestLanguageFromLines(['...', '123'])).toBeNull();
    expect(suggestLanguageFromLines(null as unknown as string[])).toBeNull();
    expect(suggestLanguageFromLines([42, null, '好'] as unknown as string[])).toBeNull();
  });
});

describe('文案的字数上限和语言要求', () => {
  it('中日韩按原字数;字母文字放宽(卡片 1.75 倍,平台文字 2.5 倍)', () => {
    for (const l of [undefined, null, 'zh', 'ja', 'ko'] as const) {
      expect(isFullWidthLanguage(l)).toBe(true);
      expect(copyCharLimit(16, l, 'card')).toBe(16);
      expect(copyCharLimit(30, l, 'text')).toBe(30);
    }
    for (const l of ['en', 'ru', 'es', 'fr', 'de', 'pt'] as const) {
      expect(isFullWidthLanguage(l)).toBe(false);
      expect(copyCharLimit(16, l, 'card')).toBe(28);
      expect(copyCharLimit(30, l, 'text')).toBe(75);
    }
  });

  it('语言要求:中文或不给 → 空串;别的语言点名写什么、用什么写', () => {
    expect(viewerLanguageRule(undefined, '标题')).toBe('');
    expect(viewerLanguageRule(null, '标题')).toBe('');
    expect(viewerLanguageRule('zh', '标题')).toBe('');
    const ru = viewerLanguageRule('ru', '标题和话题', '标题≤75 个字符');
    expect(ru).toContain('输出语言');
    expect(ru).toContain('标题和话题');
    expect(ru).toContain('Russian');
    expect(ru).toContain('Русский');
    expect(ru).toContain('标题≤75 个字符');
    expect(viewerLanguageRule('ja', '标题')).not.toContain('换成');
  });

  it('润色:知道语言 → 点名;不知道 → 中文原文不加、外文原文要求保持原文语言(不点名英文)', () => {
    expect(polishLanguageRule('ru', '随便什么')).toContain('Russian');
    expect(polishLanguageRule('zh', '随便什么')).toBe('');
    expect(polishLanguageRule(null, '他慢慢推开门。')).toBe('');
    const es = polishLanguageRule(null, ES);
    expect(es).toContain('保持原文的语言');
    expect(es).not.toContain('English');
    expect(polishLanguageRule(undefined, RU)).toContain('保持原文的语言');
  });
});

describe('钩子、发布文案、文案矩阵:中文提示词逐字不变,别的语言加要求、放宽上限', () => {
  const input = { idea: '冷萃咖啡', genre: '广告', synopsis: '清晨一杯冷萃' };
  // 改之前(v12.86 – v13.26)的原文
  const HOOK_BEFORE = '你是短视频投放操盘手。为一条竖屏广告写 5 条开场 Hook(头 2 秒的卡片大字),严格只输出 JSON:' +
    '{"hooks":["每条≤14字,优先痛点问句(带?),其次反常识陈述/数字利益点"]}' +
    '。禁止《广告法》违禁词,禁止换行。';
  const PUBLISH_BEFORE = '你是短视频运营。为一条竖屏广告成片写发布素材,严格只输出 JSON(不要 markdown):' +
    '{"titles":["3 条候选标题,每条≤30字,带钩子但不夸大"],"hashtags":["≤8 个话题词,不带#号"],"coverTitle":"封面大字≤12字"}' +
    '。禁止《广告法》违禁词(最/第一/顶级/根治等)。';
  const MATRIX_BEFORE = '你是电商投放文案。为一条竖屏广告写发布文案矩阵,严格只输出 JSON:' +
    '{"short":["8 条信息流短标题,每条≤20字,钩子各不同(痛点/好奇/数字/反差)"],' +
    '"medium":[{"title":"≤20字","body":"≤60字正文"} 共 8 条],' +
    '"long":["4 条小红书风种草长文,每条≤300字,口语化第一人称"]}' +
    '。禁止《广告法》违禁词(最/第一/顶级/根治等)。';

  it('中文或不给语言:system 和改之前逐字相同', () => {
    for (const language of [undefined, null, 'zh'] as const) {
      expect(buildHookIdeasPrompt({ ...input, language }).system).toBe(HOOK_BEFORE);
      expect(buildPublishCopyPrompt({ ...input, language }).system).toBe(PUBLISH_BEFORE);
      expect(buildCopyMatrixPrompt({ ...input, language }).system).toBe(MATRIX_BEFORE);
    }
  });

  it('俄文:system 末尾加上语言要求和换算后的字数', () => {
    const hook = buildHookIdeasPrompt({ ...input, language: 'ru' }).system;
    expect(hook.startsWith(HOOK_BEFORE)).toBe(true);
    expect(hook).toContain('Russian');
    expect(hook).toContain(`每条≤${copyCharLimit(14, 'ru', 'card')} 个字符`);
    const pub = buildPublishCopyPrompt({ ...input, language: 'ru' }).system;
    expect(pub.startsWith(PUBLISH_BEFORE)).toBe(true);
    expect(pub).toContain('标题每条≤75 个字符');
    expect(pub).toContain(`封面大字≤${copyCharLimit(12, 'ru', 'card')} 个字符`);
    const mx = buildCopyMatrixPrompt({ ...input, language: 'ru' }).system;
    expect(mx.startsWith(MATRIX_BEFORE)).toBe(true);
    expect(mx).toContain('长文≤750 个字符');
  });

  it('日文:加语言要求,字数不放宽', () => {
    const hook = buildHookIdeasPrompt({ ...input, language: 'ja' }).system;
    expect(hook).toContain('Japanese');
    expect(hook).toContain('每条≤14 个字符');
  });

  it('钩子解析:英文钩子 17-28 个字符,给了语言才留得下(改之前一律丢掉、整个请求报「无合规 hook」)', () => {
    const raw = JSON.stringify({ hooks: ['Tired of cold coffee?', 'Your mornings, upgraded', 'Wake up to real flavor now'] });
    expect(parseHookIdeas(raw), '对照:不给语言').toBeNull();
    expect(parseHookIdeas(raw, 'en')).toEqual(['Tired of cold coffee?', 'Your mornings, upgraded', 'Wake up to real flavor now']);
    expect(parseHookIdeas(JSON.stringify({ hooks: ['x'.repeat(29)] }), 'en'), '超过 28 个仍丢').toBeNull();
    expect(parseHookIdeas(JSON.stringify({ hooks: ['あ'.repeat(17)] }), 'ja'), '日文仍按 16').toBeNull();
    expect(parseHookIdeas(JSON.stringify({ hooks: ['あ'.repeat(16)] }), 'ja')).toEqual(['あ'.repeat(16)]);
  });

  it('发布文案解析:英文标题按 75 截,中文仍按 30', () => {
    const title = 'A'.repeat(70) + ' end';
    const raw = JSON.stringify({ titles: [title], hashtags: ['coldbrew'], coverTitle: 'Cold brew, real taste' });
    const en = parsePublishCopy(raw, 'en')!;
    expect(en.titles[0]).toBe(title);
    expect(en.coverTitle).toBe('Cold brew, real taste');
    const zh = parsePublishCopy(raw)!;
    expect(zh.titles[0]).toHaveLength(30);
    expect(zh.coverTitle).toHaveLength(12);
  });

  it('文案矩阵解析:英文按放宽后的上限', () => {
    const raw = JSON.stringify({ short: ['B'.repeat(45)], medium: [{ title: 'T'.repeat(45), body: 'b'.repeat(140) }], long: ['l'.repeat(700)] });
    const en = parseCopyMatrix(raw, 'en')!;
    expect(en.short[0]).toHaveLength(45);
    expect(en.medium[0].body).toHaveLength(140);
    expect(en.long[0]).toHaveLength(700);
    const zh = parseCopyMatrix(raw)!;
    expect(zh.short[0]).toHaveLength(20);
    expect(zh.medium[0].body).toHaveLength(60);
    expect(zh.long[0]).toHaveLength(300);
  });
});

describe('分发包、拆集、剧本草稿:中文不变,别的语言加要求', () => {
  const dist = { title: '片名', synopsis: '一部关于咖啡的短片', genre: '广告', hooks: ['清晨'], platforms: ['douyin', 'tiktok'] as const };

  it('分发包:中文或不给与改之前相同;俄文加要求且说明发布建议照常中文', () => {
    const before = buildDistributionPrompt({ ...dist, platforms: [...dist.platforms] });
    expect(buildDistributionPrompt({ ...dist, platforms: [...dist.platforms], language: 'zh' })).toBe(before);
    expect(before).not.toContain('输出语言');
    const ru = buildDistributionPrompt({ ...dist, platforms: [...dist.platforms], language: 'ru' });
    expect(ru.startsWith(before)).toBe(true);
    expect(ru).toContain('Russian');
    expect(ru).toContain('发布建议 tips 照常用中文');
  });

  it('拆集:中文或不给与改之前相同;英文加要求、集标题放宽到 30 个字符', () => {
    const before = buildSplitSystemPrompt();
    expect(buildSplitSystemPrompt('zh')).toBe(before);
    expect(before).toContain('本集标题(≤12字)');
    expect(before).not.toContain('输出语言');
    const en = buildSplitSystemPrompt('en');
    expect(en.startsWith(before)).toBe(true);
    expect(en).toContain('English');
    expect(en).toContain('集标题≤30 个字符');
  });

  it('剧本草稿:中文或不给与改之前相同;俄文追加主管线同款的编剧语种铁律', () => {
    const before = getSlimWriterPrompt('cinematic', { note: 'n' });
    expect(getSlimWriterPrompt('cinematic', { note: 'n', language: 'zh' })).toBe(before);
    const ru = getSlimWriterPrompt('cinematic', { note: 'n', language: 'ru' });
    expect(ru.startsWith(before)).toBe(true);
    expect(ru).toContain('OUTPUT LANGUAGE = RUSSIAN');
  });
});
