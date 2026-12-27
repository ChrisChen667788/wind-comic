export const handoffFormat = 'wind-comic/handoff';
export const handoffVersion = 1;
export const handoffLimits = {
  files: 256,
  shots: 2000,
  index: 2 * 1024 ** 2,
  single: 48 * 1024 ** 2,
  total: 96 * 1024 ** 2,
};
export const handoffKinds = [
  'character',
  'prop',
  'scene',
  'storyboard',
  'storyboard-sketch',
  'video',
  'final_video',
  'shot-audio',
  'audio',
  'music',
  'cover',
  'sfx',
] as const;
export type HandoffKind = (typeof handoffKinds)[number];
export type HandoffFile = { kind: HandoffKind; shot: number | null; name: string } & (
  | { state: 'ready'; file: string; bytes: number; sha256: string }
  | { state: 'external' | 'missing' | 'unsupported' | 'too-large' | 'excluded' }
);
export const subtitleHandoffVersion = 2;
export interface HandoffSubtitleEdit {
  shot: number;
  offset: number | null;
  duration: number | null;
  muted: boolean;
  text: string | null;
}
export function validSubtitleTiming(offset: unknown, duration: unknown): boolean {
  return (
    (offset === null ||
      (typeof offset === 'number' &&
        Number.isFinite(offset) &&
        Math.abs(offset) <= 3600 * handoffLimits.shots)) &&
    (duration === null || (typeof duration === 'number' && duration > 0 && duration <= 3600))
  );
}

export type HandoffIndex = {
  format: typeof handoffFormat;
  title: string;
  synopsis: string;
  shots: {
    number: number;
    duration: number;
    description: string;
    dialogue: string;
    action: string;
    characters: string[];
  }[];
  media: HandoffFile[];
  withheld: number;
} & (
  | { version: typeof handoffVersion }
  | { version: typeof subtitleHandoffVersion; subtitleEdits: HandoffSubtitleEdit[] }
);
