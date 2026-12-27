import {
  briefFieldMax,
  briefFields,
  briefKinds,
  validBriefTime,
  type BriefKind,
  type CreativeBrief,
} from './creative-brief';
import { checkAndSanitize } from './prompt-guardrails';

const invalid = { ok: false, error: '创作简报的类型、字段或时长有误，请检查后重试。' } as const;
type Checked = { ok: true; value?: CreativeBrief } | { ok: false; error: string };
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

// Do not spread caller data into the queue or an engine prompt. Reject fields from other workflows.
export function checkBrief(input: unknown): Checked {
  if (input === undefined) return { ok: true };
  if (
    !record(input) ||
    Object.keys(input).length !== 2 ||
    typeof input.kind !== 'string' ||
    !Object.hasOwn(briefKinds, input.kind) ||
    !record(input.fields)
  )
    return invalid;
  const kind = input.kind as BriefKind;
  const allowed = briefFields(kind);
  if (Object.keys(input.fields).some((k) => !allowed.some(([field]) => k === field))) return invalid;
  const value: CreativeBrief = { kind, fields: {} };
  for (const [key] of allowed) {
    const raw = input.fields[key];
    if (raw === undefined) continue;
    if (
      typeof raw !== 'string' ||
      raw.length > briefFieldMax(key) ||
      (key === 'seconds' && !validBriefTime(raw))
    )
      return invalid;
    if (!raw.trim()) continue;
    const checked = checkAndSanitize(raw, { task: 'creation' });
    if (!checked.ok) return { ok: false, error: checked.userMessage };
    value.fields[key] = checked.sanitized.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  }
  return { ok: true, value };
}
