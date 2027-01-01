'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useMemo, useRef, useState } from 'react';
type Note = {
  id: string;
  version: number;
  line: number | null;
  originalLine: number;
  author: string;
  mine: boolean;
  text: string;
  done: boolean;
};
type Data = { notes: Note[]; canEdit: boolean; canComment: boolean; scriptRevision: string };
type Props = { projectId: string; assetId: string; revision: string; text: string };
export default function ScriptNotes({ projectId, assetId, revision, text }: Props) {
  const uiText = useWorkbenchText();
  const [data, setData] = useState<Data>();
  const [line, setLine] = useState(0);
  const [filter, setFilter] = useState<'open' | 'all' | 'done'>('all');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [loadedRevision, rememberRevision] = useState(revision);
  if (loadedRevision !== revision) {
    rememberRevision(revision);
    setLine(0);
    setData(undefined);
    setMessage('稿件已更新。请重新读取批注，再选择当前稿件的原句。');
  }
  const lines = useMemo(() => text.replace(/\r\n?/g, '\n').split('\n'), [text]);
  const path =
    '/api/projects/' + encodeURIComponent(projectId) + '/script-notes?assetId=' + encodeURIComponent(assetId);
  const current = data?.scriptRevision === revision ? data : undefined;
  const shown = current?.notes.filter((n) => filter === 'all' || n.done === (filter === 'done')) || [];
  async function load(method = 'GET', body?: unknown) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage('');
    let committed = false;
    try {
      if (method !== 'GET') {
        const response = await fetch(path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          const detail = await response.json().catch(() => null);
          if (response.status === 409) setData(undefined);
          setMessage(detail?.message || '批注未保存，请重新读取。');
          return;
        }
        committed = true;
        if (method === 'POST') {
          setNote('');
          setFilter('all');
        }
      }
      const response = await fetch(path, { cache: 'no-store' });
      if (!response.ok) throw Error();
      const value = await response.json();
      if (!Array.isArray(value.notes)) throw Error();
      setData(value);
      if (value.scriptRevision !== revision) setMessage('项目剧本已更新。请复制未发送的批注，再刷新页面。');
      else if (committed) setMessage('已保存批注变更。');
    } catch {
      setData(undefined);
      setMessage(
        committed
          ? '已保存，但读取失败。请只重新读取。'
          : method === 'GET'
            ? '读取失败，请检查权限并重试。'
            : '保存结果未知，请重新读取核对后再操作。',
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <details
      className="mb-4 min-w-0 rounded-xl border border-white/10 p-3 text-sm text-white/85"
      onToggle={(e) => {
        if (e.currentTarget.open && !data) void load();
      }}
    >
      <summary className="cursor-pointer">
        {uiText("最新已保存稿 · 逐行批注")}{current ? ' · ' + current.notes.filter((n) => !n.done).length + ' 条待处理' : ''}
      </summary>
      <p className="my-2 text-xs text-white/70">
        {uiText("批注会向项目成员显示。新稿保存后，旧批注保留，但不会移到另一句相同台词。")}
      </p>
      <button type="button" className="min-h-9 underline" disabled={busy} onClick={() => void load()}>
        {uiText("重新读取批注")}
      </button>
      <span role="status" className="ml-2 text-amber-200">
        {busy ? uiText("处理中…") : message}
      </span>
      {current?.canComment && (
        <div className="my-2">
          <label>
            {uiText("选择已保存稿的原句")}
            <select
              value={line}
              className="my-1 block w-full min-w-0 rounded bg-neutral-900 p-2"
              onChange={(e) => setLine(Number(e.target.value))}
            >
              <option value={0}>{uiText("按行选择")}</option>
              {lines.map((s, i) =>
                s.trim() ? (
                  <option key={i} value={i + 1}>
                    {uiText("第")} {i + 1} {uiText("行 ·")} {s.slice(0, 80)}
                  </option>
                ) : null,
              )}
            </select>
          </label>
          {line > 0 && (
            <blockquote className="my-2 border-l-2 border-amber-200 pl-3 [overflow-wrap:anywhere]">
              {lines[line - 1]}
            </blockquote>
          )}
        </div>
      )}
      {(current?.canComment || note) && (
        <div>
          <label>
            {uiText("批注内容")}
            <textarea
              className="mt-1 block w-full rounded bg-black/30 p-2"
              rows={2}
              maxLength={500}
              value={note}
              readOnly={busy}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="my-2 min-h-9 rounded border border-amber-300/50 px-3 text-amber-200 disabled:opacity-50"
            disabled={!current?.canComment || busy || !line || !note.trim()}
            onClick={() => void load('POST', { scriptRevision: revision, line, text: note })}
          >
            {uiText("添加批注")}
          </button>
        </div>
      )}
      {current && (
        <>
          <div className="flex flex-wrap gap-3">
            {(['all', 'open', 'done'] as const).map((k) => (
              <button
                key={k}
                type="button"
                className="min-h-9 aria-pressed:text-amber-200 aria-pressed:underline"
                aria-pressed={filter === k}
                onClick={() => setFilter(k)}
              >
                {{ all: '全部批注', open: '待处理', done: '已处理' }[k]}
              </button>
            ))}
          </div>
          {!shown.length && <p>{uiText("这里还没有批注。")}</p>}
          <ol className="max-h-80 overflow-y-auto [overflow-wrap:anywhere]">
            {shown.map((n) => (
              <li key={n.id} className="border-t border-white/10 py-2">
                <p className="text-xs text-white/70">
                  {n.author} · {n.done ? uiText("已处理") : uiText("待处理")} ·{' '}
                  {n.line ? '第 ' + n.line + ' 行' : '原句定位已失效 · 旧稿第 ' + n.originalLine + ' 行'}
                </p>
                {n.line && (
                  <blockquote className="my-1 border-l-2 border-white/20 pl-2">
                    {lines[n.line - 1]}
                  </blockquote>
                )}
                <p className="whitespace-pre-wrap">{n.text}</p>
                {current.canEdit && (
                  <button
                    type="button"
                    className="mr-4 min-h-9 underline"
                    disabled={busy}
                    onClick={() => void load('PATCH', { id: n.id, version: n.version, done: !n.done })}
                  >
                    {n.done ? uiText("重新标为待处理") : uiText("标为已处理")}
                  </button>
                )}
                {current.canComment && n.mine && (
                  <button
                    type="button"
                    disabled={busy}
                    className="min-h-9 underline"
                    onClick={() => {
                      if (window.confirm(uiText("删除这条批注？")))
                        void load('DELETE', { id: n.id, version: n.version });
                    }}
                  >
                    {uiText("删除我的批注")}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </details>
  );
}
