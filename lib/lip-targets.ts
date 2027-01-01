import type { ScriptShot } from '@/types/agents';

export type LipTarget = {
  shot: number;
  speaker: string;
  text: string;
  view: '旁白或画外音' | '待确认说话人' | '多人同框' | '脸部过远' | '特写' | '核对可见脸';
  startMs: number;
  endMs: number;
  entryMs: number;
  audioEndMs?: number;
  overMs?: number;
  problems: string[];
  revision: string;
  face?: string;
  audio?: string;
};

export type LipApproval = {
  shot: number;
  revision: string;
  speaker: string;
  singleFace: true;
  allowSend: true;
};
export function matchesApproval(target: LipTarget, value: unknown): value is LipApproval {
  const a = value as Partial<LipApproval> | null;
  return (
    !!a &&
    !target.problems.length &&
    !!target.revision &&
    a.revision === target.revision &&
    target.shot === a.shot &&
    target.speaker === a.speaker &&
    a.singleFace === true &&
    a.allowSend === true
  );
}

export function shotIdentity(shot: ScriptShot) {
  const clean = (s: unknown) => (typeof s === 'string' ? s.trim() : '');
  const cast = [
    ...new Set((Array.isArray(shot.characters) ? shot.characters : []).map(clean).filter(Boolean)),
  ];
  const explicit = clean(shot.speaker);
  const text = clean(shot.dialogue);
  const label = text.match(/^([^：:\n]{1,25})[：:](?!\d)/u)?.[1]?.trim();
  const isOff =
    /^(?:[（(【\[]\s*)?(?:旁白|画外音|内心独白|独白|解说|narrator\b|voice.?over\b|v\.?o\.?\b|o\.?s\.?\b)/i;
  const off =
    shot.offScreen === true ||
    isOff.test(explicit) ||
    isOff.test(text) ||
    /^[^：:\n]{0,24}[（(【\[]\s*(?:画外音|旁白|内心独白|V\.?O\.?|O\.?S\.?)\s*[）)】\]]/i.test(text);
  const speaker = explicit || label || (off ? '画外音' : cast.length === 1 ? cast[0] : '');
  const mismatch = !!(label && explicit && label !== explicit);
  const multiple = /[\r\n]\s*[^：:\n]{1,25}[：:]/.test(text);
  const outside = off || isOff.test(speaker) || (!!speaker && !cast.includes(speaker));
  const unknown = !speaker || mismatch || multiple;
  return { cast, speaker, outside, unknown };
}

export function inspectTarget(
  shot: ScriptShot,
  startMs: number,
  endMs: number,
  audio?: {
    durationSec?: unknown;
    speaker?: unknown;
    text?: unknown;
    offsetMs?: unknown;
    localOnly?: boolean;
  },
) {
  const { cast, speaker, outside, unknown } = shotIdentity(shot);
  const size = typeof shot.shotSize === 'string' ? shot.shotSize.trim() : '';
  const tight = /特写|近景|\b(?:ECU|MCU|CU|close[ -]?up)\b/i.test(size);
  const wide =
    /全景|远景|大全|\b(?:ELS|LS|WS|EWS|wide|long shot|full shot|establishing)\b/i.test(size) && !tight;
  const view: LipTarget['view'] = outside
    ? '旁白或画外音'
    : unknown
      ? '待确认说话人'
      : cast.length !== 1
        ? '多人同框'
        : wide
          ? '脸部过远'
          : tight
            ? '特写'
            : '核对可见脸';
  const problems: string[] = [];
  if (outside) problems.push('保留原声，不驱动画面中的其他人。');
  else if (unknown) problems.push('请标明唯一说话人，分开多人台词。');
  else if (cast.length !== 1) problems.push('引擎无法指定多人中的一张脸，请单独切到说话人。');
  else if (wide) problems.push('换用能看清嘴部的近景。');
  if (audio?.localOnly) problems.push('本地原声及其派生版本仅供本机使用。');
  if (
    audio &&
    (typeof audio.speaker !== 'string' ||
      audio.speaker.trim() !== speaker ||
      typeof audio.text !== 'string' ||
      audio.text.trim() !== shot.dialogue?.trim())
  )
    problems.push('配音说话人或台词与当前剧本不符，请复核录音。');
  const duration =
    typeof audio?.durationSec === 'number' && Number.isFinite(audio.durationSec)
      ? Math.round(audio.durationSec * 1000)
      : 0;
  const offset = audio?.offsetMs ?? 0;
  const valid =
    typeof offset === 'number' &&
    Number.isSafeInteger(offset) &&
    offset >= 0 &&
    offset < duration &&
    Number.isSafeInteger(duration);
  if (!valid) problems.push('缺少有效配音时长或入点。');
  const overMs = valid ? Math.max(0, startMs + duration - endMs) : undefined;
  if (overMs) problems.push('对白超出镜头 ' + overMs + ' ms，请调整录音或延长镜头。');
  if (
    shot.duration === undefined ||
    !Number.isFinite(shot.duration) ||
    shot.duration <= 0 ||
    endMs <= startMs
  )
    problems.push('请先确认镜头时长。');
  return {
    shot: shot.shotNumber,
    text: shot.dialogue?.trim() || '',
    speaker,
    view,
    startMs,
    endMs,
    entryMs: startMs + (valid ? offset : 0),
    audioEndMs: valid ? startMs + duration : undefined,
    overMs,
    problems,
  };
}
