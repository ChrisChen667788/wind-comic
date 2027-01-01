/**
 * 「按下去之前,这一下要花多少钱」—— 唯一出口(v12.435)。
 *
 * ## 为什么要有这个文件
 *
 * 估算逻辑早就在 `lib/budget-estimate`(v12.172)里了,但它只被 `assertBudget` 用于
 * **服务端拦截**:超预算才报错,没超就一声不吭。于是用户点「重生这镜」时看到的是
 * 一个普通按钮,点完钱就没了 —— 直到月底看账单才知道那晚重生了四十次。
 *
 * 竞品里 Runway 的 Director Mode 在每个镜位旁边写着「本镜约消耗 N 积分」,
 * 而那几篇讲 3D 导演台/动作捕捉的文章,共同的卖点就一句话:**别再抽卡烧钱**。
 * 「抽卡贵」不是模型问题,是**代价在按下去之后才出现**的交互问题。
 *
 * ## 诚实边界(这是本文件最要紧的部分)
 *
 * `estimatePipelineCostCny` 刻意**宁高勿低**:未知引擎按最贵档、图像按每镜 1.5 张均摊。
 * 那是给护栏用的口径 —— 拿它当账单展示就会**系统性吓唬用户**。所以这里把
 * 「估得准不准」也一并返回(`confident`),界面必须据此改口:
 * 引擎已知 → 「约 ¥1.2」;引擎未知 → 「最多 ¥3.6(按最贵引擎估)」。
 *
 * **一个数字只有说得清它怎么来的,才配写在按钮上。** 这与 v12.432 那条
 * 「0 是一个结论,只有真读到才配写出来」是同一条规矩,只是换到了钱上。
 */

import type { Locale } from './i18n';
import { estimatePipelineCostCny, videoRatePerSec } from './budget-estimate';

/** 单价表里认识的引擎(与 budget-estimate 的 VIDEO_CNY_PER_SEC 对齐)。 */
const KNOWN_PROVIDERS = new Set(['veo', 'minimax', 'kling', 'keling', 'vidu', 'seedance']);

/**
 * 只收**真有按钮在用**的花费种类。
 *
 * 初版还有 shots-video / storyboard / asset-image 三种,收尾自审时发现零调用 ——
 * 而且 storyboard 用的是 ¥0.45/张,那是护栏口径里「含 1.5 倍重生均摊」的数;
 * 用户明确点一次重出分镜只花一张 ¥0.30,却会被标成 confident 的「约 ¥0.45」,
 * 一个声称准确、实际偏高 50% 的数字 —— 正是本版要消灭的那类谎。
 * 没有调用方的备用件留着只会在接线那天把这个错一起带进界面,所以删了。
 * 要加新入口时,在这里加一种并同时接上按钮。
 */
export type SpendAction =
  /** 跑一整条流水线 */
  | { kind: 'pipeline'; shotCount?: number | null; videoProvider?: string | null; secondsPerShot?: number | null; mode?: string | null }
  /** 重生单镜视频 */
  | { kind: 'shot-video'; videoProvider?: string | null; secondsPerShot?: number | null; mode?: string | null };

export interface CostPreview {
  /** 人民币,已按 0.1 向上取整 */
  cny: number;
  /** 按钮上那句话 */
  label: string;
  /** 展开后的算式,用户要能自己验 */
  detail: string;
  /** 引擎已知 → true;未知按最贵档 → false,界面必须改口 */
  confident: boolean;
}

const IMAGE_CNY_PER_SHOT = 0.45; // 与 budget-estimate 同口径(每镜 ~1.5 张 × ¥0.3)
const YUAN = (n: number) => `¥${n.toFixed(n < 1 ? 2 : 1)}`;

/** 向上取到 0.1,与 estimatePipelineCostCny 的口径一致 —— 两处不同会让用户对不上账。 */
const round1 = (n: number) => Math.ceil(n * 10) / 10;

function providerKnown(p?: string | null): boolean {
  return KNOWN_PROVIDERS.has(String(p || '').toLowerCase());
}

function modeLabel(mode?: string | null): string {
  const m = String(mode || 'std').toLowerCase();
  return m === '4k' ? ' 4K' : m === 'pro' ? ' Pro' : '';
}

// Every locale displays the same CNY amounts. Only the wording changes.
const wording = {
  'zh-CN': ['约', '最多', '镜', '秒', '另含出图与配音约', '引擎未指定,按最贵档估', '这一步预计再花', '这一步最多再花', '继续吗?'],
  'zh-TW': ['約', '最多', '鏡', '秒', '另含出圖與配音約', '引擎未指定，按最高費率估算', '這一步預計再花', '這一步最多再花', '繼續嗎？'],
  en: ['Est.', 'Up to', 'shots', 's', 'including images and dubbing estimated at', 'Unknown engine, highest rate used', 'Estimated additional cost', 'Maximum additional cost', 'Continue?'],
  ja: ['約', '最大', 'カット', '秒', '画像と吹替の概算を含む', 'エンジン不明のため最高単価で計算', '追加費用の見込み', '追加費用の上限', '続けますか？'],
  ko: ['약', '최대', '컷', '초', '이미지와 더빙 예상 비용 포함', '엔진 미지정으로 최고 단가 적용', '예상 추가 비용', '최대 추가 비용', '계속할까요?'],
  ru: ['Около', 'До', 'кадр.', 'с', 'включая изображения и озвучку примерно на', 'Движок неизвестен, взята максимальная ставка', 'Оценка доплаты', 'Максимальная доплата', 'Продолжить?'],
} satisfies Record<Locale, [string, string, string, string, string, string, string, string, string]>;

export function previewCost(a: SpendAction, locale: Locale = 'zh-CN'): CostPreview {
  const [approx, maximum, shotUnit, timeUnit, extras, conservative] = wording[locale];
  const sec = Math.max(3, a.secondsPerShot ?? 6);
  const rate = videoRatePerSec(a.videoProvider, a.mode);
  const known = providerKnown(a.videoProvider);
  const shots = a.kind === 'pipeline' ? Math.max(1, a.shotCount ?? 8) : 0;
  const cny = a.kind === 'pipeline'
    ? estimatePipelineCostCny({ shotCount: shots, videoProvider: a.videoProvider, secondsPerShot: sec, mode: a.mode })
    : round1(sec * rate);
  let detail = `${sec} ${timeUnit} × ${YUAN(rate)}/${timeUnit}${modeLabel(a.mode)}`;
  if (a.kind === 'pipeline') {
    const additional = YUAN(round1(shots * (IMAGE_CNY_PER_SHOT + 0.1)));
    detail = `${shots} ${shotUnit} × ${detail}, ${extras} ${additional}`;
  }
  if (!known) detail += ` — ${conservative}`;
  return { cny, label: `${known ? approx : maximum} ${YUAN(cny)}`, detail, confident: known };
}

/** A retake is an additional charge. Always show the estimate before submitting. */
export function confirmSpendText(a: SpendAction, locale: Locale = 'zh-CN'): string {
  const p = previewCost(a, locale);
  const [, , , , , , estimate, maximum, proceed] = wording[locale];
  return `${p.confident ? estimate : maximum} ${YUAN(p.cny)} (${p.detail})
${proceed}`;
}
