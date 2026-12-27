import type { CreativeBrief } from './creative-brief';
import { isShotDuration } from './shot-video-capabilities';
import { nameKey } from './name-key';
import { isPlaceholderUrl } from './placeholder-provenance';
import { stripNonDialogueBrackets } from './text-control';

/** Explicit deliverables from the user's brief, before creative prompt expansion. */
export interface CreationRequirements {
  creativeBrief?: CreativeBrief;
  animation: boolean;
  lead?: string;
  minSeconds?: number;
  mandarinVoice: boolean;
  defaultShotSeconds?: number;
}

export function readCreationRequirements(brief: string, duration?: unknown): CreationRequirements {
  const animation = /动画短片|原创(?:中文)?动[画漫]|动[画漫]短片|animated short(?: film)?/i.test(brief) || /为主角的动[画漫]/.test(brief);
  const namedLead = /以[“「《]?([\p{L}\p{N}·]{1,20})[”」》]?为主角/u;
  const unprefixedLead = /(?:^|[，,：:\s]|(?:秒|分钟|min(?:utes?)?)的)[“「《]?([\p{L}\p{N}·]{1,12})[”」》]?为主角/iu;
  const lead = animation ? (namedLead.exec(brief) ?? unprefixedLead.exec(brief))?.[1] : undefined;
  // Only a lower bound on the film, not a duration for a shot, pause or line.
  const minimum = /(?:^|[，。；,;\s]|一部|一段|全片|成片|片长|总时长)(?:不少于|至少|不低于)\s*(\d+(?:\.\d+)?|一)\s*(分钟|min(?:utes?)?|秒|seconds?)/i.exec(brief);
  const value = minimum?.[1] === '一' ? 1 : Number(minimum?.[1]);
  const seconds = value * (/^(?:分钟|min)/i.test(minimum?.[2] ?? '') ? 60 : 1);
  const speech = /普通话(?:人声|配音|对白|台词|旁白)/;
  const mandarinVoice = brief.split(/[，。；,;！!？?]/).some(clause =>
    speech.test(clause) && !/(?:无需|不要|不用|没有|不需要|禁用|不含|无须|无)(?:任何|使用|添加)?(?:清晰的?)?普通话/.test(clause));
  return {
    animation, lead, mandarinVoice,
    minSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    defaultShotSeconds: isShotDuration(duration) ? parseInt(duration, 10) : undefined,
  };
}

export function scriptRequirements(
  req: CreationRequirements, shots: ReadonlyArray<{ duration?: number; characters?: string[]; dialogue?: string }>,
): string[] {
  const problems: string[] = [];
  const lead = req.lead;
  // 名字按同一套规则比(繁简、全半角、标点不算不同):brief 写「陳曉明」、剧本写「陈晓明」是同一个人
  if (lead && !shots.some(s => s.characters?.some((c) => nameKey(c) === nameKey(lead)))) problems.push(`分镜角色表缺少指定主角「${req.lead}」`);
  if (req.minSeconds) {
    const planned = shots.reduce((sum, s) => sum + (Number(s.duration) > 0 ? Number(s.duration) : req.defaultShotSeconds || 0), 0);
    if (planned < req.minSeconds) problems.push(`分镜合计 ${planned} 秒，成片要求至少 ${req.minSeconds} 秒`);
  }
  if (req.mandarinVoice && !shots.some(s => /\p{Script=Han}/u.test(stripNonDialogueBrackets(s.dialogue || '').replace(/^[^：:]{1,16}[：:]\s*/, '')))) {
    problems.push('剧本缺少可朗读的普通话台词');
  }
  return problems;
}

export function hasStoryboardImage(url?: string): url is string {
  return typeof url === 'string' && /^(?:https?:\/\/|\/api\/serve-file\?|data:image\/(?:png|jpeg|webp);base64,)/i.test(url) && !isPlaceholderUrl(url);
}

export function writerRequirements(req?: CreationRequirements): string {
  if (!req) return '';
  return [
    req.lead && `角色表和出镜角色沿用指定名称「${req.lead}」。`,
    req.minSeconds && `分镜时长之和须覆盖成片下限 ${req.minSeconds} 秒，并为转场留余量。`,
    req.defaultShotSeconds && `默认单镜 ${req.defaultShotSeconds} 秒。`,
    req.mandarinVoice && '在 dialogue 字段写出实际要朗读的中文台词，标明发言角色。',
  ].filter(Boolean).join('\n');
}

export function deliveryRequirements(
  req: CreationRequirements,
  shotNumbers: number[],
  edit: { finalVideoUrl?: string; composedShots?: number[]; mixedSpeech?: boolean } | null,
  reviewPassed?: boolean,
  measuredSeconds?: number,
): string[] {
  const problems: string[] = [];
  if (req.animation) {
    if (!edit?.finalVideoUrl || reviewPassed !== true) problems.push('动画成片缺失或制片审核未通过');
    const included = new Set(edit?.composedShots);
    const missing = shotNumbers.filter(n => !included.has(n));
    if (missing.length) problems.push('成片缺少镜号 ' + missing.join('、'));
  }
  if (req.mandarinVoice && !edit?.mixedSpeech) problems.push('成片未确认混入普通话配音');
  if (req.minSeconds && !(Number.isFinite(measuredSeconds) && Number(measuredSeconds) >= req.minSeconds)) {
    problems.push('成片实测时长 ' + (measuredSeconds ?? '未知') + ' 秒，要求至少 ' + req.minSeconds + ' 秒');
  }
  return problems;
}
