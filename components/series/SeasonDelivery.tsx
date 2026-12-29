'use client';
import { useEffect, useRef, useState } from 'react';

export function SeasonDelivery({ seriesId, auth }: { seriesId: string; auth: () => Record<string, string> }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function download() {
    if (busy) return;
    const op = new AbortController();
    current.current = op;
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/series/' + encodeURIComponent(seriesId) + '/delivery', {
        method: 'POST',
        headers: auth(),
        signal: op.signal,
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('application/zip')) {
        const body = await res.json().catch(() => null);
        setMsg(body?.error || '下载失败，请刷新后重试。');
        return;
      }
      const zip = await res.blob();
      if (op.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(zip);
      link.download = 'season.zip';
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }
      const value = (key: string) => Number(res.headers.get('x-season-' + key));
      setMsg(
        '已打包 ' +
          value('count') +
          ' 个集号，' +
          value('unverified') +
          ' 集无成片摘要，已隐藏 ' +
          value('withheld') +
          ' 处内容。请在清单中核对。',
      );
    } catch {
      if (!op.signal.aborted) setMsg('打包中断，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mb-4 rounded-xl border border-white/10 bg-white/[.03] p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">剧季交付包</h3>
        <button
          className="rounded-lg bg-teal-200 px-3 py-2 font-medium text-zinc-950 disabled:opacity-60"
          type="button"
          onClick={download}
          disabled={busy}
        >
          {busy ? '打包中…' : '下载资料 ZIP'}
        </button>
      </div>
      <p className="mt-2 text-xs leading-5 text-gray-400">
        逐集整理剧本、审片表、SRT 字幕和文件摘要。保留缺集说明，视频需单独交付。外发前请检查剧本和审片内容。
      </p>
      <p role="status" className="mt-1 text-xs leading-5 text-teal-200">
        {msg}
      </p>
    </section>
  );
}
