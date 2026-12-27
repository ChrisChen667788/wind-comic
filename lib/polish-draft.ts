export type PolishDraft = { assetId: string; revision: string; text: string; at: number };
export const draftLifetime = 24 * 60 * 60 * 1000;
export function polishDraftKey(reader: string, project: string) {
  return 'wind.polish.v1.' + JSON.stringify([reader, project]);
}
export function parseDraft(raw: string | null, now = Date.now()): PolishDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (
      !v ||
      typeof v.assetId !== 'string' ||
      !v.assetId ||
      typeof v.revision !== 'string' ||
      !/^[a-f0-9]{64}$/.test(v.revision) ||
      typeof v.text !== 'string' ||
      !v.text.trim() ||
      v.text.length > 32000 ||
      !Number.isSafeInteger(v.at) ||
      v.at > now ||
      now - v.at >= draftLifetime
    )
      return null;
    return { assetId: v.assetId, revision: v.revision, text: v.text, at: v.at };
  } catch {
    return null;
  }
}
export function draftConflict(
  draft: Pick<PolishDraft, 'assetId' | 'revision'>,
  current: { assetId: string; revision: string },
) {
  return draft.assetId !== current.assetId || draft.revision !== current.revision;
}
