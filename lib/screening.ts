export interface ScreeningClip {
  shot: number;
  version: number;
  video: string;
}
export interface Screening {
  episode: number | null;
  expires: string;
  clips: ScreeningClip[];
}
export interface ScreeningInventory {
  episodes: { id: string; episode: number | null }[];
  choices: { ref: string; shot: number; version: number; blocked: string }[];
  active: { id: string; expires: string; shots: number[] }[];
}
