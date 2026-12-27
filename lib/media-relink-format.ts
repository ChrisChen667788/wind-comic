// Keep storage keys (which are also playback URLs) out of the matching response.
export const maxRelinkBytes = 128 * 1024 * 1024;
export interface RelinkTarget {
  ref: string;
  match: string;
  full: boolean;
  bytes: number | null;
  kind: string;
  shot: number | null;
  version: number;
  slot: number;
}
export interface RelinkScan {
  missing: RelinkTarget[];
  unverified: number;
  oversized: number;
}
