/** Directional key and fill, plus ambient intensity. Old scenes keep the original two lights. */
export interface LightRig {
  version: 1;
  key: number;
  fill: number;
  ambient: number;
}

export const DEFAULT_RIG: Readonly<LightRig> = { version: 1, key: 1.1, fill: 0, ambient: 0.55 };

export function parseLightRig(input: unknown): LightRig | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const { version, key, fill, ambient } = input as LightRig;
  if (version !== 1 || ![key, fill, ambient].every(n =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 3)) return;
  // Strip extra fields and align persisted precision with the editor.
  const round = (n: number) => Math.round(n * 100) / 100;
  return { version, key: round(key), fill: round(fill), ambient: round(ambient) };
}

export function lightCue(tone?: 'warm' | 'cool', input?: LightRig) {
  const rig = parseLightRig(input);
  const tint = tone === 'warm' ? 'warm amber' : tone === 'cool' ? 'cool blue' : '';
  if (!rig || (rig.key === DEFAULT_RIG.key && rig.fill === DEFAULT_RIG.fill && rig.ambient === DEFAULT_RIG.ambient)) return tint ? tint + ' key light' : '';
  const key = rig.key && tint ? tint + ' key light' : 'key light';
  return key + ' ' + rig.key + ', fill light ' + rig.fill + ', ambient light ' + rig.ambient;
}
