'use client';

import { useState } from 'react';
import {
  numberedCaptions,
  renderTextFile,
  previewTextFile,
  checkSelection,
  type CaptionChange,
  type TextFormat,
  type CaptionPreview,
} from '@/lib/caption-files';
import type { SpeedCue } from '@/lib/subtitle-speed';

const button = 'min-h-10 rounded-lg border border-white/15 px-3 hover:bg-white/5 disabled:opacity-40';

export function CaptionFilePanel({
  cues,
  total,
  canEdit,
  blocked,
  apply,
}: {
  cues: readonly SpeedCue[];
  total: number;
  canEdit: boolean;
  blocked: boolean;
  apply: (changes: CaptionChange[]) => boolean;
}) {
  const [file, show] = useState<{ signature: string; preview: CaptionPreview }>();
  const [numbers, choose] = useState<number[]>([]);
  const [reading, setReading] = useState(false);
  const [notice, tell] = useState('');
  const [error, warn] = useState('');
  const originals = numberedCaptions(cues);
  if (!originals.length && !file) return null;
  const signature = JSON.stringify([total, originals]);
  const preview = file?.preview;
  const stale = file && file.signature !== signature;
  const changed = preview?.rows.filter((r) => r.changed) ?? [];
  const selection = new Set(numbers);
  const selected = changed.filter((r) => selection.has(r.number));
  const conflicts = checkSelection(originals, selected);
  const prevent = blocked || stale || !!preview?.errors.length || !canEdit;
  function close() {
    show(undefined);
    choose([]);
    warn('');
    tell('');
  }
  function download(format: TextFormat) {
    warn('');
    tell('');
    try {
      const content = renderTextFile(originals, format);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob([content], { type: format === 'srt' ? 'application/x-subrip' : 'text/vtt' }),
      );
      link.download = 'dialogue.' + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (e) {
      warn(e instanceof Error ? e.message : '无法导出当前字幕。');
    }
  }
  async function read(input: File) {
    close();
    setReading(true);
    try {
      if (input.size > 4 * 1024 * 1024) throw Error('请选择 4 MB 以内的字幕。');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer());
      show({ signature, preview: previewTextFile(text, originals, Math.round(total * 1000)) });
    } catch (e) {
      warn(
        e instanceof TypeError
          ? '无法按 UTF-8 读取，请转换编码后重试。'
          : e instanceof Error
            ? e.message
            : '无法解析文件。',
      );
    } finally {
      setReading(false);
    }
  }
  function stage() {
    if (prevent || conflicts.length || !selected.length || reading) return;
    if (!apply(selected)) {
      warn('其他协作者正在编辑所选字幕，请稍后重新核对。');
      return;
    }
    close();
    tell('已暂存 ' + selected.length + ' 条。请检查时间线，可撤销或点击保存。');
  }
  return (
    <details className="mt-3 min-w-0 rounded-xl border border-white/10 bg-white/[.025] p-3 text-xs text-white/80">
      <summary className="cursor-pointer font-medium text-white">对白字幕文件 · SRT / VTT</summary>
      <p className="my-2 leading-5 text-white/65">
        导出启用的对白，保留换行和毫秒时间。跳过静音、空白和独立解说。导入时按字幕编号匹配，无编号时按唯一起点匹配。请逐行核对。
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => download('srt')}>
          下载 SRT
        </button>
        <button type="button" className={button} onClick={() => download('vtt')}>
          下载 VTT
        </button>
        {canEdit && (
          <label className={button + ' inline-flex items-center cursor-pointer focus-within:ring-2'}>
            预览字幕文件
            <input
              type="file"
              className="sr-only"
              accept=".srt,.vtt"
              disabled={reading}
              onChange={(e) => {
                const input = e.target.files?.[0];
                e.target.value = '';
                if (input) void read(input);
              }}
            />
          </label>
        )}
      </div>
      {error && (
        <p role="alert" className="my-2 text-amber-200">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="my-2 text-teal-200">
          {notice}
        </p>
      )}
      {preview && (
        <>
          <p className="my-2" role="status">
            {preview.format.toUpperCase()} · 有变化 {changed.length} 条 · 缺少 {preview.missing.length} 条 ·
            错误 {preview.errors.length} 处
          </p>
          {preview.missing.length > 0 && (
            <p className="mb-2 leading-5 text-amber-200 [overflow-wrap:anywhere]">
              未匹配编号 {preview.missing.slice(0, 50).join('、')}
              {preview.missing.length > 50 ? '…' : ''}，保留原句。
            </p>
          )}
          {preview.errors.length > 0 && (
            <ul role="alert" className="mb-2 leading-5 text-amber-200">
              {preview.errors.slice(0, 8).map((msg) => (
                <li key={msg}>{msg}</li>
              ))}
            </ul>
          )}
          {stale ? (
            <p role="alert">时间线已变化，请重新选择文件核对。</p>
          ) : (
            blocked && <p role="alert">请先保存时间线上的其他改动，再核对导入内容。</p>
          )}
          <ol aria-label="待选字幕" className="my-2 max-h-80 space-y-2 overflow-auto">
            {changed.map((row) => (
              <li key={row.id}>
                <label className="block cursor-pointer space-y-1 rounded-lg border border-white/10 p-2">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!!prevent}
                      checked={selection.has(row.number)}
                      onChange={(e) =>
                        choose(
                          e.target.checked
                            ? [...numbers, row.number]
                            : numbers.filter((i) => i !== row.number),
                        )
                      }
                    />
                    第 {row.number} 条
                  </span>
                  <span className="block whitespace-pre-wrap leading-5 text-white/60 [overflow-wrap:anywhere]">
                    原句 {row.original.startMs}–{row.original.endMs} ms · {row.original.label}
                  </span>
                  <span className="block whitespace-pre-wrap leading-5 text-teal-200 [overflow-wrap:anywhere]">
                    文件 {row.startMs}–{row.endMs} ms · {row.label}
                  </span>
                </label>
              </li>
            ))}
          </ol>
          {conflicts.length > 0 && (
            <p role="alert" className="my-2 text-amber-200 [overflow-wrap:anywhere]">
              编号 {conflicts.slice(0, 30).join('、')} 出现重叠或倒序，请调整选择或文件。
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={button}
              disabled={!!prevent || !changed.length}
              onClick={() => choose(numbers.length === changed.length ? [] : changed.map((c) => c.number))}
            >
              {changed.length && numbers.length === changed.length ? '取消全选' : '全选改动'}
            </button>
            <button
              type="button"
              className={button + ' text-cyan-200'}
              disabled={!!prevent || !selected.length || !!conflicts.length}
              onClick={stage}
            >
              暂存所选 {selected.length} 条
            </button>
            <button type="button" className={button} onClick={close}>
              放弃预览
            </button>
          </div>
        </>
      )}
    </details>
  );
}
