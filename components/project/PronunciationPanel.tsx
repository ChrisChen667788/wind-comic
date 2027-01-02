'use client';

import { useMemo, useState } from 'react';
import { DialectAudition } from './dialect-audition';
import type { ApprovedReading, ReadingDecision } from '@/lib/pronunciation';
import { MAX_READINGS, parseReadings, readingFor, type Reading } from '@/lib/pronunciation';

type Sheet = {
  approved?: ApprovedReading[];
  edit: boolean;
  revision: string;
  entries: Reading[];
  lines: { shotNumber: number; text: string }[];
};
const blank: Reading = { word: '', reading: '', region: '', example: '' };
const fields = [
  ['word', '字幕原词', '如 单县', 48],
  ['reading', '朗读写法', '如 善县', 64],
  ['region', '地区或版本', '选填，如 山东', 40],
  ['example', '例句', '选填，不发送给配音服务', 200],
] as const;
const button = 'rounded-lg border border-white/20 px-3 py-2 hover:bg-white/10 disabled:opacity-40';
export function PronunciationPanel({ projectId }: { projectId: string }) {
  return <Dictionary key={projectId} projectId={projectId} />;
}
function Dictionary({ projectId }: { projectId: string }) {
  const [sheet, setSheet] = useState<Sheet>();
  const [draft, setDraft] = useState<Reading[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [latest, setLatest] = useState<Sheet>();
  const changed = !!sheet && JSON.stringify(draft) !== JSON.stringify(sheet.entries);
  const entries = useMemo(() => parseReadings(draft), [draft]);
  const speak = useMemo(() => readingFor(entries ?? []), [entries]);
  const affected = useMemo(
    () =>
      sheet?.lines.flatMap(({ shotNumber, text }) => {
        const spoken = speak(text);
        return spoken === text ? [] : [{ shotNumber, text, spoken }];
      }) ?? [],
    [sheet, speak],
  );
  const path = '/api/projects/' + encodeURIComponent(projectId) + '/pronunciation';
  function useSheet(next: Sheet) {
    setSheet(next);
    setDraft(next.entries);
    setLatest(undefined);
    setExpanded(false);
    setError('');
  }
  // A revoked session may return HTML instead of JSON. Check before reading the body.
  function lostAccess(response: Response) {
    if (![401, 403, 404].includes(response.status)) return false;
    setSheet(undefined);
    setDraft([]);
    setLatest(undefined);
    setExpanded(false);
    setMessage('');
    setError('读取失败或权限已变化，已隐藏词典和对白。请确认项目权限后重新读取。');
    return true;
  }
  async function load() {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(path, { cache: 'no-store' });
      if (lostAccess(response)) return;
      const data = await response.json();
      if (!response.ok || !parseReadings(data?.entries) || !Array.isArray(data?.lines) || !data.revision)
        throw Error('无法重新读取，原有词条已保留。');
      if (changed && sheet) {
        // Keep the local reading for comparison, but do not keep an obsolete edit grant.
        if (!data.edit) setSheet({ ...sheet, edit: false, lines: data.lines });
        setLatest(data);
      } else useSheet(data);
    } catch {
      setError('读取失败，请重试。已保留当前内容。');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!sheet?.edit || !entries || busy || latest) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries, revision: sheet.revision }),
      });
      if (lostAccess(response)) return;
      const data = await response.json();
      if (!response.ok) {
        setError(data?.message || '未保存，请重试。');
        return;
      }
      if (!data?.revision || !parseReadings(data.entries)) throw Error();
      useSheet({ ...sheet, entries: data.entries, approved: data.approved ?? [], revision: data.revision });
      setMessage('已保存。下次配音生效，现有录音未更改。');
    } catch {
      setError('无法确认是否保存，请重新读取并核对。');
    } finally {
      setBusy(false);
    }
  }
  async function decide(decision: ReadingDecision) {
    if (!sheet?.edit || busy || changed || latest) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, revision: sheet.revision }),
      });
      if (lostAccess(response)) return;
      const v = await response.json();
      if (!response.ok || !v.revision || !parseReadings(v.entries) || !Array.isArray(v.approved)) {
        setError(v.message || '请重新读取词典。');
        return;
      }
      useSheet({ ...sheet, revision: v.revision, entries: v.entries, approved: v.approved });
      setMessage(
        decision.action === 'confirm'
          ? '读音已确认。原字幕和现有配音保持不变。'
          : '已解锁。现在可以修改读音。',
      );
    } catch {
      setError('未能核对保存结果，请重新读取。');
    } finally {
      setBusy(false);
    }
  }
  function update(rows: Reading[]) {
    setDraft(rows);
    setError('');
    setMessage('');
  }
  return (
    <details
      className="min-w-0 rounded-xl border border-white/10 p-3 text-xs leading-relaxed text-white/80"
      onToggle={(e) => {
        if (e.currentTarget.open && !sheet && !busy) void load();
      }}
    >
      <summary className="cursor-pointer font-medium text-teal-200">
        项目发音词典{sheet ? ' · ' + draft.length + ' 条' : ''}
        {changed ? ' · 未保存' : ''}
      </summary>
      <p className="mt-2 text-white/60">
        只改交给配音引擎的文字。用同音字或全称指定读法。地区仅作备注，一个项目内同一原词只保留一种读法。
      </p>
      <div className="my-2 flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={busy} onClick={load}>
          重新读取
        </button>
        {sheet && !sheet.edit && <span>只读</span>}
        <span role="status">{busy ? '处理中…' : message}</span>
      </div>
      {error && (
        <p role="alert" className="mb-2 text-amber-200">
          {error}
        </p>
      )}
      {latest && (
        <div className="mb-2 space-y-2 rounded-lg border border-amber-300/40 p-3">
          <p>已读取服务器版本。下方草稿仍保留。</p>
          <ul className="break-words">
            {latest.entries.map((r) => (
              <li key={r.word}>
                {r.word} → {r.reading} {r.region} {r.example}
              </li>
            ))}
          </ul>
          {!latest.entries.length && <p>服务器没有词条。</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => useSheet(latest)}>
              放弃草稿，载入新版
            </button>
            <button type="button" className={button} onClick={() => setLatest(undefined)}>
              保留草稿
            </button>
          </div>
        </div>
      )}
      {sheet && (
        <>
          {!!sheet.entries.length && (
            <DialectAudition
              key={sheet.revision}
              entries={sheet.entries}
              approved={sheet.approved ?? []}
              editable={sheet.edit}
              blocked={busy || changed || !!latest}
              onDecision={decide}
            />
          )}
          {!draft.length && <p className="py-2">暂无词条，配音沿用原文。</p>}
          <fieldset disabled={busy || !sheet.edit || !!latest} className="min-w-0 space-y-3">
            {draft.map((row, i) => (
              <fieldset
                className="grid min-w-0 grid-cols-1 gap-2 rounded-xl bg-black/20 p-3 sm:grid-cols-2"
                key={i}
              >
                <legend className="px-1 text-white/60">词条 {i + 1}</legend>
                {fields.map(([key, title, placeholder, maxLength]) => (
                  <label className="min-w-0" key={key}>
                    {title}
                    <input
                      className="mt-1 block w-full min-w-0 rounded-md border border-white/20 bg-black/25 px-2 py-2 text-sm text-white"
                      maxLength={maxLength}
                      value={row[key]}
                      disabled={key !== 'example' && sheet.approved?.some((x) => x.word === row.word)}
                      placeholder={placeholder}
                      onChange={(e) =>
                        update(draft.map((r, n) => (i === n ? { ...r, [key]: e.target.value } : r)))
                      }
                    />
                  </label>
                ))}
                {row.example && entries && (
                  <p className="break-words text-teal-100 sm:col-span-2">例句朗读 · {speak(row.example)}</p>
                )}
                {sheet.edit && (
                  <button
                    className="justify-self-start py-1 text-rose-200"
                    type="button"
                    disabled={sheet.approved?.some((x) => x.word === row.word)}
                    onClick={() => update(draft.filter((_, n) => n !== i))}
                  >
                    移除词条 {i + 1}
                  </button>
                )}
              </fieldset>
            ))}
            {sheet.edit && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={draft.length >= MAX_READINGS}
                  className={button}
                  onClick={() => update([...draft, blank])}
                >
                  添加词条
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={!changed}
                  onClick={() => update(sheet.entries)}
                >
                  撤销改动
                </button>
                <button
                  type="button"
                  className="rounded-lg bg-teal-200 px-3 py-2 font-medium text-black disabled:opacity-40"
                  disabled={!entries || !changed}
                  onClick={save}
                >
                  保存词典
                </button>
              </div>
            )}
          </fieldset>
          {!entries ? (
            <p className="mt-2 text-amber-200">
              补齐原词和朗读写法。原词不能重复，读法请用文字或数字，不支持语音标记。
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              <p className="font-medium">对白对照 · {affected.length} 镜变化</p>
              {!affected.length && <p className="text-white/60">当前主稿没有需替换的对白。</p>}
              {affected.slice(0, expanded ? affected.length : 5).map(({ shotNumber, text, spoken }, i) => (
                <div key={i} className="break-words border-l-2 border-teal-200/50 pl-2">
                  <p>第 {shotNumber} 镜 · 字幕原文</p>
                  <p className="text-white/70">{text}</p>
                  <p className="mt-1 text-teal-200">朗读稿</p>
                  <p>{spoken}</p>
                </div>
              ))}
              {affected.length > 5 && (
                <button type="button" className={button} onClick={() => setExpanded(!expanded)}>
                  {expanded ? '收起' : '查看全部变化'}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </details>
  );
}
