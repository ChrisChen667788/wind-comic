export const captionFonts = {
  sans: { label: '思源黑体', name: 'Source Han Sans SC', fallback: 'sans-serif' },
  serif: { label: '思源宋体', name: 'Source Han Serif SC', fallback: 'serif' },
  noto: { label: 'Noto Sans CJK', name: 'Noto Sans CJK SC', fallback: 'sans-serif' },
};
type Font = keyof typeof captionFonts;
export type Theme = { font: Font; color: string };
export type CastStyle = { speaker: string; font: Font | null; color: string | null };
export type CaptionTheme = Theme & { cast: CastStyle[] };
export type ConfirmedColor = { key: string; fingerprint: string; color: string };
export type DialogueCue = {
  key: string;
  fingerprint: string;
  speaker: string;
  shot: number;
  label: string;
  start: number;
  end: number;
};
export type CaptionView = {
  project: string;
  episodes: { id: string; number: number }[];
  revision: string;
  theme: CaptionTheme;
  colors: ConfirmedColor[];
  lines: DialogueCue[];
  aspect: string;
};
export const defaultCaptionTheme: CaptionTheme = { font: 'sans', color: '#FFFFFF', cast: [] };
export const validColor = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);
export const validFont = (s: unknown): s is Font => typeof s === 'string' && Object.hasOwn(captionFonts, s);
const speakerName = (s: unknown): s is string =>
  typeof s === 'string' &&
  s.trim() === s &&
  s.length > 0 &&
  s.length <= 60 &&
  !/[\u0000-\u001f\u007f]/.test(s);

export function parseCaptionTheme(raw: unknown): CaptionTheme | null {
  const r = raw as CaptionTheme | null;
  if (!r || !validColor(r.color) || !validFont(r.font) || !Array.isArray(r.cast) || r.cast.length > 250)
    return null;
  const cast: CastStyle[] = [];
  for (const rule of r.cast) {
    if (
      !rule ||
      !speakerName(rule.speaker) ||
      cast.some((x) => x.speaker === rule.speaker) ||
      (rule.color !== null && !validColor(rule.color)) ||
      (rule.font !== null && !validFont(rule.font)) ||
      (!rule.color && !rule.font)
    )
      return null;
    cast.push({ speaker: rule.speaker, color: rule.color?.toUpperCase() ?? null, font: rule.font });
  }
  return { font: r.font, color: r.color.toUpperCase(), cast };
}
export function parseColors(raw: unknown): ConfirmedColor[] | null {
  if (!Array.isArray(raw) || raw.length > 5000) return null;
  const seen = new Set<string>();
  const rows: ConfirmedColor[] = [];
  for (const x of raw) {
    if (
      !x ||
      !validColor(x.color) ||
      seen.has(x.key) ||
      ![x.key, x.fingerprint].every((y) => typeof y === 'string' && /^[a-f0-9]{64}$/.test(y))
    )
      return null;
    seen.add(x.key);
    rows.push({ key: x.key, fingerprint: x.fingerprint, color: x.color.toUpperCase() });
  }
  return rows;
}

export function resolveCaption(view: Pick<CaptionView, 'theme' | 'colors'>, cue: DialogueCue) {
  const actor = view.theme.cast.find((rule) => rule.speaker === cue.speaker);
  const line = view.colors.find((rule) => rule.key === cue.key);
  const stale = !!line && line.fingerprint !== cue.fingerprint;
  const pinned = !!line && !stale;
  return {
    font: actor?.font ?? view.theme.font,
    fontSource: actor?.font ? '角色' : '全剧',
    color: pinned ? line.color : (actor?.color ?? view.theme.color),
    colorSource: pinned ? '单句确认' : actor?.color ? '角色' : '全剧',
    previousColor: stale ? line.color : undefined,
    pinned,
    stale,
  };
}
