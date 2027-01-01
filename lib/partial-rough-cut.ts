import type { VideoClip } from '@/types/agents';
import { isVideoUrl } from './board-lock';
import { isPlaceholderAsset } from './placeholder-provenance';

export type RoughSlot = {
  number: number;
  seconds: number;
  url: string | null;
  reason: string;
  revision: string;
};
type Shot = { shotNumber?: number; shotId?: string; duration?: number };
type Video = {
  id: string;
  version: number;
  shot_number: number | null;
  data: string;
  media_urls: string;
  persistent_url: string | null;
  stale?: number;
  created_at: string;
  updated_at: string;
};
function parse(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}
export function draftSequence(shots: Shot[], videos: Video[]): RoughSlot[] {
  const numbers = shots.map((shot, i) => (shot?.shotNumber == null ? i + 1 : shot.shotNumber));
  const counts = new Map<number, number>();
  for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1);
  const clips = new Map<number, Video>();
  for (const v of videos) {
    if (!positive(v.shot_number)) continue;
    const old = clips.get(v.shot_number);
    if (!old || v.created_at > old.created_at || (v.created_at === old.created_at && v.id > old.id))
      clips.set(v.shot_number, v);
  }
  return shots.map((shot, i) => {
    const number = numbers[i];
    const v = clips.get(number);
    const detail = v && parse(v.data);
    const media = v && parse(v.media_urls);
    const src = v?.persistent_url || (Array.isArray(media) ? media[0] : null);
    const reason =
      !positive(number) || counts.get(number) !== 1
        ? '镜号待核对'
        : !v
          ? '缺镜'
          : v.stale || (detail?.shotId && shot?.shotId && detail.shotId !== shot.shotId)
            ? '版本已变化'
            : isPlaceholderAsset(v)
              ? '示意片'
              : detail?.status && detail.status !== 'completed'
                ? '尚未完成'
                : typeof src !== 'string' ||
                    !isVideoUrl(src) ||
                    !(src.startsWith('/api/serve-file?') || /^https?:\/\//i.test(src))
                  ? '缺少视频'
                  : '';
    const duration = shot?.duration ?? detail?.duration;
    return {
      number: positive(number) ? number : i + 1,
      seconds:
        typeof duration === 'number' && Number.isFinite(duration) && duration > 0
          ? Math.min(120, duration)
          : 5,
      url: reason ? null : src,
      reason,
      revision: v ? v.id + '/' + v.version + '/' + v.updated_at : 'missing',
    };
  });
}

// Write finished shots while the rest of the batch is running. Queue writes per shot:
// the final result waits for a concurrent write, retries errors, and skips identical clips.
export function arrivingVideos(write: (clip: VideoClip) => Promise<boolean>) {
  const work = new Map<number, Promise<void>>();
  const saved = new Map<number, string>();
  function add(input: VideoClip) {
    if (!positive(input?.shotNumber) || !input.videoUrl || input.videoUrl.startsWith('data:')) return;
    const n = input.shotNumber;
    const clip = { ...input };
    const signature = JSON.stringify([
      clip.videoUrl,
      clip.coverImageUrl,
      clip.duration,
      clip.status,
      clip.nativeAudio,
      clip.referenceTrace,
      clip.sourceDurationSeconds,
      clip.shotId,
      (input as VideoClip & { isAnimatic?: boolean }).isAnimatic,
    ]);
    work.set(
      n,
      (work.get(n) ?? Promise.resolve())
        .then(async () => {
          if (saved.get(n) === signature) return;
          if (await write(clip)) saved.set(n, signature);
        })
        .catch(() => {
          saved.delete(n);
        }),
    );
  }
  return {
    add,
    flush: async () => {
      await Promise.all(work.values());
    },
  };
}
