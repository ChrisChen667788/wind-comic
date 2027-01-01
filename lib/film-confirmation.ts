export interface FilmConfirmation {
  state: 'pending' | 'valid' | 'changed' | 'unavailable';
  message: string;
  reviewer: string;
  confirmedAt: string | null;
  canConfirm: boolean;
  revision?: string;
  film?: string;
  subtitles?: string;
  count?: number;
  previous?: { film: string; subtitles: string };
}
