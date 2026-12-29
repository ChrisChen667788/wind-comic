'use client';

import { useState, useEffect } from 'react';
import { getToken } from '@/lib/auth';
import { latestEdition, parts, type Part, type Editions } from '@/lib/character-editions';

const labels = { appearance: '外形', costume: '服饰', tone: '语气' };
const explain = {
  appearance: '保存后更新形象设定，已有图片保留在图库。',
  costume: '将用于下次构建设定图提示词，已有图片保留在图库。',
  tone: '只更新表演说明，原设定图和绑定音色保持不变。',
};
export function CharacterEditions({
  id,
  onChange,
  locked,
}: {
  id: string;
  onChange: (editions: Editions, visual: boolean) => void;
  locked: boolean;
}) {
  const [editions, setEditions] = useState<Editions>();
  const [part, setPart] = useState<Part>('appearance');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const endpoint = '/api/characters/' + encodeURIComponent(id) + '/editions';
  function headers() {
    const token = getToken();
    return new Headers(
      token
        ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
        : { 'Content-Type': 'application/json' },
    );
  }
  useEffect(() => {
    const op = new AbortController();
    async function load() {
      setBusy(true);
      try {
        const r = await fetch(endpoint, { headers: headers(), signal: op.signal, cache: 'no-store' });
        const body = await r.json();
        if (op.signal.aborted) return;
        if (!r.ok) throw Error(body.message || '读取失败');
        setEditions(body.editions);
        setDraft(latestEdition(body.editions, part).value);
        onChange(body.editions, false);
        setFailed(false);
        setMessage('');
      } catch {
        if (!op.signal.aborted) {
          setMessage('未能读取设定版本，请重试。');
          setFailed(true);
        }
      } finally {
        if (!op.signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => op.abort();
    // Switching fields uses the loaded snapshot so an edit cannot silently move to a newer base.
  }, [endpoint, reload]);
  const current = editions && latestEdition(editions, part);
  const dirty = !!current && draft.trim() !== current.value;
  function move(next: Part) {
    if (!editions || next === part) return;
    if (dirty && !window.confirm('切换后将放弃未保存的修改。继续切换吗？')) return;
    setPart(next);
    setDraft(latestEdition(editions, next).value);
    setMessage('');
  }
  async function save() {
    if (!current || busy || locked || !dirty) return;
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch(endpoint, {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ part, revision: current.revision, value: draft }),
      });
      const body = await r.json();
      if (!r.ok) {
        setFailed(true);
        setMessage(body.message || '保存失败，草稿已保留。');
        return;
      }
      const saved = latestEdition(body.editions, part);
      setEditions(body.editions);
      setDraft(saved.value);
      setFailed(false);
      setMessage(labels[part] + '已保存为第 ' + saved.revision + ' 版。');
      onChange(body.editions, body.visual);
    } catch {
      setFailed(true);
      setMessage('保存结果未知，请保留草稿并重新读取。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-xl border border-white/10 p-3 text-sm">
      <summary className="cursor-pointer font-medium">设定版本</summary>
      {editions && current && (
        <>
          <div className="my-3 flex flex-wrap gap-2">
            {parts.map((key) => (
              <button
                key={key}
                className="rounded-md bg-white/5 px-2.5 py-2 text-xs aria-pressed:bg-amber-200 aria-pressed:text-zinc-900"
                type="button"
                aria-pressed={part === key}
                disabled={busy}
                onClick={() => move(key)}
              >
                {labels[key]} · {latestEdition(editions, key).revision}
              </button>
            ))}
          </div>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <div className="min-w-0 rounded-lg bg-black/20 p-2">
              <p className="text-xs text-gray-400">当前第 {current.revision} 版</p>
              <p className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                {current.value || '未填写'}
              </p>
            </div>
            <label className="min-w-0 text-xs text-gray-400">
              {labels[part]}草稿
              <textarea
                className="mt-1 block min-h-24 w-full resize-y rounded-lg border border-white/15 bg-black/20 p-2 text-sm text-white"
                maxLength={4096}
                value={draft}
                disabled={busy}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (!failed) setMessage('');
                }}
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap justify-between gap-2">
            <select
              aria-label="历史版本"
              className="max-w-full rounded-md bg-zinc-800 p-2 text-xs"
              disabled={busy || editions[part].length === 1}
              value=""
              onChange={(e) => {
                const item = editions[part].find((x) => x.revision === Number(e.target.value));
                if (item) {
                  setDraft(item.value);
                  if (!failed) setMessage('已载入第 '+item.revision+' 版。保存后才会更新当前设定。');
                }
              }}
            >
              <option disabled value="">
                从历史载入草稿
              </option>
              {editions[part]
                .slice(0, -1)
                .reverse()
                .map((x) => (
                  <option key={x.revision} value={x.revision}>
                    第 {x.revision} 版
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="rounded-lg bg-amber-200 px-3 py-2 text-xs text-zinc-950 disabled:opacity-50"
              disabled={busy || locked || !dirty}
              onClick={save}
            >
              保存{labels[part]}新版本
            </button>
          </div>
          <p className="mt-2 text-xs leading-5 text-gray-400">{explain[part]}每项保留最近 20 版。</p>
        </>
      )}
      <p role="status" className="mt-1 text-xs text-amber-200">
        {busy ? '处理中…' : message}
      </p>
      {failed && (
        <button
          type="button"
          disabled={busy}
          className="mt-2 text-xs underline"
          onClick={() => {
            if (!dirty || window.confirm('重新读取会覆盖当前草稿，请确认已复制。')) setReload((n) => n + 1);
          }}
        >
          重新读取
        </button>
      )}
    </details>
  );
}
