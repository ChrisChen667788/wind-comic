'use client';
import { useState } from 'react';
import { factKinds, overlaps, type SeriesFact } from '@/lib/series-facts';

interface Props {
  seriesId: string;
  numbers: number[];
  auth: () => Record<string, string>;
}
export function SeriesFacts({ seriesId, numbers, auth }: Props) {
  const [record, setRecord] = useState<{ revision: number; facts: SeriesFact[] }>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [episode, setEpisode] = useState(numbers[0]);
  const [all, setAll] = useState(false);
  const [field, set] = useState<SeriesFact>({
    kind: '人物关系',
    key: '',
    value: '',
    from: numbers[0],
    to: numbers[numbers.length - 1],
  });
  if (!numbers.length) return null;
  const available = record?.facts ?? [];
  const visible = available.filter((f) => all || (f.from <= episode && f.to >= episode));
  const related = available.filter((f) => overlaps(f, field));
  async function send(action?: 'set' | 'remove', fact = field) {
    if (pending) return;
    if (action === 'remove' && !window.confirm('删除这条资料的整个适用区间？')) return;
    if (action === 'set' && related.length && !window.confirm('替换重叠集数的资料？区间外的记录会保留。'))
      return;
    setPending(true);
    setMessage('');
    try {
      const r = await fetch('/api/series/' + encodeURIComponent(seriesId) + '/facts', {
        method: action ? 'PATCH' : 'GET',
        headers: auth(),
        cache: 'no-store',
        body: action ? JSON.stringify({ action, fact, revision: record?.revision }) : undefined,
      });
      const data = await r.json();
      if (!r.ok) {
        setMessage(data.error || '暂时无法保存，请重新读取。');
        return;
      }
      if (!Array.isArray(data.facts) || !Number.isInteger(data.revision)) throw Error();
      setRecord(data);
      if (action) {
        if (action === 'set') {
          setEpisode(fact.from);
          set({ ...field, key: '', value: '' });
        }
        setMessage(action === 'set' ? '已保存。' : '已删除。');
      } else setMessage('已读取最新资料。');
    } catch {
      setMessage('无法核实结果，已保留输入，请重新读取。');
    } finally {
      setPending(false);
    }
  }
  function pick(label: string, value: number, change: (n: number) => void) {
    return (
      <label>
        {label}{' '}
        <select
          className="rounded bg-zinc-900 p-2 text-white"
          value={value}
          onChange={(e) => change(Number(e.target.value))}
        >
          {numbers.map((n) => (
            <option key={n} value={n}>
              第 {n} 集
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <details
      className="mb-5 rounded-xl border border-white/10 p-4 text-xs leading-relaxed text-gray-300"
      onToggle={(e) => {
        if (e.currentTarget.open && !record) void send();
      }}
    >
      <summary className="cursor-pointer text-sm text-cyan-200">剧集资料卡</summary>
      <p className="my-2">
        同一角色请沿用固定代号。选定集数后可更名，之前的记录会保留。仅供核对，保存不会改写项目或生成画面。
      </p>
      <fieldset disabled={pending} className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          {pick('查看', episode, (n) => {
            setEpisode(n);
            setAll(false);
          })}
          <label>
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> 全部记录
          </label>
          <button type="button" className="min-h-10 underline" onClick={() => void send()}>
            重新读取
          </button>
        </div>
        <div role="status">{pending ? '请稍候…' : message}</div>
        {record && (
          <>
            {!visible.length && <p className="my-2">当前范围尚无资料。</p>}
            <ul className="max-h-60 overflow-auto">
              {visible.map((f) => (
                <li
                  className="my-2 rounded bg-black/20 p-2 [overflow-wrap:anywhere]"
                  key={JSON.stringify([f.kind, f.key, f.from])}
                >
                  <strong>
                    {f.kind} · {f.key} · 第 {f.from === f.to ? f.from : f.from + '–' + f.to} 集
                  </strong>
                  <p className="whitespace-pre-wrap">{f.value}</p>
                  <div className="flex gap-4">
                    {numbers.includes(f.from) && numbers.includes(f.to) && (
                      <button
                        className="min-h-9 underline"
                        type="button"
                        onClick={() => {
                          set({ ...f, from: all ? f.from : episode });
                          setMessage('已载入，请核对起止集后保存。');
                        }}
                      >
                        载入修改
                      </button>
                    )}
                    <button
                      type="button"
                      className="min-h-9 underline"
                      onClick={() => void send('remove', f)}
                    >
                      删除该段
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="my-3 flex flex-wrap items-center gap-3">
              <label>
                类别{' '}
                <select
                  className="rounded bg-zinc-900 p-2 text-white"
                  value={field.kind}
                  onChange={(e) => set({ ...field, kind: e.target.value as SeriesFact['kind'] })}
                >
                  {factKinds.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              {pick('从', field.from, (from) => set({ ...field, from }))}
              {pick('到', field.to, (to) => set({ ...field, to }))}
            </div>
            <label className="block">
              固定代号
              <input
                className="my-1 block w-full rounded bg-black/30 p-2 text-sm"
                value={field.key}
                placeholder="例如，主角的姐姐"
                maxLength={60}
                onChange={(e) => set({ ...field, key: e.target.value })}
              />
            </label>
            <label className="block">
              资料内容
              <textarea
                className="my-1 block w-full rounded bg-black/30 p-2 text-sm"
                value={field.value}
                placeholder="记录本段集数使用的姓名、关系或背景"
                maxLength={500}
                onChange={(e) => set({ ...field, value: e.target.value })}
              />
            </label>
            {field.from > field.to ? (
              <p role="alert">起始集不能晚于结束集。</p>
            ) : (
              related.length > 0 && (
                <p className="text-amber-200">
                  涉及已有记录 {related.map((f) => f.from + '–' + f.to + ' 集').join('、')}
                  。只会替换重叠部分。
                </p>
              )
            )}
            <button
              type="button"
              className="mt-2 min-h-10 rounded bg-cyan-500/20 px-3 disabled:opacity-40"
              disabled={!field.key.trim() || !field.value.trim() || field.from > field.to}
              onClick={() => void send('set')}
            >
              保存资料
            </button>
          </>
        )}
      </fieldset>
    </details>
  );
}
