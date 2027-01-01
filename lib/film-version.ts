/** A version belongs to a single project and retains the text that was reviewed. */
export interface FilmVersion {
  id: string;
  language: string;
  title: string;
  status: 'draft' | 'rendering' | 'failed' | 'ready';
  createdAt: string;
  updatedAt: string;
  stale: boolean;
  lines: Array<{ shotNumber: number; source: string; text: string }>;
  finalVideoUrl?: string;
  duration?: number;
  voiceover?: number;
  failedShots?: number[];
  error?: string;
  musicDropped?: boolean;
}
