/** Project inventory only. This format intentionally has no path, URL, secret or prompt fields. */
export const projectManifestFormat = 'wind-comic/project-manifest';
export const projectManifestVersion = 1;
export const maxManifestBytes = 4 * 1024 * 1024;
export const maxManifestRows = 10000;
export const assetKinds = ['storyboard', 'storyboard-sketch', 'video', 'final_video', 'script', 'timeline',
  'character', 'scene', 'prop', 'audio', 'shot-audio', 'voice', 'music', 'sfx', 'subtitle', 'cover', 'styleBible', 'plan', 'other'] as const;
type AssetKind = typeof assetKinds[number];
export function publicAssetKind(value: string): AssetKind {
  return assetKinds.includes(value as AssetKind) ? value as AssetKind : 'other';
}

export type FileRecord = { state:'ready'; bytes:number; sha256:string } |
  { state:'external'|'unavailable'|'deferred'|'invalid' };
export type ManifestRow = {
  asset: string;
  kind: AssetKind;
  shot: number | null;
  files: FileRecord[];
};
export type CaptionSummary = { count:number; text:string; timing:string };
export type ProjectManifest = {
  format: typeof projectManifestFormat;
  assets: ManifestRow[];
} & ({ version: typeof projectManifestVersion } | { version: 2; scope: string; captions: CaptionSummary | null });

const digest = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const exact = (obj: object, keys: string[]) => Object.keys(obj).length === keys.length &&
  keys.every(k => Object.hasOwn(obj,k));

export function previewManifest(value: unknown) {
  const invalid = { status: 'invalid' } as const;
  if (!value || typeof value !== 'object' || !('format' in value) || value.format !== projectManifestFormat) return invalid;
  if (!('version' in value) || !Number.isSafeInteger(value.version)) return invalid;
  if (value.version !== projectManifestVersion && value.version !== 2) return { status:'unsupported' } as const;
  const fields = ['format','version','assets'];
  if (value.version === 2) {
    fields.push('scope','captions');
    if (!('scope' in value) || !digest(value.scope) || !('captions' in value)) return invalid;
    const c = value.captions;
    if (c !== null && (!c || typeof c !== 'object' || !exact(c,['count','text','timing']) ||
      !('text' in c) || !digest(c.text) || !('timing' in c) || !digest(c.timing) ||
      !('count' in c) || typeof c.count !== 'number' || !Number.isSafeInteger(c.count) ||
      c.count < 0 || c.count > maxManifestRows)) return invalid;
  }
  if (!exact(value,fields) || !('assets' in value) ||
      !Array.isArray(value.assets) || value.assets.length > maxManifestRows) return invalid;
  const seen = new Set<string>();
  const counts = {ready:0,external:0,unavailable:0,deferred:0,invalid:0};
  let totalFiles = 0;
  let bytes = 0;
  for (const row of value.assets) {
    if (!row || typeof row !== 'object' || !exact(row,['asset','kind','shot','files']) ||
        !digest(row.asset) || seen.has(row.asset) || !assetKinds.includes(row.kind) ||
        (row.shot !== null && (!Number.isSafeInteger(row.shot) || row.shot < 1)) ||
        !Array.isArray(row.files)) return invalid;
    seen.add(row.asset);
    totalFiles += row.files.length;
    if (totalFiles > maxManifestRows) return invalid;
    for (const file of row.files) {
      if (!file || typeof file !== 'object' || typeof file.state !== 'string' || !Object.hasOwn(counts,file.state)) return invalid;
      if (file.state === 'ready') {
        if (!exact(file,['state','bytes','sha256']) || !digest(file.sha256) ||
            !Number.isSafeInteger(file.bytes) || file.bytes <= 0) return invalid;
        bytes += file.bytes;
        if (!Number.isSafeInteger(bytes)) return invalid;
      } else if (!exact(file,['state'])) return invalid;
      counts[file.state as keyof typeof counts]++;
    }
  }
  return {status:'supported', version:value.version, assets:seen.size, files:totalFiles, counts, bytes} as const;
}
