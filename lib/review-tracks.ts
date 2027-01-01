export const trackNames = { art: '美术', sound: '声音', direction: '导演' } as const;
export type Track = keyof typeof trackNames;
export const tracks = Object.keys(trackNames) as Track[];
export type Decision = {
  revision: number;
  status: 'pending' | 'approved' | 'changes';
  note: string;
  at?: string;
};
export type ReviewTracks = {
  round: string | null;
  submittedAt: string;
  mayEnable: boolean;
  mayReview: boolean;
  decisions: Record<Track, Decision>;
};
export function missingTracks(summary: ReviewTracks) {
  return summary.round
    ? tracks.filter((k) => summary.decisions[k].status !== 'approved').map((k) => trackNames[k])
    : [];
}
