'use client';
import { useState, useEffect, useRef } from 'react';
import type { BrandKit } from '@/lib/brand-kits';
import {
  channels,
  versionLanguages,
  shapes,
  currentVersions,
  fitsTarget,
  labels,
  type ClientTarget,
  type ClientEvent,
  type ClientVersionReport,
  type Decision,
} from '@/lib/client-versions';
const input =
  'mt-1 block min-w-0 w-full rounded-md border border-white/20 bg-zinc-900 p-2 text-sm text-white';
const btn = 'rounded-md border border-white/20 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-50';
const label = (e: ClientEvent) =>
  [
    e.target.market,
    channels[e.target.channel],
    versionLanguages[e.target.language],
    e.target.aspect,
    e.target.limit + ' 秒以内',
  ].join(' · ');
type Props = { projectId: string; kit: BrandKit };
export function ClientVersions({ projectId, kit }: Props) {
  const url =
    '/api/projects/' +
    encodeURIComponent(projectId) +
    '/brand-kits/' +
    encodeURIComponent(kit.id) +
    '/versions';
  const [open, expand] = useState(false),
    [tick, bump] = useState(0);
  const [report, update] = useState<ClientVersionReport>(),
    [busy, wait] = useState(false),
    [message, say] = useState('');
  const [goal, set] = useState<ClientTarget>({
    market: '',
    channel: 'feed',
    aspect: '9:16',
    limit: 30,
    language: 'zh',
  });
  const [chosen, pick] = useState(0),
    [note, write] = useState('');
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(url, { cache: 'no-store', signal: ac.signal });
        const data = await res.json();
        if (ac.signal.aborted) return;
        if (!res.ok) {
          say(data.message || '读取失败。');
          return;
        }
        update(data);
      } catch {
        if (!ac.signal.aborted) say('读取版本失败，请重试。');
      }
    })();
    return () => ac.abort();
  }, [url, tick, open]);
  const rows = currentVersions(report?.events ?? []);
  const selected = rows.find((e) => e.sequence === chosen);
  const film = report?.film;
  const matched = film && film.kitRevision === kit.revision;
  const current = matched && selected?.film.stamp === film?.stamp;
  function refresh() {
    update(undefined);
    pick(0);
    bump((n) => n + 1);
  }
  async function act(action: Decision | 'export' | 'package') {
    if (!report || sending.current) return;
    const ac = new AbortController();
    sending.current = ac;
    wait(true);
    say('');
    try {
      const selection =
        action === 'submit'
          ? { target: goal, stamp: film?.stamp }
          : { slot: selected?.slot, sequence: selected?.sequence, stamp: selected?.film.stamp };
      const res = await fetch(action === 'package' ? url.replace(/versions$/, 'channel') : url, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          kitId: kit.id,
          revision: report.revision,
          ...selection,
          ...(action !== 'export' && action !== 'package' ? { note } : {}),
        }),
      });
      if (action === 'package' && res.ok) {
        const name = res.headers.get('content-disposition')?.match(/filename="([a-z0-9-]+[.]zip)"/)?.[1];
        if (
          !selected ||
          !name ||
          res.headers.get('content-type') !== 'application/zip' ||
          res.headers.get('x-wind-source') !== selected.film.digest ||
          res.headers.get('x-wind-version') !== String(selected.sequence)
        )
          throw new Error();
        const blob = await res.blob();
        if (ac.signal.aborted) return;
        if (!blob.size) throw new Error();
        const href = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = href;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(href), 30000);
        say('已请求下载发行包。请解压后按清单核对成片和缩略图。');
        return;
      }
      const data = await res.json();
      if (ac.signal.aborted) return;
      if (!res.ok) {
        if (res.status === 409) refresh();
        say(data.message || '操作未确认。');
        return;
      }
      if (action === 'export') {
        if (
          !selected ||
          data.version !== selected.sequence ||
          data.media?.sha256 !== selected.film.digest ||
          data.client !== kit.client ||
          data.edition !== kit.revision ||
          JSON.stringify(data.target) !== JSON.stringify(selected.target)
        )
          throw new Error();
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        const object = URL.createObjectURL(blob);
        a.href = object;
        a.download = 'version-' + kit.id.slice(0, 8) + '-' + data.version + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(object), 30000);
        say('已请求下载所选版本单，不含内部意见或媒体。');
        return;
      }
      write('');
      refresh();
      say('已登记。请核对当前版本与历史记录。');
    } catch {
      if (!ac.signal.aborted) {
        say('结果未确认，请刷新核对。');
        refresh();
      }
    } finally {
      sending.current = null;
      wait(false);
    }
  }
  return (
    <details
      className="mt-3 min-w-0 text-xs leading-relaxed"
      onToggle={(e) => {
        if (e.target === e.currentTarget) {
          expand(e.currentTarget.open);
          if (!e.currentTarget.open) {
            sending.current?.abort();
            update(undefined);
            pick(0);
          }
        }
      }}
    >
      <summary className="cursor-pointer py-2 font-medium">
        客户版本表 · {kit.client} · {kit.product}
      </summary>
      <div className="min-w-0 space-y-3 rounded-xl border border-white/15 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b>
            {kit.brand} · 第 {kit.revision} 版
          </b>
          <button
            type="button"
            className={btn}
            disabled={busy}
            onClick={() => {
              say('');
              refresh();
            }}
          >
            刷新版本表
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        {report && (
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <p>
              {matched
                ? '当前原片 ' +
                  film.digest.slice(0, 12) +
                  ' · ' +
                  film.width +
                  ' × ' +
                  film.height +
                  ' · ' +
                  film.milliseconds / 1000 +
                  ' 秒'
                : '请先用本款当前版本完成品牌包装，并核对本地原片和授权。旧版记录仍可查阅。'}
            </p>
            {report.pending > 0 && (
              <p className="text-amber-200">还有 {report.pending} 项商业授权待核，暂停导出。</p>
            )}
            <label className="block">
              操作版本
              <select
                className={input}
                value={chosen}
                onChange={(e) => {
                  pick(Number(e.target.value));
                  say('');
                  write('');
                }}
              >
                <option value={0}>提交新版本</option>
                {rows.map((r) => (
                  <option key={r.sequence} value={r.sequence}>
                    #{r.sequence} · {r.target.market} · {versionLanguages[r.target.language]} ·{' '}
                    {labels[r.action]}
                  </option>
                ))}
              </select>
            </label>
            {selected ? (
              <div className="space-y-1 rounded-lg bg-white/5 p-3 [overflow-wrap:anywhere]">
                <p>
                  #{selected.sequence} · {label(selected)}
                </p>
                <p>
                  {labels[selected.action]} · 原片 {selected.film.digest.slice(0, 12)} ·{' '}
                  {selected.film.milliseconds / 1000} 秒
                </p>
                <p>{selected.note}</p>
                {!current && <p className="text-amber-200">与当前成片或授权不一致，原决定不可套用。</p>}
              </div>
            ) : (
              <div className="grid min-w-0 grid-cols-2 gap-2">
                <label className="col-span-2 min-w-0">
                  目标市场
                  <input
                    className={input}
                    placeholder="例如 日本关西"
                    value={goal.market}
                    onChange={(e) => set({ ...goal, market: e.target.value })}
                  />
                </label>
                <label className="min-w-0">
                  渠道
                  <select
                    className={input}
                    value={goal.channel}
                    onChange={(e) => set({ ...goal, channel: e.target.value as ClientTarget['channel'] })}
                  >
                    {Object.entries(channels).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  目标语言
                  <select
                    className={input}
                    value={goal.language}
                    onChange={(e) => set({ ...goal, language: e.target.value as ClientTarget['language'] })}
                  >
                    {Object.entries(versionLanguages).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  目标画幅
                  <select
                    className={input}
                    value={goal.aspect}
                    onChange={(e) => set({ ...goal, aspect: e.target.value as ClientTarget['aspect'] })}
                  >
                    {shapes.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  时长上限（秒）
                  <input
                    className={input}
                    type="number"
                    min={1}
                    max={600}
                    step={1}
                    value={goal.limit || ''}
                    onChange={(e) => set({ ...goal, limit: Number(e.target.value) })}
                  />
                </label>
                {matched && !fitsTarget(film, goal) && (
                  <p className="col-span-2 text-amber-200">画幅不符或超过时长上限，请核对目标和原片。</p>
                )}
              </div>
            )}
            <p>制片人手动登记客户决定。语言和渠道需人工确认，提交只在项目内留档。</p>
            <label className="block">
              内部意见
              <input
                className={input}
                value={note}
                onChange={(e) => write(e.target.value)}
                placeholder="留档依据，不写入导出单"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {!selected && (
                <button
                  className={btn}
                  type="button"
                  disabled={!matched || !fitsTarget(film, goal) || !note.trim() || !goal.market.trim()}
                  onClick={() => act('submit')}
                >
                  提交留档
                </button>
              )}
              {report.canDecide &&
                selected?.action === 'submit' &&
                current &&
                (['approve', 'reject'] as const).map((k) => (
                  <button
                    key={k}
                    className={btn}
                    type="button"
                    disabled={!note.trim()}
                    onClick={() => act(k)}
                  >
                    {k === 'approve' ? '登记通过' : '登记退回'}
                  </button>
                ))}
              {report.canDecide && selected && ['approve', 'submit'].includes(selected.action) && (
                <button type="button" className={btn} disabled={!note.trim()} onClick={() => act('withdraw')}>
                  撤回此版
                </button>
              )}
              {current && selected?.action === 'approve' && (
                <button
                  type="button"
                  className={btn}
                  disabled={report.pending > 0}
                  onClick={() => act('export')}
                >
                  导出所选版本单
                </button>
              )}
            </div>
            {current && selected?.action === 'approve' && (
              <div className="space-y-2 rounded-lg border border-white/15 p-3 [overflow-wrap:anywhere]">
                <b>渠道发行包 · 第 {selected.sequence} 版</b>
                <p>{label(selected)}</p>
                <p>
                  {selected.film.width} × {selected.film.height} · {selected.film.milliseconds / 1000} 秒
                </p>
                <p>
                  含去除容器备注的 MP4、画面缩略图和交付明细。请先确认成片中可见、可听的内容允许对外提供。
                </p>
                <p>支持本地 H.264 单视频轨 MP4，最多一条 AAC 音轨，文件不超过 48 MiB。只下载到本机。</p>
                <button
                  type="button"
                  className={btn}
                  disabled={busy || report.pending > 0}
                  onClick={() => act('package')}
                >
                  {busy ? '正在核对…' : '下载渠道发行包'}
                </button>
              </div>
            )}
            <details>
              <summary className="cursor-pointer">逐次登记记录（{report.events.length}）</summary>
              <ol className="max-h-48 space-y-2 overflow-y-auto py-2 [overflow-wrap:anywhere]">
                {report.events
                  .slice()
                  .reverse()
                  .map((e) => (
                    <li key={e.sequence}>
                      #{e.sequence} · {label(e)} · {labels[e.action]} · 第 {e.film.kitRevision} 版 ·{' '}
                      {e.film.digest.slice(0, 8)} · {new Date(e.at).toLocaleString()}
                      <br />
                      {e.note}
                    </li>
                  ))}
              </ol>
            </details>
          </fieldset>
        )}
      </div>
    </details>
  );
}
