import type { PinnedFrame } from './frame-note';
export type FrameReviewState = 'open' | 'returned' | 'submitted' | 'accepted';
export interface FrameReview {
  state: FrameReviewState;
  revision: number;
  reason?: string;
  assignee?: string;
  candidate?: PinnedFrame;
  choices: { value: string; label: string }[];
  mayReturn: boolean;
  maySubmit: boolean;
  mayApprove: boolean;
}
