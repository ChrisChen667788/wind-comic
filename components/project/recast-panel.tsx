'use client';
import { useState } from 'react';
import type { Casting } from '@/lib/repos/recast';

const money = (cents: number) => '¥' + (cents / 100).toFixed(2);
export function RecastPanel({ projectId }: { projectId: string }) {
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/recast';
  const [view, setView] = useState<Casting>();
  const [name, setName] = useState('');
  const [choice, setChoice] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [confirming, setConfirming] = useState(false);
  const names = Array.from(new Set(view?.shots.flatMap((s) => s.names)));
  const restore = choice === 'restore';
  const source = view?.sources.find((a) => 'ref:' + a.id === choice);
  const shots = (view?.shots ?? []).filter((s) => s.names.includes(name));
  const selected = shots.filter((s) => ids.includes(s.id));
  function clear() {
    setConfirming(false);
    setIds([]);
    setStatus('');
  }
  async function refresh(saved = false) {
    setBusy(true);
    clear();
    setChoice('');
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      const next = await res.json();
      if (!res.ok) throw new Error(next.message);
      setView(next);
      setName(next.shots.flatMap((s: Casting['shots'][number]) => s.names)[0] ?? '');
      setStatus(saved ? '已更新参考。所选镜头的分镜和视频需要重做。' : '');
    } catch {
      setView(undefined);
      setStatus(saved ? '已保存，请刷新范围。' : '无法读取，请核对主稿和镜头编号后重试。');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!view || !confirming || !ids.length || (!restore && !source) || busy) return;
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: view.revision, name, asset: source?.id ?? null, ids }),
      });
      if (res.ok) {
        await refresh(true);
        return;
      }
      if (res.status === 409) {
        setView(undefined);
        clear();
      }
      setStatus((await res.json()).message || '保存失败，请刷新范围。');
    } catch {
      setView(undefined);
      setStatus('未收到保存结果，请刷新范围核对。');
    } finally {
      setBusy(false);
    }
  }
  const selectClass = 'block mt-1 w-full min-w-0 rounded border border-white/20 bg-zinc-900 p-2 text-white';
  const selectedCost = selected.reduce((c, s) => c + s.cents, 0);
  return (
    <details
      className="cinema-card min-w-0 space-y-3 break-words p-4 text-xs leading-relaxed"
      onToggle={(e) => {
        if (e.currentTarget.open && !view && !busy) void refresh();
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">按镜头换角</summary>
      <p>仅更换画面参考，保留角色名、台词和配音。保存不会发起生成。</p>
      <button type="button" disabled={busy} className="underline" onClick={() => void refresh()}>
        {busy ? '处理中…' : '刷新范围'}
      </button>
      {status && <p role="status">{status}</p>}
      {view &&
        (!names.length ? (
          <p>主稿中没有标注出镜角色。</p>
        ) : (
          <>
            <fieldset disabled={busy || confirming} className="min-w-0 space-y-3">
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                <label className="min-w-0">
                  出镜角色
                  <select
                    className={selectClass}
                    value={name}
                    onChange={(e) => {
                      clear();
                      setName(e.target.value);
                      setChoice('');
                    }}
                  >
                    {names.map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  画面参考
                  <select
                    className={selectClass}
                    value={choice}
                    onChange={(e) => {
                      clear();
                      setChoice(e.target.value);
                    }}
                  >
                    <option value="">请选择定妆图</option>
                    {view.sources.map((a) => (
                      <option key={a.id} value={'ref:' + a.id}>
                        {a.name} · v{a.version}
                      </option>
                    ))}
                    <option value="restore">恢复原设定</option>
                  </select>
                </label>
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto">
                {shots.map((s) => {
                  const current = s.assigned.find((a) => a.name === name);
                  const conflict =
                    source &&
                    ((source.name !== name && s.names.includes(source.name)) ||
                      s.occupied.some((x) => x.name !== name && x.picture === source.picture));
                  return (
                    <label key={s.id} className="flex items-start gap-2 rounded bg-white/5 p-2">
                      <input
                        className="mt-1"
                        type="checkbox"
                        disabled={!choice || (restore && !current) || conflict}
                        checked={ids.includes(s.id)}
                        onChange={(e) =>
                          setIds(e.target.checked ? [...ids, s.id] : ids.filter((id) => id !== s.id))
                        }
                      />
                      <span className="min-w-0 flex-1">
                        {s.scene != null ? '第 ' + s.scene + ' 场' : '未分场'} · 第 {s.number} 镜 ·{' '}
                        {s.seconds} 秒<br />
                        {conflict ? '同框角色已使用该人物或参考图' : (current?.label ?? '原设定')}
                      </span>
                      <span>{money(s.cents)}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <p aria-live="polite">
              已选 {selected.length} / {shots.length} 镜，预计重做 {money(selectedCost)}
            </p>
            <p>按每镜一张图 ¥0.30、视频每秒 ¥0.30 估算，缺少有效时长按 5 秒计。实际费用以引擎账单为准。</p>
            {confirming && (
              <p>
                将「{name}」{restore ? '恢复原设定' : '换为「' + source?.name + '」'}，涉及镜号{' '}
                {selected.map((s) => s.number).join('、')}。其他镜头保持原样。
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="rounded bg-amber-200 px-3 py-2 text-zinc-950 disabled:opacity-50"
                disabled={busy || !ids.length || ids.length > 512}
                onClick={() => (confirming ? void save() : setConfirming(true))}
              >
                {confirming ? '确认保存' : '核对范围'}
              </button>
              <button
                type="button"
                disabled={busy}
                className="underline"
                onClick={() => {
                  clear();
                  setChoice('');
                }}
              >
                取消替换
              </button>
            </div>
            {ids.length > 512 && <p role="alert">每次最多选择 512 镜。</p>}
          </>
        ))}
    </details>
  );
}
