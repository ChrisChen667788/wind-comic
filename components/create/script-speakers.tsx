'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useId, useMemo, useState } from 'react';
import { speakerGroups, speakerHint, reviewSpeakers } from '@/lib/script-speakers';
import type { Breakdown, LockedIntent } from '@/lib/script-intent';

interface Props {
  text: string;
  mode: LockedIntent;
  draft: Extract<Breakdown, { ok: true }>;
  update: (text: string) => void;
}
type Change = { before: string; after: string; mode: LockedIntent };
export function ScriptSpeakers(props: Props) {
  const uiText = useWorkbenchText();
  const { text, mode, draft, update } = props;
  const [history, setHistory] = useState<Change[]>([]);
  const [version, setVersion] = useState({ text, mode, id: 0 });
  const previous = history.at(-1);
  const undo = previous && previous.after === text && previous.mode === mode;
  const groups = useMemo(() => speakerGroups(draft), [draft]);
  if (version.text !== text || version.mode !== mode) {
    setVersion({ text, mode, id: version.id + 1 });
    if (history.length && !undo) setHistory([]);
  }
  if (!groups.size) return null;
  return (
    <details className="cinema-card min-w-0 p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer text-sm">{uiText("核对同名角色与称谓 ·")} {groups.size} {uiText("种写法")}</summary>
      <p className="mt-2">
        {uiText("只改勾选行的说话人。台词里的称呼、动作和角色素材保持原样。分开同名角色时，为其中几行填写新名字。")}
      </p>
      {undo && (
        <button
          type="button"
          className="my-2 underline"
          onClick={() => {
            update(previous.before);
            setHistory(history.slice(0, -1));
          }}
        >
          {uiText("撤销上一次角色调整")}
        </button>
      )}
      <SpeakerReview
        key={version.id}
        {...props}
        groups={groups}
        update={(after) => {
          setHistory([...(undo ? history.slice(-9) : []), { before: text, after, mode }]);
          update(after);
        }}
      />
    </details>
  );
}
function SpeakerReview({ text, mode, groups, update }: Props & { groups: ReturnType<typeof speakerGroups> }) {
  const uiText = useWorkbenchText();
  const id = useId();
  const [from, setFrom] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [visible, setVisible] = useState(40);
  const checked = useMemo(() => new Set(selected), [selected]);
  const [to, setTo] = useState('');
  const rows = groups.get(from) || [];
  const hints = useMemo(
    () =>
      !from
        ? []
        : [...groups.keys()]
            .filter((n) => n !== from)
            .map((n) => ({ name: n, hint: speakerHint(from, n) }))
            .sort((a, b) => Number(!!b.hint) - Number(!!a.hint)),
    [groups, from],
  );
  const choice = useMemo(
    () => (from && selected.length && to ? reviewSpeakers(text, mode, from, to, selected) : null),
    [from, to, selected, text, mode],
  );
  const field =
    'block mt-1 mb-2 w-full min-w-0 rounded border border-white/20 bg-[var(--cinema-surface-2)] px-2 py-1.5 text-sm';
  return (
    <div className="mt-2">
      <label>
        {uiText("选择原称呼")}
        <select
          className={field}
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            setVisible(40);
            setTo('');
            setSelected([]);
          }}
        >
          <option value="">{uiText("逐角色核对")}</option>
          {[...groups].map(([n, lines]) => (
            <option key={n} value={n}>
              {n} · {lines.length} {uiText("句")}
            </option>
          ))}
        </select>
      </label>
      {from && (
        <>
          <button
            type="button"
            className="underline"
            onClick={() => setSelected(selected.length === rows.length ? [] : rows.map((s) => s.line))}
          >
            {selected.length === rows.length ? uiText("取消全选") : uiText("选中该称呼的全部台词")}
          </button>
          <div className="my-2 max-h-48 overflow-y-auto">
            {rows.slice(0, visible).map((s) => (
              <label
                key={s.line}
                className="flex min-h-9 items-start gap-2 border-t border-white/10 py-2 [overflow-wrap:anywhere]"
              >
                <input
                  type="checkbox"
                  className="mt-1 accent-amber-300"
                  checked={checked.has(s.line)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, s.line] : selected.filter((n) => n !== s.line),
                    )
                  }
                />
                <span>
                  {uiText("第")} {s.scene} {uiText("场 · 第")} {s.line} {uiText("行 ·")} {s.dialogue}
                </span>
              </label>
            ))}
          </div>
          {rows.length > visible && (
            <button type="button" className="underline mb-2" onClick={() => setVisible((n) => n + 40)}>
              {uiText("继续查看（还有")} {rows.length - visible} {uiText("句）")}
            </button>
          )}
          <label>
            {uiText("改为已有角色或新名字")}
            <input
              className={field}
              list={id}
              value={to}
              maxLength={80}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <datalist id={id}>
            {hints.map((h) => (
              <option key={h.name} value={h.name}>
                {h.hint}
              </option>
            ))}
          </datalist>
          <div className="my-1 flex flex-wrap gap-1">
            {hints.slice(0, 8).map((h) => (
              <button
                type="button"
                className="break-all rounded border border-white/15 px-2 py-1"
                key={h.name}
                onClick={() => setTo(h.name)}
              >
                {h.name}
                {h.hint ? ' · ' + h.hint : ''}
              </button>
            ))}
          </div>
          <div role="status" className="my-2 break-words">
            {choice?.ok ? (
              <p>
                {uiText("已选")} {choice.count} {uiText("句，将「")}{from}{uiText("」改为「")}{to.trim()}」。
                {choice.merge ? uiText("会并入现有角色。") : uiText("将使用新的说话人。")}
              </p>
            ) : (
              choice?.reason || uiText("勾选台词并指定名字后，可预览改动。")
            )}
          </div>
          {choice?.ok && (
            <button
              type="button"
              className="min-h-9 rounded border border-amber-300/60 px-3 text-amber-200"
              onClick={() => update(choice.text)}
            >
              {choice.merge ? uiText("确认合并所选台词") : uiText("确认使用新名字")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
