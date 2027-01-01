'use client';

import { useState } from 'react';
import { parseTerms, reviewTerms, type AddressBook, type AddressTerm } from '@/lib/address-terms';
import type { ReviewLine } from '@/lib/language-editions';

type Props = {
  projectId: string;
  language: string;
  lines: ReviewLine[];
  onDirty: (value: boolean) => void;
  onSaving: (value: boolean) => void;
};
const empty = { speaker: '', listener: '', aliases: '', relationship: '', address: '', scene: '' };
const field =
  'block mt-1 min-h-10 w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 px-2 text-white';
const button =
  'min-h-9 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-white hover:bg-white/10 disabled:opacity-45';
export function AddressTermsPanel({ projectId, language, lines, onDirty, onSaving }: Props) {
  const [book, loaded] = useState<AddressBook>();
  const [draft, set] = useState(empty);
  const [editing, edit] = useState(-1);
  const [pending, busy] = useState(false);
  const [error, fail] = useState('');
  const [adding, add] = useState(false);
  const [message, notify] = useState('');
  const url =
    '/api/projects/' +
    encodeURIComponent(projectId) +
    '/address-terms?language=' +
    encodeURIComponent(language);
  const speakers = Array.from(new Set(book?.lines.map((l) => l.speaker).filter(Boolean)));
  const scenes = Array.from(
    new Set(
      book?.lines
        .filter((l) => l.speaker === draft.speaker)
        .map((l) => l.scene)
        .filter((n): n is number => n !== null),
    ),
  ).sort((a, b) => a - b);
  const unknown = book?.lines.filter((l) => !l.speaker).length ?? 0;
  const entries = book?.entries ?? [];
  const changed = editing >= 0 || Object.values(draft).some(Boolean);
  const entry = {
    ...draft,
    scene: draft.scene ? Number(draft.scene) : null,
    aliases: draft.aliases
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean),
  };
  const preview = parseTerms(
    editing < 0 ? [...entries, entry] : entries.map((v, i) => (i === editing ? entry : v)),
  );
  const suggestions = reviewTerms(book?.lines ?? [], preview ?? entries, lines);
  function discard() {
    add(false);
    edit(-1);
    set(empty);
    onDirty(false);
    fail('');
    notify('');
  }
  function confirmDiscard() {
    return !changed || window.confirm('有尚未保存的称谓，放弃这些修改吗？');
  }
  function change(values: Partial<typeof empty>) {
    const next = { ...draft, ...values };
    set(next);
    onDirty(editing >= 0 || Object.values(next).some(Boolean));
    notify('');
    fail('');
  }
  async function sync(next?: AddressTerm[]) {
    if (pending) return;
    busy(true);
    onSaving(true);
    fail('');
    notify('');
    try {
      const response = await fetch(
        url,
        next
          ? {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ revision: book?.revision, entries: next }),
            }
          : { cache: 'no-store' },
      );
      const result = await response.json();
      if (response.status === 401 || response.status === 403) {
        loaded(undefined);
        discard();
      }
      if (!response.ok) throw Error(result?.message || '暂时无法读取称谓。');
      loaded(result);
      discard();
      if (next) notify('称谓表已保存，译稿和成片保持原样。');
    } catch (e) {
      fail(e instanceof Error ? e.message : '保存结果未知，请保留修改并核对记录。');
    } finally {
      busy(false);
      onSaving(false);
    }
  }
  return (
    <details
      className="mt-3 rounded-xl border border-white/10 bg-black/15 p-3"
      onToggle={(e) => {
        if (e.currentTarget.open && !book && !pending) void sync();
      }}
    >
      <summary className="cursor-pointer text-sm font-medium text-white">
        称谓关系表{book ? ' · ' + entries.length + ' 条' : ''}
      </summary>
      <p className="my-2 leading-5 text-white/65">
        为当前语种登记人物之间的称呼。指定场次优先于全片，按原文中的姓名或别名提示复核，不自动改词。
      </p>
      {book && (
        <fieldset disabled={pending} className="min-w-0 space-y-3">
          {entries.length > 0 && (
            <ul className="divide-y divide-white/10">
              {entries.map((e, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                    <strong>
                      {e.speaker} → {e.listener} · {e.address}
                    </strong>
                    <p className="mt-1 text-white/60">
                      {e.scene ? '第 ' + e.scene + ' 场' : '全片'}
                      {e.relationship ? ' · ' + e.relationship : ''}
                      {e.aliases.length ? ' · ' + e.aliases.join('、') : ''}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className={button}
                      onClick={() => {
                        if (!confirmDiscard()) return;
                        edit(i);
                        set({ ...e, aliases: e.aliases.join('、'), scene: String(e.scene ?? '') });
                        onDirty(true);
                        fail('');
                        notify('');
                      }}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className={button}
                      disabled={changed}
                      onClick={() => {
                        if (window.confirm('删除这条称谓？相应场次会恢复可用的全片称谓。'))
                          void sync(entries.filter((_, j) => j !== i));
                      }}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {unknown > 0 && (
            <p className="text-amber-200">{unknown} 句对白未标明说话人，已略过。请先核对主稿。</p>
          )}
          {entries.length > 0 && editing < 0 && !adding ? (
            <button
              type="button"
              className={button}
              onClick={() => {
                add(true);
                notify('');
              }}
              disabled={!speakers.length}
            >
              新增称谓
            </button>
          ) : (
            <>
              {speakers.length ? (
                <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="min-w-0">
                    说话人
                    <select
                      className={field}
                      value={draft.speaker}
                      onChange={(e) => change({ speaker: e.target.value, scene: '' })}
                    >
                      <option value="">选择说话人</option>
                      {speakers.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label className="min-w-0">
                    称呼谁
                    <input
                      className={field}
                      maxLength={60}
                      value={draft.listener}
                      onChange={(e) => change({ listener: e.target.value })}
                      placeholder="如 高桥"
                    />
                  </label>
                  <label className="min-w-0">
                    原文别名
                    <input
                      className={field}
                      value={draft.aliases}
                      maxLength={487}
                      onChange={(e) => change({ aliases: e.target.value })}
                      placeholder="用顿号分隔，最多 8 个"
                    />
                  </label>
                  <label className="min-w-0">
                    适用场次
                    <select
                      className={field}
                      value={draft.scene}
                      onChange={(e) => change({ scene: e.target.value })}
                    >
                      <option value="">全片</option>
                      {scenes.map((s) => (
                        <option value={s} key={s}>
                          第 {s} 场
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="min-w-0">
                    关系或情境
                    <input
                      className={field}
                      maxLength={100}
                      value={draft.relationship}
                      onChange={(e) => change({ relationship: e.target.value })}
                      placeholder="如 在校时的师生"
                    />
                  </label>
                  <label className="min-w-0">
                    译文称谓
                    <input
                      className={field}
                      maxLength={100}
                      value={draft.address}
                      onChange={(e) => change({ address: e.target.value })}
                      placeholder="如 高橋先生"
                    />
                  </label>
                </div>
              ) : (
                <p>主稿中暂无能确认说话人的对白。</p>
              )}
              {changed && draft.speaker && draft.listener && draft.address && !preview && (
                <p className="text-amber-200">
                  请检查角色名、重复的称谓或别名。同一说话人和场次下，称谓对象和别名须唯一。
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="min-h-10 rounded-lg bg-cyan-200 px-3 font-semibold text-slate-950 disabled:opacity-40"
                  disabled={
                    !preview ||
                    !speakers.includes(draft.speaker) ||
                    (!!draft.scene && !scenes.includes(Number(draft.scene)))
                  }
                  onClick={() => preview && void sync(preview)}
                >
                  {editing >= 0 ? '保存修改' : '保存称谓'}
                </button>
                {(changed || adding) && (
                  <button type="button" className={button} onClick={discard}>
                    取消修改
                  </button>
                )}
              </div>
            </>
          )}
          <div className="space-y-2 border-t border-white/10 pt-3">
            <h4 className="font-medium text-white">
              {preview ? '保存后预览' : '当前称谓'} · {suggestions.length} 处
            </h4>
            {!suggestions.length && <p className="text-white/65">暂未在明确归属的对白中找到这些称呼。</p>}
            <ol aria-label="称谓复核" className="max-h-72 space-y-2 overflow-y-auto">
              {suggestions.map(({ line, entry: e, target, matched }) => (
                <li
                  key={JSON.stringify([line.key, e.listener])}
                  className="rounded-lg bg-white/5 p-2 leading-5 [overflow-wrap:anywhere]"
                >
                  <p className="text-white/65">
                    {line.scene ? '第 ' + line.scene + ' 场 · ' : ''}镜 {line.shot} · {e.speaker} →{' '}
                    {e.listener}
                  </p>
                  <p>{line.source}</p>
                  {target && <p>{target}</p>}
                  <p className={matched ? 'text-emerald-200' : 'text-amber-200'}>
                    {matched ? '已出现' : target ? '待复核' : '缺少对应译句'} · {e.address}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="mt-2 text-red-300">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-emerald-300">
          {message}
        </p>
      )}
      <button
        type="button"
        className={button + ' mt-2'}
        disabled={pending}
        onClick={() => {
          if (confirmDiscard()) void sync();
        }}
      >
        {pending ? '核对中…' : '重新读取称谓'}
      </button>
    </details>
  );
}
