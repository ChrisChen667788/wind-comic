'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getToken, getStoredUser } from '@/lib/auth';
import { useWorkbenchLocale } from '@/hooks/use-workbench-text';
import { dashboardLabels } from '@/lib/dashboard-labels';
import { workHref, type WorkPosition } from '@/lib/work-positions';
const actions = {
  board: '补分镜',
  lock: '确认分镜',
  check: '复核改动',
  video: '补视频',
  review: '审核视频',
  done: '审核完成',
};
export function useRecentShots() {
  const [rows, set] = useState<WorkPosition[]>([]);
  useEffect(() => {
    let active: AbortController | undefined;
    async function refresh() {
      active?.abort();
      const c = new AbortController();
      active = c;
      set([]);
      try {
        const token = getToken(),
          user = getStoredUser()?.id;
        if (!token || !user || document.hidden) return;
        const res = await fetch('/api/workbench/continue', {
          headers: { Authorization: 'Bearer ' + token },
          cache: 'no-store',
          signal: c.signal,
        });
        if (!res.ok) return;
        const data = await res.json();
        if (
          !c.signal.aborted &&
          getStoredUser()?.id === user &&
          getToken() === token &&
          Array.isArray(data?.items)
        )
          set(data.items);
      } catch {
        /* The existing project card is the fallback. */
      }
    }
    function changed(e: StorageEvent) {
      if (e.key === null || e.key === 'qfmj-user' || e.key === 'qfmj-token') void refresh();
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('storage', changed);
    return () => {
      active?.abort();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('storage', changed);
    };
  }, []);
  return rows;
}
export function RecentShots({ items }: { items: WorkPosition[] }) {
  const label = dashboardLabels(useWorkbenchLocale());
  return (
    <section
      className="mb-4 rounded-[18px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
      data-testid="continue-card"
    >
      <h2 className="text-sm font-semibold text-white">{label('继续制作')}</h2>
      <ul className="divide-y divide-white/10">
        {items.map((p) => (
          <li className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2" key={p.id}>
            <Link
              prefetch={false}
              className="min-w-0 flex-auto rounded py-1 focus-visible:outline"
              href={workHref(p.id, p.shot)}
            >
              <strong className="block break-words text-sm [overflow-wrap:anywhere]">
                {p.title || label('未命名项目')}
                {p.episode != null ? ' · ' + label('剧集') + ' ' + p.episode : ''}
              </strong>
              <span className="block text-xs leading-relaxed text-[var(--muted)]">
                {p.removed ? label('原镜头已变更') : label('上次停在')}
                {p.shot ? ' · ' + label('镜头') + ' ' + p.shot : ''}
              </span>
              <span className="text-xs text-[var(--muted)]">
                {p.total ? label('待完成') + ' ' + p.remaining + ' / ' + p.total : label('请核对主稿')}
              </span>
            </Link>
            {p.next ? (
              <Link
                prefetch={false}
                aria-label={[
                  p.title,
                  label('镜头'),
                  p.next,
                  label(p.editable ? actions[p.action] : '查看镜头'),
                ].join(' ')}
                className="inline-flex min-h-11 items-center rounded-lg bg-[#E8C547]/10 px-3 text-sm text-[#E8C547]"
                href={workHref(p.id, p.next)}
              >
                {label(p.editable ? actions[p.action] : '查看镜头')} · {p.next} →
              </Link>
            ) : p.total > 0 ? (
              <span className="text-xs text-teal-200">{label(actions.done)}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
