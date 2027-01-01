'use client';
import { useState } from 'react';
import type { FilmConfirmation as Snapshot } from '@/lib/film-confirmation';
import { reviewAuth } from './ParallelReview';

const button = 'rounded-md border border-white/20 px-2 py-1.5 disabled:opacity-50';
export function FilmConfirmation({ projectId }: { projectId: string }) {
  const [record, show] = useState<Snapshot>();
  const [busy, work] = useState(false);
  const [checked, check] = useState(false);
  const [message, notify] = useState('');
  async function read(confirm = false) {
    if (busy || (confirm && (!checked || !record?.canConfirm))) return;
    work(true);
    notify('');
    check(false);
    try {
      const response = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/film-confirmation', {
        method: confirm ? 'POST' : 'GET',
        headers: { ...reviewAuth(), 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: confirm ? JSON.stringify({ revision: record?.revision }) : undefined,
      });
      const data = await response.json();
      if (!response.ok) {
        show(undefined);
        notify(data.message || '请重新核对。');
        return;
      }
      show(data);
    } catch {
      show(undefined);
      notify('未能确认，请重新读取。');
    } finally {
      work(false);
    }
  }
  return (
    <details
      className="space-y-2 rounded-lg border border-white/15 p-3 text-xs leading-5"
      onToggle={(e) => {
        if (e.currentTarget.open) void read();
        else {
          show(undefined);
          check(false);
        }
      }}
    >
      <summary className="cursor-pointer font-medium text-amber-200">成片签收</summary>
      <div role="status" className={record?.state === 'valid' ? 'text-green-300' : 'text-amber-200'}>
        {busy ? '正在核对成片与字幕…' : message || record?.message}
      </div>
      {record && !busy && (
        <>
          <div className="opacity-75">
            {record.reviewer}
            {record.confirmedAt && (
              <div>
                {record.state === 'valid' ? '确认时间' : '上次确认'} ·{' '}
                {new Date(record.confirmedAt).toLocaleString('zh-CN')}
              </div>
            )}
          </div>
          {record.film && record.subtitles && (
            <div className="space-y-1 rounded bg-black/25 p-2">
              <div>
                当前成片 <code>{record.film.slice(0, 16)}</code>
              </div>
              <div>
                字幕 {record.count} 条 <code>{record.subtitles.slice(0, 16)}</code>
              </div>
              {record.previous && record.state === 'changed' && (
                <div className="border-t border-white/15 pt-1 text-amber-200">
                  <div>
                    上次成片 <code>{record.previous.film.slice(0, 16)}</code>
                  </div>
                  <div>
                    上次字幕 <code>{record.previous.subtitles.slice(0, 16)}</code>
                  </div>
                </div>
              )}
            </div>
          )}
          {record.canConfirm ? (
            <>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 shrink-0"
                  checked={checked}
                  onChange={(e) => check(e.target.checked)}
                />
                我已查看成片并核对当前字幕轨
              </label>
              <button
                type="button"
                disabled={!checked}
                onClick={() => read(true)}
                className={button + ' bg-amber-200/10 text-amber-200'}
              >
                签收当前版本
              </button>
            </>
          ) : record.state !== 'valid' && record.revision ? (
            <p>请由本轮审批人确认。</p>
          ) : null}
        </>
      )}
      <p className="opacity-70">核对结果只代表读取时的版本。交付前请再次核对。</p>
      <button type="button" className={button} disabled={busy} onClick={() => read()}>
        重新核对
      </button>
    </details>
  );
}
