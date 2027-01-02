/** Only translated text belongs in this tab. Never persist requests or authorization data. */
export type TranslationBuffer = {
  revision: string;
  at: number;
  segments: string[];
  before?: string[];
};
export type TranslationSlot = { scope: string; edition: string; lang: string; line: string };
export function translationKey({ scope, edition, lang, line }: TranslationSlot) {
  return 'wc:translation:1:' + JSON.stringify([scope, edition, lang, line]);
}
export const translationBufferLifetime = 24 * 60 * 60 * 1000;
function segments(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 12 &&
    value.every((s) => typeof s === 'string' && s.length <= 4096)
  );
}
export function parseTranslationBuffer(raw: string | null, now = Date.now()): TranslationBuffer | null {
  if (!raw || raw.length > 650000) return null;
  try {
    const data = JSON.parse(raw);
    if (
      !data ||
      !Number.isSafeInteger(data.at) ||
      data.at > now ||
      now - data.at >= translationBufferLifetime ||
      typeof data.revision !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.revision) ||
      !segments(data.segments) ||
      (data.before !== undefined && !segments(data.before))
    )
      return null;
    return { revision: data.revision, at: data.at, segments: data.segments, before: data.before };
  } catch {
    return null;
  }
}
