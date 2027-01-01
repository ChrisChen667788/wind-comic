export const migrationEngines = {
  'seedance-ark': 'Seedance (Ark)',
  'minimax-video': 'MiniMax',
  veo: 'Veo',
  kling: 'Kling',
} as const;
export type Engine = keyof typeof migrationEngines;
export function isEngine(v: unknown): v is Engine {
  return typeof v === 'string' && Object.hasOwn(migrationEngines, v);
}
export type VideoMigration = { from: Engine; to: Engine };
export type AffectedProject = {
  id: string;
  title: string;
  receipts: number;
  usage: number;
  revision: string;
  active: VideoMigration | null;
};
// The legacy rescue passes use different names for text-only and fast attempts.
// Keep their original attempt IDs for deduplication, but group them by provider.
export const videoEngineNames: Record<Engine, readonly string[]> = {
  'seedance-ark': ['seedance-ark'],
  'minimax-video': ['minimax-video', 'minimax', 'minimax-t2v', 'minimax-hailuo-fast'],
  veo: ['veo', 'veo-t2v'],
  kling: ['kling', 'keling', 'kling-t2v'],
};
const families = new Map(
  (Object.keys(videoEngineNames) as Engine[]).flatMap((id) =>
    videoEngineNames[id].map((name) => [name, id] as const),
  ),
);
export function videoProviderFamily(raw: string) {
  return families.get(raw.toLowerCase()) ?? raw;
}
// Respect capability checks. A replacement never inserts an unavailable provider.
export function migrateAttempts<T>(
  items: T[],
  identify: (item: T) => string,
  switching?: VideoMigration | null,
): T[] {
  if (!switching) return items;
  const filtered = items.filter((item) => videoProviderFamily(identify(item)) !== switching.from);
  const preferred = filtered.filter((item) => videoProviderFamily(identify(item)) === switching.to);
  return [...preferred, ...filtered.filter((item) => videoProviderFamily(identify(item)) !== switching.to)];
}
