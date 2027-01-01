// Preserve the next speaker's absolute entry even if the current shot is extended.
export type CueWindow = {
  shot: number;
  durationMs: number;
  speaker: string;
  dialogue: string;
  offsetMs: number;
};
export function measureOverrun(sequence: CueWindow[], shot: number, voiceMs: number) {
  if (!Number.isSafeInteger(voiceMs) || voiceMs <= 0 || voiceMs > 60000) throw new Error('录音长度无效。');
  let time = 0;
  const seen = new Set<number>();
  const slots = sequence.map((row) => {
    if (
      !Number.isSafeInteger(row.shot) ||
      row.shot <= 0 ||
      seen.has(row.shot) ||
      !Number.isSafeInteger(row.durationMs) ||
      row.durationMs <= 0 ||
      !Number.isSafeInteger(row.offsetMs) ||
      row.offsetMs < 0 ||
      row.offsetMs > 10000
    )
      throw new Error('镜号、时长或入点无效。');
    seen.add(row.shot);
    const start = time;
    time += row.durationMs;
    if (!Number.isSafeInteger(time)) throw new Error('时间线过长。');
    return { ...row, start, end: time, entry: start + row.offsetMs };
  });
  const index = slots.findIndex((row) => row.shot === shot);
  if (index < 0) throw new Error('镜号已变化。');
  const target = slots[index];
  // The measured WAV already contains any leading silence. Do not add offsetMs a second time.
  const voiceEnd = target.start + voiceMs;
  const overMs = Math.max(0, voiceEnd - target.end);
  const next = slots
    .slice(index + 1)
    .filter((row) => row.dialogue.trim())
    .map((row) => ({
      shot: row.shot,
      speaker: row.speaker,
      entryMs: row.entry,
      overlapMs: Math.max(0, voiceEnd - row.entry),
    }));
  return {
    shot,
    startMs: target.start,
    durationMs: target.durationMs,
    voiceMs,
    voiceEnd,
    overMs,
    extendedMs: target.durationMs + overMs,
    next: next[0] ?? null,
    conflicts: next.filter((n) => n.overlapMs > 0),
  };
}
