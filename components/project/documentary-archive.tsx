'use client';
import { useState, useRef, useEffect } from 'react';
import { getToken } from '@/lib/auth';
import { archiveNotice, interval, type PublicDossier } from '@/lib/documentary-archive';
const action =
  'min-h-11 rounded-lg bg-white/10 px-3 py-2 text-sm text-amber-100 disabled:opacity-50 focus-visible:outline';
export function DocumentaryArchive({ projectId }: { projectId: string }) {
  const [open, toggle] = useState(false);
  const [data, set] = useState<{ report: PublicDossier; stamp: string }>();
  const [busy, wait] = useState(false),
    [note, say] = useState(''),
    [filter, select] = useState(false),
    [limit, show] = useState(12);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [projectId]);
  const rows = data?.report.rows.filter((r) => !filter || r.check) ?? [];
  async function run(download = false) {
    active.current?.abort();
    const c = new AbortController();
    active.current = c;
    wait(true);
    say(download ? '正在重新核对…' : '正在整理档案…');
    if (!download) {
      set(undefined);
      select(false);
      show(12);
    }
    try {
      const token = getToken();
      const res = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/documentary-archive', {
        method: download ? 'POST' : 'GET',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(download ? { 'Content-Type': 'application/json' } : {}),
        },
        body: download ? JSON.stringify({ stamp: data?.stamp }) : undefined,
        signal: c.signal,
        cache: 'no-store',
      });
      if (!res.ok) {
        const msg = (await res.json().catch(() => null))?.message;
        if (!c.signal.aborted) {
          set(undefined);
          say(msg || '核对失败，请重新预览。');
        }
        return;
      }
      if (download) {
        if (!res.headers.get('Content-Disposition')?.startsWith('attachment;')) throw new Error();
        const blob = await res.blob();
        if (c.signal.aborted) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'documentary-review.html';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        say('已请求下载，可离线打开或打印。');
      } else {
        const value = await res.json();
        if (!c.signal.aborted) {
          set(value);
          say(value.report.rows.length ? '' : '还没有可交付的镜头或审核记录。');
        }
      }
    } catch {
      if (!c.signal.aborted) {
        set(undefined);
        say('暂时无法整理档案，请重新预览。');
      }
    } finally {
      if (!c.signal.aborted) wait(false);
    }
  }
  return (
    <section className="cinema-card min-w-0 p-4">
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 text-left"
        onClick={() => {
          if (open) {
            active.current?.abort();
            set(undefined);
            say('');
            wait(false);
          } else void run();
          toggle(!open);
        }}
      >
        <span>纪实交付档案</span>
        <span className="text-xs text-white/65">{open ? '收起' : '预览对外版'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3 text-sm">
          <p className="text-white/75">{archiveNotice}</p>
          <p>对外版隐去原文、地点、联系人及媒体链接。仅下载到本机。</p>
          <div role="status">{note}</div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={action} disabled={busy} onClick={() => void run()}>
              重新预览
            </button>
            <button
              type="button"
              className={action}
              disabled={busy || !data?.report.rows.length}
              onClick={() => void run(true)}
            >
              下载全部记录 · HTML
            </button>
          </div>
          {data && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  共 {data.report.rows.length} 条 · 需处理 {data.report.attention} 条
                </span>
                <label className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={filter}
                    onChange={(e) => {
                      select(e.target.checked);
                      show(12);
                    }}
                  />
                  仅看需处理
                </label>
              </div>
              {filter && !rows.length && <p>暂无需处理条目。</p>}
              <ol className="divide-y divide-white/10">
                {rows.slice(0, limit).map((r, i) => (
                  <li className="space-y-1 py-3 [overflow-wrap:anywhere]" key={i}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <strong>镜头 {r.shot}</strong>
                      <span className="text-xs tabular-nums text-white/70">{interval(r)}</span>
                    </div>
                    <p>{r.source}</p>
                    <p className="text-white/70">{r.review}</p>
                    <p className={r.check ? 'text-amber-200' : 'text-teal-200'}>{r.display}</p>
                  </li>
                ))}
              </ol>
              {rows.length > limit && (
                <button type="button" className={action} onClick={() => show(limit + 12)}>
                  再看 12 条
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
