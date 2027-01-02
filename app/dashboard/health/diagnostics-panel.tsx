'use client';
import { useState, useEffect, useRef } from 'react';
import { getToken } from '@/lib/auth';
import { groups, cleanSupportData, type Group } from '@/lib/support-data';

export function DiagnosticsPanel() {
  const [sections, select] = useState<Group[]>([]);
  const [text, show] = useState('');
  const [msg, say] = useState('');
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function reset() {
    show('');
    say('');
  }
  async function preview() {
    if (active.current || !sections.length) return;
    const ctl = (active.current = new AbortController());
    const timeout = setTimeout(() => ctl.abort(), 30000);
    reset();
    wait(true);
    try {
      const token = getToken();
      const response = await fetch('/api/admin/diagnostics', {
        method: 'POST',
        cache: 'no-store',
        signal: ctl.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(sections),
      });
      if (!response.ok) throw Error();
      const data = cleanSupportData(await response.json(), sections);
      if (!ctl.signal.aborted) show(JSON.stringify(data, null, 2));
    } catch {
      say('无法生成诊断包。请检查管理员权限和服务状态。');
    } finally {
      clearTimeout(timeout);
      active.current = null;
      wait(false);
    }
  }
  function save() {
    if (!text || busy) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'wind-comic-diagnostics.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  return (
    <section
      className="my-4 min-w-0 rounded-xl border border-white/15 p-4 text-sm leading-6"
      aria-label="故障诊断包"
    >
      <h2 className="font-semibold">故障诊断包</h2>
      <p className="my-2 text-white/80">
        选择要检查的内容，预览后可下载到本机。不会自动发送。数量和调用规律也可能敏感，分享前请复核。
      </p>
      <fieldset disabled={busy}>
        <legend className="sr-only">选择诊断内容</legend>
        {(Object.keys(groups) as Group[]).map((key) => (
          <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={sections.includes(key)}
              onChange={(e) => {
                reset();
                select(e.target.checked ? [...sections, key] : sections.filter((k) => k !== key));
              }}
            />
            {groups[key]}
          </label>
        ))}
      </fieldset>
      <p className="text-xs leading-5 text-white/70">
        仅统计近 24 小时内的调用。未知业务码记为 null。不会包含报错原文、账号明细、素材、地址或费用。
      </p>
      <button
        type="button"
        disabled={!sections.length || busy}
        className="mt-3 min-h-11 rounded bg-amber-200 px-4 text-zinc-950 disabled:opacity-50"
        onClick={preview}
      >
        {busy ? '正在核对…' : '预览诊断包'}
      </button>
      <p role="status">{msg}</p>
      {text && (
        <>
          <pre
            aria-label="即将下载的全部内容"
            className="my-3 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/30 p-3 text-xs leading-5"
            tabIndex={0}
          >
            {text}
          </pre>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-md border border-amber-200 px-3" onClick={save}>
              下载 JSON
            </button>
            <button
              type="button"
              className="min-h-11 px-3 underline"
              onClick={() => {
                reset();
                select([]);
              }}
            >
              清空选择
            </button>
          </div>
        </>
      )}
    </section>
  );
}
