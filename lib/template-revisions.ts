import { defaultShotDuration, isShotDuration, type ShotDuration } from './shot-video-capabilities';
import { isProjectAspect, type VideoAspect } from './video-aspect';
import { previewCost } from './action-cost';

export interface VersionDefaults {
  version: number;
  duration: ShotDuration;
  aspect?: VideoAspect;
}
export interface TemplateRevision extends VersionDefaults {
  parent: string;
}

export function revisionInput(value: unknown): Omit<TemplateRevision, 'version'> | null {
  const r = value as Partial<TemplateRevision> | null;
  if (!r || typeof r.parent !== 'string' || !/^tpl_[a-zA-Z0-9_-]{12}$/.test(r.parent)
    || !isShotDuration(r.duration) || (r.aspect !== undefined && !isProjectAspect(r.aspect))) return null;
  return { parent: r.parent, duration: r.duration, ...(r.aspect ? { aspect: r.aspect } : {}) };
}

// Never expose an unchecked parent ID, custom keys or free text from legacy rows.
export function revisionDefaults(revision?: TemplateRevision | null): VersionDefaults | undefined {
  const input = revisionInput(revision);
  if (!input || !revision || !Number.isSafeInteger(revision.version) || revision.version < 2) return;
  return { version: revision.version, duration: input.duration, ...(input.aspect ? { aspect: input.aspect } : {}) };
}

export function versionSummary(card: { id: string; style: string; shotCount: number; defaults?: VersionDefaults }) {
  const { id, style, shotCount } = card;
  const defaults = card.defaults ?? { duration: defaultShotDuration, version: 1 };
  const secondsPerShot = parseInt(defaults.duration, 10);
  const known = Number.isSafeInteger(shotCount) && shotCount > 0;
  // Fixed comparison basis on both sides, independent of the host's provider configuration.
  return { id, style, ...defaults, shotCount: known ? shotCount : null,
    seconds: known ? shotCount * secondsPerShot : null,
    estimate: known ? previewCost({ kind: 'pipeline', shotCount, secondsPerShot, mode: 'std', videoProvider: 'seedance-ark' }).cny : null };
}
export type VersionSummary = ReturnType<typeof versionSummary>;
