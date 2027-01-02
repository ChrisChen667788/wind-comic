'use client';
import { useId, useState } from 'react';
import {
  lineNames,
  translationNeighbor,
  type ReviewLine,
  type TranslationRevision,
} from '@/lib/language-editions';

import { useTranslationBuffer, type BufferContext } from './translation-buffer';

type Props = BufferContext & {
  line: ReviewLine;
  lines: ReviewLine[];
  lang: string;
  busy: boolean;
  onCancel: () => void;
  onSave: (draft: TranslationRevision) => void;
};
const button = 'min-h-9 rounded-lg border border-white/15 px-3 text-xs hover:bg-white/10 disabled:opacity-40';
export function TranslationEditor({ line, lines, lang, busy, onCancel, onSave, ...context }: Props) {
  const fieldId = useId();
  const [segments, setSegments] = useState(() => line.target.split(/\r?\n/));
  const [confirmed, check] = useState(false);
  const recovery = useTranslationBuffer({ ...context, lang }, line.key);
  function update(next: string[]) {
    setSegments(next);
    recovery.writing(next);
    check(false);
  }
  const different = line.source !== line.current;
  const changed = different || segments.map((s) => s.trim()).join('\n') !== line.target;
  const valid =
    segments.length <= 12 &&
    segments.every((s) => !!s.trim() && s.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(s));
  function adjacent(delta: -1 | 1) {
    const excerpt = translationNeighbor(line, lines, delta);
    if (!excerpt) return null;
    return (
      <div className="min-w-0 rounded-lg bg-white/5 p-2 text-white/70">
        <p className="mb-1 text-xs">
          {delta === -1 ? '上一个镜头' : '下一个镜头'} · 镜 {excerpt.shot} · {lineNames[excerpt.field]}
        </p>
        <div className="grid gap-2 whitespace-pre-wrap sm:grid-cols-2">
          <p>{excerpt.source}</p>
          <p lang={excerpt.issue ? 'zh' : lang}>
            {excerpt.issue ? excerpt.issue + ' · 待复核' : excerpt.target}
          </p>
        </div>
      </div>
    );
  }
  return (
    <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3 border-t border-white/15 pt-3">
      {adjacent(-1)}
      <p className="text-cyan-100">译句编辑 · {lineNames[line.field]} · 保留原句对应关系</p>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <p className="text-white/65">当前原句</p>
          <p className="mt-1 whitespace-pre-wrap">{line.current}</p>
          {different && (
            <label className="mt-2 flex items-center gap-2 text-amber-200">
              <input type="checkbox" checked={confirmed} onChange={(e) => check(e.target.checked)} />
              已按当前原句核对译文
            </label>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          {segments.map((value, i) => (
            <div key={i} className="min-w-0">
              <label
                className="mb-1 flex items-center justify-between text-white/70"
                htmlFor={fieldId + '-' + i}
              >
                译句 {i + 1}
              </label>
              <textarea
                id={fieldId + '-' + i}
                lang={lang}
                value={value}
                rows={2}
                maxLength={4096}
                className="w-full min-w-0 rounded-lg border border-white/20 bg-black/20 p-2 text-white"
                onChange={(e) => update(segments.map((s, n) => (n === i ? e.target.value : s)))}
              />
              {segments.length > 1 && (
                <button
                  type="button"
                  className={button}
                  onClick={() => update(segments.filter((_, n) => n !== i))}
                >
                  移除译句 {i + 1}
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className={button}
            disabled={segments.length >= 12}
            onClick={() => update([...segments, ''])}
          >
            增加译句
          </button>
        </div>
      </div>
      {recovery.controls(segments, (next) => {
        setSegments(next);
        check(false);
      })}
      {adjacent(1)}
      <p className="text-white/65">每条保留一行，定稿时按顺序换行合并。另存不更改工作稿，不调用模型。</p>
      {!valid && (
        <p className="text-amber-200">请保留 1 至 12 条非空译句，每条只填一行，最多 4096 个字符。</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="min-h-10 rounded-lg bg-cyan-200 px-3 font-semibold text-zinc-950 disabled:opacity-40"
          disabled={recovery.blocked || !changed || !valid || (different && !confirmed)}
          onClick={() => onSave({ key: line.key, source: line.current, segments })}
        >
          另存为新译稿
        </button>
        <button
          type="button"
          className={button}
          onClick={() => {
            if (!changed || window.confirm('放弃尚未保存的译句吗？')) onCancel();
          }}
        >
          取消编辑
        </button>
      </div>
    </fieldset>
  );
}
