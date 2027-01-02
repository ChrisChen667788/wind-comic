'use client';
import type { ProgressState } from '@/lib/queue-progress';
export function QueueAnnouncer({ progress }: { progress: ProgressState }) {
  return (
    <p
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={progress.connected ? 'sr-only' : 'my-2 text-sm text-amber-200'}
    >
      {progress.sequence > 0 && <span key={progress.sequence}>{progress.text}</span>}
    </p>
  );
}
