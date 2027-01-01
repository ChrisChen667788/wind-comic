// Persist concrete values. Reading a previous run must never consult today's engine settings.
export type VideoCandidate = {
  provider: string;
  model: string | null;
  limit: number | null;
  range?: [number, number];
  durations?: number[];
  ratios?: readonly string[];
  followFrame?: boolean;
  resolutions?: readonly string[];
  selected?: string | null;
  price?: { cny: number; basis: 'listPerMillion' | 'budgetPerSecond' };
};

export type VideoProfile = {
  version: 1;
  run: string;
  checkedAt: string;
  seconds: number;
  subject: boolean;
  aspect: string | null;
  candidates: VideoCandidate[];
};

export const profileType = 'video-capabilities';

function strings(values: unknown) {
  return Array.isArray(values) && values.every((v) => typeof v === 'string' && v.length < 80);
}

function positive(n: unknown) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function validCandidate(c: VideoCandidate) {
  return (
    c &&
    typeof c.provider === 'string' &&
    (c.model === null || typeof c.model === 'string') &&
    (c.limit === null || positive(c.limit)) &&
    (c.range === undefined || (Array.isArray(c.range) && c.range.length === 2 && c.range.every(positive))) &&
    (c.durations === undefined || (Array.isArray(c.durations) && c.durations.every(positive))) &&
    (c.ratios === undefined || strings(c.ratios)) &&
    (c.resolutions === undefined || strings(c.resolutions)) &&
    (c.selected == null || typeof c.selected === 'string') &&
    (c.price === undefined ||
      (positive(c.price?.cny) && ['listPerMillion', 'budgetPerSecond'].includes(c.price.basis)))
  );
}

export function isVideoProfile(data: unknown): data is VideoProfile {
  const p = data as VideoProfile;
  return (
    p?.version === 1 &&
    typeof p.run === 'string' &&
    typeof p.checkedAt === 'string' &&
    Number.isFinite(Date.parse(p.checkedAt)) &&
    positive(p.seconds) &&
    typeof p.subject === 'boolean' &&
    (p.aspect === null || typeof p.aspect === 'string') &&
    Array.isArray(p.candidates) &&
    p.candidates.every(validCandidate)
  );
}
