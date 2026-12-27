import { createHash } from 'node:crypto';
import type { ParsedScript } from './script-parser';
import type { Script, ScriptShot } from '@/types/agents';

type Suggestion = { sourceScene?: unknown; sourceLine?: unknown; sourceEnd?: unknown };
const clean = (s: unknown) =>
  typeof s === 'string'
    ? s
        .trim()
        .normalize('NFC')
        .replace(/\s+/gu, ' ')
        .replace(
          /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？、；]) (?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,
          '$1',
        )
    : '';
// A prefix of a Latin or Cyrillic word is not a quotation. CJK excerpts can end between characters.
const wordEnd = /[\p{Script=Latin}\p{Script=Cyrillic}\p{N}\p{M}]$/u;
const wordStart = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{N}\p{M}]/u;
function excerpt(phrase: string, text: string) {
  return phrase.startsWith(text) && !(wordEnd.test(text) && wordStart.test(phrase.slice(text.length)));
}
const valid = (n: unknown, count: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= count;

/**
 * Source coordinates are one-based positions in the parsed input, independent of the edited cut.
 * The model can suggest coordinates, never a revision or a verified source record.
 */
export function traceScriptSource(script: Script, parsed: ParsedScript | null) {
  if (!Array.isArray(script?.shots)) return;
  const revision = parsed
    ? createHash('sha256').update(parsed.rawText.replace(/\r\n?/g, '\n')).digest('hex')
    : '';
  const scenes = parsed?.scenes ?? [];
  const lines = scenes.map((s) => s.dialogues.map((d) => clean(d.line)));
  const matches = new Map<string, Array<[number, number]>>();
  lines.forEach((list, i) =>
    list.forEach((text, j) => {
      if (!text) return;
      if (!matches.has(text)) matches.set(text, []);
      matches.get(text)!.push([i + 1, j + 1]);
    }),
  );
  for (const shot of script.shots as Array<ScriptShot & Suggestion>) {
    if (!shot || typeof shot !== 'object') continue;
    const { sourceScene, sourceLine, sourceEnd = sourceLine } = shot;
    delete shot.sourceScene;
    delete shot.sourceLine;
    delete shot.sourceEnd;
    delete shot.scriptSource;
    if (!parsed) continue;
    const text = clean(shot.dialogue);
    let scene = valid(sourceScene, scenes.length) ? sourceScene : undefined;
    let start: number | undefined;
    let end: number | undefined;
    let kind: 'exact' | 'excerpt' | 'scene' | 'unresolved' = 'unresolved';
    if (scene && text) {
      const source = lines[scene - 1];
      if (valid(sourceLine, source.length) && valid(sourceEnd, source.length) && sourceEnd >= sourceLine) {
        const phrase = clean(source.slice(sourceLine - 1, sourceEnd).join(' '));
        if (phrase === text || (sourceLine === sourceEnd && excerpt(phrase, text))) {
          start = sourceLine;
          end = sourceEnd;
          kind = phrase === text ? 'exact' : 'excerpt';
        }
      }
    }
    // Invalid scene indexes cannot silently point to unrelated text in another scene.
    if (!start && text && (scene || sourceScene === undefined)) {
      let available = matches.get(text) ?? [];
      if (scene) available = available.filter(([n]) => n === scene);
      if (available.length === 1) {
        [scene, start] = available[0];
        end = start;
        kind = 'exact';
      }
    }
    if (scene && !start) kind = 'scene';
    shot.scriptSource = {
      revision,
      kind,
      ...(scene ? { scene, sceneId: scenes[scene - 1].id } : {}),
      ...(start ? { start, end } : {}),
    };
  }
}
