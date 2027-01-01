'use client';

import { useState } from 'react';
import { captionFonts, resolveCaption, type CaptionView, type Theme } from '@/lib/series-captions';

const input =
  'mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-white/15 bg-zinc-900 px-2 text-white';
const button =
  'min-h-10 rounded-lg border border-white/15 px-3 text-white/85 hover:bg-white/5 disabled:opacity-40';
const save = 'min-h-10 rounded-lg bg-cyan-200 px-3 font-medium text-black disabled:opacity-40';
type Draft = {
  kind: 'theme' | 'speaker' | 'line';
  key: string;
  font: Theme['font'] | '';
  color: string;
  inherit: boolean;
};

export function SeriesCaptions({ seriesId, auth }: { seriesId: string; auth: () => Record<string, string> }) {
  const [view, show] = useState<CaptionView>();
  const [pending, busy] = useState(false);
  const [draft, edit] = useState<Draft>();
  const [problem, fail] = useState('');
  const [notice, say] = useState('');
  const [onlyRisk, filter] = useState(false);
  const [open, expand] = useState(false);
  const endpoint = '/api/series/' + encodeURIComponent(seriesId) + '/captions';

  async function request(project?: string, patch?: object, attachment = false) {
    if (pending) return;
    busy(true);
    fail('');
    say('');
    try {
      const query = new URLSearchParams();
      if (project) query.set('project', project);
      if (attachment && view) {
        query.set('format', 'ass');
        query.set('revision', view.revision);
      }
      const res = await fetch(endpoint + '?' + query, {
        method: patch ? 'PATCH' : 'GET',
        cache: 'no-store',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: patch ? JSON.stringify({ ...patch, project, revision: view?.revision }) : undefined,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        fail(body?.error || '操作失败，请重新读取。');
        return;
      }
      if (attachment) {
        if (!res.headers.get('content-disposition')?.includes('dialogue.ass')) throw Error();
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = 'episode-' + view?.episodes.find((p) => p.id === project)?.number + '-dialogue.ass';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        say('已生成当前剧集的 ASS 对白文件。');
        return;
      }
      const data = await res.json();
      if (!Array.isArray(data?.lines) || !data.theme || !data.revision) throw Error();
      show(data);
      edit(undefined);
      if (patch) say('已保存，下面显示当前生效的样式。');
      if (project !== view?.project) filter(false);
    } catch {
      fail('未能确认操作结果，请保留修改并重新读取。');
    } finally {
      busy(false);
    }
  }
  const actors = [
    ...new Set([
      ...(view?.lines.map((l) => l.speaker).filter(Boolean) ?? []),
      ...(view?.theme.cast.map((x) => x.speaker) ?? []),
    ]),
  ];
  const rows = view?.lines.map((line) => ({ line, ...resolveCaption(view, line) })) ?? [];
  const stale = rows.filter((r) => r.stale);
  const actorDraft = (name: string): Draft => {
    const rule = view?.theme.cast.find((x) => x.speaker === name);
    return {
      kind: 'speaker',
      key: name,
      font: rule?.font ?? '',
      color: rule?.color ?? view!.theme.color,
      inherit: !rule?.color,
    };
  };
  const selected = rows.find((r) => r.line.key === draft?.key);
  const unavailable = pending || !!draft;
  const cancel = () => {
    edit(undefined);
    say('');
    fail('');
  };
  const openEdit = (next: Draft) => {
    edit(next);
    say('');
    fail('');
  };
  const submit = (reset = false) => {
    if (!view || !draft) return;
    const { kind, font, color, key, inherit } = draft;
    const patch =
      kind === 'theme'
        ? { action: kind, font, color }
        : kind === 'speaker'
          ? {
              action: kind,
              speaker: key,
              font: reset ? null : font || null,
              color: reset || inherit ? null : color,
            }
          : { action: reset ? 'release' : 'confirm', key, color };
    void request(view.project, patch);
  };

  return (
    <section className="my-4 min-w-0 rounded-xl border border-white/10 bg-white/[.02] p-3 text-sm text-white/80">
      <button
        type="button"
        className="flex min-h-10 w-full items-center justify-between gap-2 text-left font-medium text-white"
        aria-expanded={open}
        onClick={() => {
          expand(!open);
          if (!open && !view) void request();
        }}
      >
        <span>全剧字幕样式</span>
        <span className="text-xs text-cyan-200">{open ? '收起' : '查看与导出'}</span>
      </button>
      {open && (
        <>
          <p className="mb-3 text-xs leading-5 text-white/60">
            按全剧、角色和单句分别设置。角色可单独继承字体或颜色，单句确认的颜色优先。仅用于本页的 ASS
            对白文件。
          </p>
          <div className="flex flex-wrap items-end gap-2">
            {view && (
              <label className="min-w-28 flex-1 text-xs">
                选择剧集
                <select
                  disabled={unavailable}
                  className={input}
                  value={view.project}
                  onChange={(e) => void request(e.target.value)}
                >
                  {view.episodes.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      第 {ep.number} 集
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className={button}
              disabled={unavailable}
              onClick={() => void request(view?.project)}
            >
              重新读取
            </button>
            {view && (
              <button
                type="button"
                className={button}
                disabled={unavailable || !!stale.length || !rows.length}
                onClick={() => void request(view.project, undefined, true)}
              >
                下载本集 ASS
              </button>
            )}
          </div>
          {view && (
            <>
              <div className="my-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="break-all">
                  全剧 · {captionFonts[view.theme.font].label} · {view.theme.color}
                </span>
                <button
                  type="button"
                  disabled={unavailable}
                  className={button}
                  onClick={() => openEdit({ kind: 'theme', key: '', ...view.theme, inherit: false })}
                >
                  修改全剧样式
                </button>
                <button
                  type="button"
                  disabled={unavailable || !actors.length}
                  className={button}
                  onClick={() => openEdit(actorDraft(actors[0]))}
                >
                  设置角色样式
                </button>
              </div>
              {view.theme.cast.length > 0 && (
                <ul className="mb-3 space-y-1 text-xs">
                  {view.theme.cast.map((rule) => (
                    <li key={rule.speaker} className="[overflow-wrap:anywhere]">
                      {rule.speaker} · {rule.font ? captionFonts[rule.font].label : '沿用全剧字体'} ·{' '}
                      {rule.color || '沿用全剧颜色'}
                    </li>
                  ))}
                </ul>
              )}
              {draft && (
                <fieldset
                  disabled={pending}
                  className="mb-3 min-w-0 rounded-xl border border-cyan-200/25 bg-black/15 p-3"
                >
                  <legend className="px-1 text-xs text-cyan-200">
                    {draft.kind === 'theme'
                      ? '全剧默认样式'
                      : draft.kind === 'speaker'
                        ? '角色样式 · 影响全剧同名说话人'
                        : '确认单句颜色 · 镜头 ' + selected?.line.shot}
                  </legend>
                  {draft.kind === 'speaker' && (
                    <label className="mb-2 block text-xs">
                      说话人
                      <select
                        className={input}
                        value={draft.key}
                        onChange={(e) => openEdit(actorDraft(e.target.value))}
                      >
                        {actors.map((a) => (
                          <option key={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {draft.kind !== 'line' && (
                    <label className="block text-xs">
                      字幕字体
                      <select
                        className={input}
                        value={draft.font}
                        onChange={(e) => edit({ ...draft, font: e.target.value as Draft['font'] })}
                      >
                        {draft.kind === 'speaker' && <option value="">沿用全剧字体</option>}
                        {Object.entries(captionFonts).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {draft.kind === 'speaker' && (
                    <label className="flex min-h-10 items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={draft.inherit}
                        onChange={(e) => edit({ ...draft, inherit: e.target.checked })}
                      />
                      沿用全剧颜色
                    </label>
                  )}
                  {!draft.inherit && (
                    <label className="my-2 flex flex-wrap items-center gap-2 text-xs">
                      字幕颜色
                      <input
                        type="color"
                        className="h-10 w-16 cursor-pointer rounded border border-white/20"
                        value={draft.color}
                        onChange={(e) => edit({ ...draft, color: e.target.value.toUpperCase() })}
                      />
                      {draft.color}
                    </label>
                  )}
                  <p
                    className="my-2 whitespace-pre-wrap rounded-lg bg-black p-3 text-center text-lg [overflow-wrap:anywhere]"
                    style={{
                      color: draft.inherit ? view.theme.color : draft.color,
                      fontFamily: fontFamily(draft.font || view.theme.font),
                    }}
                  >
                    {selected?.line.label || '第一场雨，终于停了。'}
                  </p>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <button type="button" className={save} onClick={() => submit()}>
                      {draft.kind === 'line' ? '确认本句颜色' : '保存样式'}
                    </button>
                    {((draft.kind === 'line' && (selected?.pinned || selected?.stale)) ||
                      (draft.kind === 'speaker' && view.theme.cast.some((r) => r.speaker === draft.key))) && (
                      <button type="button" className={button} onClick={() => submit(true)}>
                        恢复继承
                      </button>
                    )}
                    <button type="button" className={button} onClick={cancel}>
                      取消编辑
                    </button>
                  </div>
                </fieldset>
              )}
            </>
          )}
          {problem && (
            <p role="alert" className="my-2 text-amber-200">
              {problem}
            </p>
          )}
          <p role="status" className="my-2 text-xs text-teal-200">
            {pending ? '正在处理…' : notice}
          </p>
          {view && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  {rows.length} 句对白 · {rows.filter((x) => x.pinned).length} 句已确认颜色
                </span>
                <label className="flex min-h-9 items-center gap-2">
                  <input type="checkbox" checked={onlyRisk} onChange={(e) => filter(e.target.checked)} />
                  只看待复核 {stale.length}
                </label>
              </div>
              {stale.length > 0 && (
                <p className="mb-2 text-xs text-amber-200">
                  有对白或说话人已变化，导出前请重新确认颜色或恢复继承。
                </p>
              )}
              <ol aria-label="本集对白样式" className="max-h-[30rem] space-y-2 overflow-auto">
                {(onlyRisk ? stale : rows).map((r) => (
                  <li key={r.line.key} className="rounded-lg border border-white/10 p-3">
                    <p className="mb-1 text-xs [overflow-wrap:anywhere]">
                      镜头 {r.line.shot} · {r.line.speaker || '未指明说话人'} · {r.line.start.toFixed(2)} 秒
                    </p>
                    <p
                      className="whitespace-pre-wrap rounded bg-black p-2 text-center text-base [overflow-wrap:anywhere]"
                      style={{ fontFamily: fontFamily(r.font), color: r.color }}
                    >
                      {r.line.label}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="leading-5">
                        {captionFonts[r.font].label}（{r.fontSource}） · {r.color}（{r.colorSource}）
                        {r.stale && (
                          <span className="block text-amber-200">上次确认 {r.previousColor} · 等待复核</span>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={unavailable}
                        className={button}
                        onClick={(e) => {
                          openEdit({
                            kind: 'line',
                            key: r.line.key,
                            font: r.font,
                            color: r.previousColor ?? r.color,
                            inherit: false,
                          });
                          const panel = e.currentTarget.closest('section');
                          requestAnimationFrame(() => {
                            const input = panel?.querySelector<HTMLInputElement>('input[type=color]');
                            input?.focus();
                            input?.scrollIntoView({ block: 'center' });
                          });
                        }}
                      >
                        {r.stale ? '重新核对颜色' : '单句颜色'}
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
              {!rows.length ? (
                <p className="my-2 text-xs">本集暂无已启用的对白，可先设置全剧样式。</p>
              ) : onlyRisk && !stale.length ? (
                <p className="my-2 text-xs">没有待复核的颜色。</p>
              ) : null}
              <p className="mt-2 text-xs leading-5 text-white/55">
                导出读取已保存的对白轨道，跳过静音和独立解说。文件不含字体，目标设备缺字库时会替换显示。
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
function fontFamily(font: Theme['font']) {
  const v = captionFonts[font];
  return '"' + v.name + '", ' + v.fallback;
}
