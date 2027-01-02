'use client';
import { useRef } from 'react';
import { getToken } from '@/lib/auth';
// Only deliberate focus or a click, never a scroll, hover, video timer or render.
// Serialize fast keyboard navigation and coalesce the pending target.
export function useShotPosition(project: string, account?: string) {
  const saving = useRef(false);
  const pending = useRef<{ project: string; account: string; shot: number } | null>(null);
  const last = useRef('');
  async function drain() {
    if (saving.current) return;
    saving.current = true;
    try {
      while (pending.current) {
        const entry = pending.current;
        pending.current = null;
        const key = JSON.stringify(entry);
        if (key === last.current) continue;
        const token = getToken();
        if (!token) continue;
        const response = await fetch('/api/workbench/continue', {
          method: 'PUT',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: key,
          keepalive: true,
        });
        if (response.ok) last.current = key;
      }
    } catch {
      last.current = '';
    } finally {
      saving.current = false;
      if (pending.current) void drain();
    }
  }
  return (shot: number) => {
    const record = () => {
      if (!account || !project || !Number.isSafeInteger(shot) || shot <= 0) return;
      pending.current = { project, account, shot };
      void drain();
    };
    return { onClickCapture: record, onFocusCapture: record };
  };
}
