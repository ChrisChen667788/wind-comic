import type { Script, ScriptShot } from '@/types/agents';
import { documentLines } from './script-document';
import { sanitizeInput } from './validation';

export const intentNames = {
  auto: '创意起步',
  preserve: '保留全文',
  split: '只拆分镜',
  adapt: '允许改写',
} as const;
export type ScriptIntent = keyof typeof intentNames;
export type LockedIntent = 'preserve' | 'split';
export function lockedIntent(mode: unknown): mode is LockedIntent {
  return mode === 'preserve' || mode === 'split';
}

type SourceShot = ScriptShot & {
  place: NonNullable<NonNullable<ScriptShot['scriptSource']>['document']>;
  line: number;
  scene: number;
  ordinal: number;
};
export type Breakdown = { ok: true; shots: SourceShot[]; spoken: number } | { ok: false; reason: string };
const speaker = /^([\p{L}·][\p{L}\p{N}· ._’'-]{0,39})\s*[:：]\s*(.*)$/u;
const heading =
  /^(?:场景|場景|场次|場次|scene)\s*[:：]\s*(.+)$|^(第[一二三四五六七八九十百零〇两\d]+场(?:\s.*)?|(?:INT|EXT)\.\s+.+)$/i;

// Shared preview only. The server always builds its own shots from the reviewed text.
export function breakDown(text: string, mode: LockedIntent): Breakdown {
  const source = text.trim();
  if (source.length > 32000)
    return { ok: false, reason: '锁定稿超过 32,000 字，请分段制作，系统不会自行删减。' };
  if (source !== sanitizeInput(source)) return { ok: false, reason: '原稿含需清理的标记，请处理后再锁定。' };
  const shots: SourceShot[] = [];
  let scene = 0,
    ordinal = 0,
    location = '',
    headingLine = 0,
    spoken = 0;
  for (const { raw, place } of documentLines(source).entries) {
    const { line } = place;
    if (/^(?:场景|場景|场次|場次|scene)\s*[:：]$/i.test(raw))
      return { ok: false, reason: '第 ' + line + ' 行缺少场景名称。' };
    const title = heading.exec(raw);
    if (title) {
      if (headingLine) return { ok: false, reason: '第 ' + headingLine + ' 行的场景没有内容。' };
      headingLine = line;
      location = title[1] || title[2];
      scene++;
      ordinal = 0;
      continue;
    }
    if (!scene) scene = 1;
    headingLine = 0;
    const visual = /^(?:[△▲]|画面\s*[:：]|动作\s*[:：])\s*/.exec(raw);
    const role = !visual && speaker.exec(raw);
    if (!role && !visual && mode === 'split')
      return { ok: false, reason: '第 ' + line + ' 行缺少说话人。请写成「角色：对白」，或在动作前加 △。' };
    const dialogue = visual ? '' : role ? role[2].trim() : raw;
    const action = visual ? raw.slice(visual[0].length).trim() : '';
    if (!action && !dialogue) return { ok: false, reason: '第 ' + line + ' 行缺少对白或动作。' };
    const name = role ? role[1].trim() : '旁白';
    if (dialogue) {
      ordinal++;
      spoken++;
    }
    shots.push({
      place,
      line,
      scene,
      ordinal,
      shotNumber: shots.length + 1,
      sceneDescription: location || '场景 ' + scene,
      characters: dialogue ? [name] : [],
      action: action || (name === '旁白' ? '跟随旁白展示场景' : name + '说话'),
      emotion: '自然',
      dialogue,
    });
  }
  if (headingLine) return { ok: false, reason: '第 ' + headingLine + ' 行的场景没有内容。' };
  return shots.length ? { ok: true, shots, spoken } : { ok: false, reason: '粘贴原稿后可预览镜头。' };
}

export function sourceScript(
  data: Extract<Breakdown, { ok: true }>,
  revision: string,
  duration?: number,
): Script {
  return {
    title: data.shots[0].sceneDescription,
    synopsis: data.shots[0].action,
    shots: data.shots.map(({ place, line, scene, ordinal, ...shot }) => ({
      ...shot,
      duration,
      scriptSource: {
        document: { ...place },
        revision,
        scene,
        sceneId: 'scene-' + scene,
        ...(shot.dialogue
          ? { kind: 'exact' as const, start: ordinal, end: ordinal }
          : { kind: 'scene' as const }),
      },
    })),
  };
}

// Compare independently of mutable checkpoint and HTTP objects. First disagreement is actionable.
export function lockProblem(
  data: Extract<Breakdown, { ok: true }>,
  mode: LockedIntent,
  script: Script,
  revision: string,
): string | undefined {
  const actual = script?.shots;
  if (!Array.isArray(actual) || actual.length !== data.shots.length)
    return '锁定稿共 ' + data.shots.length + ' 镜，当前镜数不一致，请恢复原稿或选择允许改写。';
  for (const [i, source] of data.shots.entries()) {
    const shot = actual[i];
    let issue: string | undefined;
    if (!shot || shot.shotNumber !== source.shotNumber) issue = '镜头顺序';
    else if ((shot.dialogue ?? '') !== source.dialogue) issue = '对白';
    else if (
      source.dialogue &&
      (!Array.isArray(shot.characters) || shot.characters[0] !== source.characters[0])
    )
      issue = '说话人';
    else if (
      mode === 'preserve' &&
      (shot.sceneDescription !== source.sceneDescription || shot.action !== source.action)
    )
      issue = '场景或动作';
    else if (
      shot.scriptSource &&
      (shot.scriptSource.revision !== revision ||
        shot.scriptSource.scene !== source.scene ||
        (shot.scriptSource.document &&
          (shot.scriptSource.document.line !== source.line ||
            shot.scriptSource.document.page !== source.place.page ||
            shot.scriptSource.document.paragraph !== source.place.paragraph)) ||
        (source.dialogue && shot.scriptSource.start !== source.ordinal))
    )
      issue = '原稿出处';
    if (issue)
      return (
        '原稿第 ' +
        source.line +
        ' 行（镜 ' +
        source.shotNumber +
        '）的' +
        issue +
        '有变化，请恢复原稿或选择允许改写。'
      );
  }
}

// The browser, request guard and queue worker must agree on shot count, including silent shots.
export function scriptBudget(text: unknown, mode: unknown, seconds?: number) {
  if (!lockedIntent(mode) || typeof text !== 'string') return {};
  const summary = breakDown(text, mode);
  return summary.ok ? { shotCount: summary.shots.length, secondsPerShot: seconds } : {};
}
