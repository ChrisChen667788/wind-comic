import { createHash } from 'node:crypto';
import { breakDown, lockedIntent, lockProblem, sourceScript } from './script-intent';
import { stripNonDialogueBrackets } from './text-control';
import { checkAdCompliance } from './ad-compliance';
import { isCommercialIdea } from './end-card';
import type { Script } from '@/types/agents';

export function reviewedScript(text: string, mode: unknown, seconds?: number, ad = false) {
  if (!lockedIntent(mode)) return;
  const data = breakDown(text, mode);
  if (!data.ok) return data;
  const commercial = ad || isCommercialIdea(text);
  for (const shot of data.shots) {
    if (!shot.dialogue) continue;
    if (stripNonDialogueBrackets(shot.dialogue) !== shot.dialogue)
      return {
        ok: false as const,
        reason: '第 ' + shot.line + ' 行配音时会被清理，请将舞台指示另起一行加 △，检查空格和标点。',
      };
    if (commercial && checkAdCompliance(shot.dialogue).length)
      return { ok: false as const, reason: '第 ' + shot.line + ' 行含需调整的广告措辞，请校对后重新锁定。' };
  }
  const revision = createHash('sha256').update(text.trim().replace(/\r\n?/g, '\n')).digest('hex');
  return {
    ok: true as const,
    script: sourceScript(data, revision, seconds),
    check: (script: Script) => lockProblem(data, mode, script, revision),
  };
}
