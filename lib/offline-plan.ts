export const localRenderFormat = 'wind-comic/offline-v1';
export function offlineTemplate(input: { shotNumber: number }[]) {
  const ids = input.map((s) => s.shotNumber);
  if (
    !ids.length ||
    ids.length > 8 ||
    new Set(ids).size !== ids.length ||
    !ids.every((i) => Number.isSafeInteger(i) && i >= 1)
  )
    return null;
  return {
    format: localRenderFormat,
    clips: ids.map((n) => ({ file: 'shot-' + n + '.mp4', start: 0, transition: 'cut' as const, frames: 6 })),
  };
}
