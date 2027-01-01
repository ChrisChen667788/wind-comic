import type { VideoCostEvidence } from './video-cost-evidence';
export const videoSteps = {
  waiting: ['等待取回', '未入库'],
  fetching: ['取回中', '未入库'],
  fetch_failed: ['取回失败', '未入库'],
  storing: ['已取回', '入库中'],
  store_failed: ['已取回', '入库失败'],
  saved: ['已取回', '已入库'],
} as const;

export type VideoTransfer = {
  assetId: string;
  shot: number;
  version: string;
  step: keyof typeof videoSteps;
  at: string;
  canRetry: boolean;
  cost: VideoCostEvidence;
};
