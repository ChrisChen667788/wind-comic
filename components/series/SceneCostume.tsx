'use client';
import { useState } from 'react';
import { costumeGroups, costumeRange, type CalendarView } from '@/lib/series-looks';

export function SceneCostume({
  view,
  send,
}: {
  view: CalendarView;
  send: (change: Record<string, unknown>) => void;
}) {
  const groups = costumeGroups(view.shots);
  const [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [choice, setChoice] = useState(''),
    [note, setNote] = useState('');
  const first = groups.find((g) => g.id === from) ?? groups[0];
  const rest = groups.slice(groups.indexOf(first));
  const last = rest.find((g) => g.id === to) ?? rest[0];
  const sources = view.sources.filter((a) => view.shots.some((s) => s.names.includes(a.character)));
  const source = sources.find((a) => a.id === choice) ?? sources[0];
  const entries = view.outfits?.filter((e) => e.project === view.project) ?? [];
  const ids = source ? costumeRange(view.shots, source.character, first?.id, last?.id) : [];
  const conflict = entries.some(
    (x) => x.character === source?.character && x.shots.some((k) => ids.includes(k)),
  );
  const style = 'block w-full min-w-0 rounded-md bg-zinc-800 px-2 py-2 text-sm';
  const action = 'rounded-md border border-cyan-200/30 px-2 py-2 text-cyan-200 disabled:opacity-40';
  const numbers = (ids: string[]) =>
    view.shots
      .filter((s) => ids.includes(s.id))
      .map((s) => s.number)
      .join('、');
  return (
    <details className="min-w-0 rounded-lg border border-white/10 p-3">
      <summary className="cursor-pointer font-medium text-white">按场次换装</summary>
      <p className="my-2">优先于剧情日造型，只绑定当前选中的出场镜头。没有场次标记时可按镜选择。</p>
      {sources.length > 0 ? (
        <div className="space-y-2">
          <label className="block">
            角色与服饰参考
            <select
              aria-label="服饰参考"
              value={source.id}
              className={style}
              onChange={(e) => setChoice(e.target.value)}
            >
              {sources.map((a, i) => (
                <option value={a.id} key={a.id}>
                  {a.character} · 第 {a.episode} 集 v{a.version} · 图 {i + 1}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="min-w-0">
              起始场次
              <select
                value={first.id}
                className={style}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setTo('');
                }}
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              结束场次
              <select value={last.id} className={style} onChange={(e) => setTo(e.target.value)}>
                {rest.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            换装说明
            <input
              maxLength={100}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如，典礼白色礼服"
              className={style}
            />
          </label>
          <p className="break-words" role="status">
            {conflict
              ? '与已有换装重叠，请先撤销或调整范围。'
              : ids.length
                ? '影响镜号 ' + numbers(ids)
                : '此范围中没有该角色。'}
          </p>
          <button
            type="button"
            className={action}
            disabled={!note.trim() || !ids.length || conflict}
            onClick={() =>
              send({
                action: 'wear',
                character: source.character,
                asset: source.id,
                version: source.version,
                note: note.trim(),
                start: first.id,
                end: last.id,
                shots: ids,
              })
            }
          >
            应用换装
          </button>
        </div>
      ) : (
        <p>请先添加该角色的剧本镜头和定妆图。</p>
      )}
      <ul className="space-y-2">
        {entries.map((e) => {
          const valid = view.sources.some(
            (a) => a.id === e.asset && a.version === e.version && a.character === e.character,
          );
          return (
            <li className="mt-2 break-words" key={JSON.stringify([e.character, e.shots[0]])}>
              {e.character} · {e.note} · v{e.version} · 镜 {numbers(e.shots) || '已删除'}{' '}
              {!valid && '参考已变化，沿用下层设定。'}
              <button
                type="button"
                className={action}
                onClick={() => send({ action: 'unwear', character: e.character, first: e.shots[0] })}
              >
                撤销换装
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
