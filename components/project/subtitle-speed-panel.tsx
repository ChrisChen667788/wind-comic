'use client';
import { useMemo, useState } from 'react';
import {
  auditSubtitleSpeed,
  readingProfiles,
  type ReadingLanguage,
  type SpeedCue,
} from '@/lib/subtitle-speed';

export function SubtitleSpeedPanel({
  cues,
  onLocate,
}: {
  cues: readonly SpeedCue[];
  onLocate: (id: string) => void;
}) {
  const [language, select] = useState<ReadingLanguage>('zh');
  const [value, edit] = useState(String(readingProfiles.zh.limit));
  const [all, show] = useState(false);
  const [open, expand] = useState(false);
  const limit = Number(value);
  const valid = Number.isFinite(limit) && limit >= 1 && limit <= 100;
  const available = typeof Intl.Segmenter === 'function';
  const rows = useMemo(
    () => (open && available && valid ? auditSubtitleSpeed(cues, language, limit) : []),
    [open, cues, language, limit, available, valid],
  );
  const flagged = rows.filter((r) => r.over || r.rate === null);
  const shown = all ? rows : flagged;
  if (!cues.length) return null;
  return (
    <details
      className="mt-3 min-w-0 rounded-xl border border-white/10 bg-white/[.025] p-3 text-xs text-white/80"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium text-white">字幕读速检查</summary>
      {!available ? (
        <p role="alert">浏览器不支持按字符组合计数。请使用支持 Intl.Segmenter 的浏览器。</p>
      ) : (
        <>
          <p className="my-2 leading-5 text-white/65">
            选择当前字幕的语言和每秒字数上限。检查时间线上的对白和旁白，跳过静音与空白段。
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-28 flex-1">
              字幕语言
              <select
                className="mt-1 block min-h-10 w-full min-w-28 rounded-lg border border-white/15 bg-zinc-900 px-2"
                value={language}
                onChange={(e) => {
                  const lang = e.target.value as ReadingLanguage;
                  select(lang);
                  edit(String(readingProfiles[lang].limit));
                }}
              >
                {(Object.keys(readingProfiles) as ReadingLanguage[]).map((k) => (
                  <option key={k} value={k}>
                    {readingProfiles[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              每秒字数上限
              <input
                className="mt-1 block min-h-10 w-28 rounded-lg border border-white/15 bg-zinc-900 px-2"
                type="number"
                min={1}
                max={100}
                step="any"
                value={value}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="min-h-10 rounded-lg border border-white/15 px-3"
              onClick={() => edit(String(readingProfiles[language].limit))}
            >
              恢复参考值
            </button>
          </div>
          <p className="my-2 text-white/60">
            标点和空格计入，换行略过。
            {readingProfiles[language].half ? '半角英数和标点按半字估算。' : '组合字符按一字估算。'}
            仅供剪辑参考。
          </p>
          {!valid ? (
            <p role="alert">请输入 1 至 100 之间的上限。</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p role="status">
                  检查 {rows.length} 段 · 超速 {flagged.filter((r) => r.over).length} · 时间异常{' '}
                  {flagged.filter((r) => r.rate === null).length}
                </p>
                <button
                  type="button"
                  aria-pressed={all}
                  className="min-h-9 px-2 text-cyan-200"
                  onClick={() => show(!all)}
                >
                  {all ? '只看问题' : '查看全部'}
                </button>
              </div>
              <ol aria-label="字幕读速结果" className="mt-2 max-h-80 space-y-2 overflow-auto">
                {shown.map((row) => (
                  <li key={row.id} className="rounded-lg bg-white/5 p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={row.over || row.rate === null ? 'text-amber-200' : 'text-emerald-200'}>
                        {row.rate === null
                          ? '时间异常'
                          : (row.over ? '超速' : '正常') +
                            ' · ' +
                            (Math.ceil(row.rate * 100 - 1e-9) / 100).toFixed(2) +
                            ' 字/秒'}
                      </span>
                      <button
                        type="button"
                        className="min-h-9 rounded-lg border border-white/15 px-3"
                        onClick={() => onLocate(row.id)}
                      >
                        定位第 {row.index + 1} 段
                      </button>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-white [overflow-wrap:anywhere]">
                      {row.label}
                    </p>
                    <p className="mt-1 text-white/65">
                      {row.units} 字
                      {row.rate !== null
                        ? ' · ' +
                          row.startSec.toFixed(3) +
                          ' 秒起 · 持续 ' +
                          row.durationSec.toFixed(3) +
                          ' 秒'
                        : ''}
                      {row.over ? ' · 建议至少 ' + row.minimum.toFixed(3) + ' 秒' : ''}
                    </p>
                  </li>
                ))}
              </ol>
              {!shown.length && (
                <p className="mt-2 text-white/65">
                  {rows.length ? '当前上限下未发现过快字幕。' : '没有启用的字幕段。'}
                </p>
              )}
            </>
          )}
        </>
      )}
    </details>
  );
}
