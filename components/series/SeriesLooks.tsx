'use client';

import { useState } from 'react';
import { SceneCostume } from './SceneCostume';
import { lookOn, storyDay, activeOutfit, type CalendarView } from '@/lib/series-looks';

export function SeriesLooks({ seriesId, auth }: { seriesId: string; auth: () => Record<string, string> }) {
  const [view, setView] = useState<CalendarView>();
  const [shot, setShot] = useState('');
  const [day, setDay] = useState('1');
  const [source, setSource] = useState('');
  const [missing, setMissing] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const field = 'w-full min-w-0 rounded border border-white/15 bg-zinc-900 px-2 py-2 text-white';
  const button =
    'rounded border border-cyan-300/40 px-3 py-2 text-cyan-200 hover:bg-cyan-500/10 disabled:opacity-40';
  const selected = view?.sources.find((a) => a.id === source);
  const byId = new Map(view?.sources.map((a) => [a.id, a]));
  const current = view && storyDay(view.times, view.project, shot);
  const exact = view?.times.find((t) => t.project === view.project && t.shot === shot);
  const shots = view?.shots.filter((s) => !shot || s.id === shot) ?? [];

  async function send(change?: Record<string, unknown>, project = view?.project) {
    if (pending) return;
    setPending(true);
    setMessage('');
    setError(false);
    try {
      const url = '/api/series/' + encodeURIComponent(seriesId) + '/looks';
      const res = await fetch(url + (!change && project ? '?project=' + encodeURIComponent(project) : ''), {
        method: change ? 'PATCH' : 'GET',
        cache: 'no-store',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: change ? JSON.stringify({ ...change, project, revision: view?.revision }) : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || '操作失败，请重新读取。');
        setError(true);
        return;
      }
      if (!Array.isArray(data?.sources) || !Array.isArray(data?.shots) || data.project == null) throw Error();
      setView(data);
      setMissing('');
      if (!change) {
        const keep =
          view?.project === data.project && data.shots.some((s: { id: string }) => s.id === shot) ? shot : '';
        setShot(keep);
        setDay(String(storyDay(data.times, data.project, keep) ?? 1));
        if (!data.sources.some((a: { id: string }) => a.id === source)) setSource(data.sources[0]?.id ?? '');
      }
      if (change?.action === 'look') setNote('');
      setMessage(change ? '日历已保存，已有画面保持不变。' : '已读取最新日历。');
    } catch {
      setMessage('无法确认结果，请重新读取。');
      setError(true);
    } finally {
      setPending(false);
    }
  }

  function saveLook() {
    if (!view || !selected || !note.trim()) return;
    if (
      view.looks.some((l) => l.day === Number(day) && l.character === selected.character) &&
      !window.confirm('替换这个角色在同一剧情日开始的造型？')
    )
      return;
    void send({
      action: 'look',
      asset: source,
      character: selected.character,
      day: Number(day),
      note: note.trim(),
    });
  }
  return (
    <details
      className="mb-5 rounded-xl border border-white/10 p-4 text-xs leading-relaxed text-gray-300"
      onToggle={(e) => {
        if (e.currentTarget.open && !view) void send();
      }}
    >
      <summary className="cursor-pointer text-sm text-cyan-200">跨集造型日历</summary>
      <p className="mt-2">
        剧情日按故事发生的先后填写。例如第 5 集回忆初遇，把回忆镜设为第 1 天。单镜设置优先于整集。
      </p>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className={error ? 'text-amber-300' : ''}>
          {pending ? '正在读取或保存…' : message}
        </span>
        <button className="underline" type="button" disabled={pending} onClick={() => void send()}>
          重新读取
        </button>
      </div>
      {view && (
        <fieldset className="min-w-0 space-y-3" disabled={pending}>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="min-w-0">
              选择剧集
              <select
                className={field}
                value={view.project}
                onChange={(e) => void send(undefined, e.target.value)}
              >
                {view.episodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    第 {ep.number} 集
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              生效范围
              <select
                className={field}
                value={shot}
                onChange={(e) => {
                  setShot(e.target.value);
                  setDay(String(storyDay(view.times, view.project, e.target.value) ?? 1));
                }}
              >
                <option value="">整集默认</option>
                {view.shots.map((s) => (
                  <option key={s.id} value={s.id}>
                    第 {s.number} 镜 · {s.names.join('、') || '未标人物'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              剧情日
              <input
                type="number"
                min={1}
                max={99999}
                className={field}
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={button}
              onClick={() => void send({ action: 'time', shot, day: Number(day) })}
            >
              保存剧情日
            </button>
            {exact && (
              <button
                type="button"
                className="underline"
                onClick={() => void send({ action: 'unset', shot })}
              >
                {shot ? '恢复整集默认' : '清除整集默认'}
              </button>
            )}
            <span>{current ? '当前第 ' + current + ' 天' : '未设置，沿用原参考'}</span>
          </div>
          <div className="border-t border-white/10 pt-3">
            <h4 className="font-medium text-white">从第 {day || '…'} 天起使用的角色造型</h4>
            <p>
              按剧本角色全名匹配，持续至该角色下一次换装。命中时优先使用所选定妆图，不混用旧造型的角度图。
            </p>
            {selected?.preview && (
              <div className="mt-2 flex items-center gap-3">
                {missing === selected.preview ? (
                  <span className="text-amber-200">预览失败，请先检查原图。</span>
                ) : (
                  <img
                    key={selected.preview}
                    src={selected.preview}
                    alt={selected.character + '定妆图'}
                    width={80}
                    height={80}
                    className="size-20 rounded object-contain"
                    onError={() => setMissing(selected.preview!)}
                  />
                )}
                <span>
                  {selected.character} · 第 {selected.episode} 集
                </span>
              </div>
            )}
            {view.sources.length ? (
              <div className="mt-2 grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <label className="min-w-0">
                  系列定妆图
                  <select className={field} value={source} onChange={(e) => setSource(e.target.value)}>
                    {view.sources.map((s, i) => (
                      <option value={s.id} key={s.id}>
                        {s.character} · 第 {s.episode} 集 · 图 {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  服装和妆容
                  <input
                    className={field}
                    value={note}
                    placeholder="白衬衣，左颊伤妆"
                    maxLength={100}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={!selected || !note.trim() || missing === selected.preview}
                  className={button}
                  onClick={saveLook}
                >
                  保存造型
                </button>
              </div>
            ) : (
              <p className="text-amber-200">请先在本系列任一集保存有名字的角色定妆图。</p>
            )}
          </div>
          <ul className="divide-y divide-white/10">
            {view.looks.map((l) => {
              const asset = view.sources.find((s) => s.id === l.asset && s.character === l.character);
              return (
                <li
                  key={JSON.stringify([l.character, l.day])}
                  className="flex items-center justify-between gap-3 py-1.5"
                >
                  <span className="min-w-0 break-words">
                    第 {l.day} 天起 · {l.character} · {l.note}{' '}
                    {asset ? '（第 ' + asset.episode + ' 集）' : '（素材失效，沿用原参考）'}
                  </span>
                  <button
                    type="button"
                    className="shrink-0 underline"
                    onClick={() => {
                      if (window.confirm('移除这条造型？后续镜头将按剩余日历匹配。'))
                        void send({ action: 'remove', day: l.day, character: l.character });
                    }}
                  >
                    移除
                  </button>
                </li>
              );
            })}
          </ul>
          <SceneCostume key={view.project} view={view} send={send} />
          <div className="rounded-lg bg-black/20 p-3">
            <h4 className="font-medium text-white">镜头参考预览</h4>
            <p>只影响后续生成。使用不接收参考图的引擎时，结果可能不同。</p>
            {!shots.length && <p className="mt-2">本集尚无主稿镜头，可先设整集剧情日。</p>}
            <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
              {shots.map((s) => {
                const d = storyDay(view.times, view.project, s.id);
                return (
                  <li key={s.id} className="break-words">
                    第 {s.number} 镜 · {d ? '第 ' + d + ' 天' : '未定时间'} ·{' '}
                    {s.names
                      .map((name) => {
                        const active = activeOutfit(view.outfits, view.project, s.id, name, byId);
                        const l = active ?? lookOn(view.looks, name, d);
                        const ok = l && view.sources.some((a) => a.id === l.asset && a.character === name);
                        const source = l && byId.get(l.asset);
                        return (
                          name +
                          '（' +
                          (ok && source
                            ? l.note +
                              ' · ' +
                              (active ? '场次' : '剧情日') +
                              ' · 第 ' +
                              source.episode +
                              ' 集 v' +
                              source.version
                            : '原参考') +
                          '）'
                        );
                      })
                      .join('、') || '未标人物'}
                  </li>
                );
              })}
            </ul>
          </div>
        </fieldset>
      )}
    </details>
  );
}
