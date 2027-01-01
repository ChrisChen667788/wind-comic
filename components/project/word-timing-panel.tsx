'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { SpeedCue } from '@/lib/subtitle-speed';
import {
  inspectWords,
  moveWord,
  parseTimingFile,
  timingJson,
  timingTemplate,
  matchesTimeline,
  type TimedSentence,
} from '@/lib/word-timing';

const field = 'mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-white/15 bg-zinc-900 px-2';
const button =
  'min-h-10 rounded-lg border border-white/15 px-3 text-white/85 hover:bg-white/5 disabled:opacity-40';

function WordEditor({
  cue,
  change,
  locate,
  audio,
}: {
  cue: TimedSentence;
  change: (line: TimedSentence) => void;
  locate: () => void;
  audio: HTMLAudioElement | null;
}) {
  const [index, select] = useState(0);
  const [message, note] = useState('');
  const drag = useRef<{
    x: number;
    span: number;
    original: TimedSentence;
    index: number;
    pointer: number;
  } | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const selected = cue.words[index];
  const { mismatch, notes } = inspectWords(cue);
  const duration = cue.endMs - cue.startMs;
  const [text, word] = useState('');
  const [start, from] = useState(String(cue.startMs));
  const [end, to] = useState('');
  const stopAt = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!audio) return;
    let frame = 0;
    const stopIfDue = () => {
      if (stopAt.current === undefined || audio.currentTime * 1000 < stopAt.current) return;
      const end = stopAt.current / 1000;
      stopAt.current = undefined;
      audio.pause();
      // Pause timestamps can differ by one render tick. Leave the cursor on the authored boundary.
      audio.currentTime = end;
    };
    const check = () => {
      stopIfDue();
      if (stopAt.current !== undefined) frame = requestAnimationFrame(check);
    };
    const play = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    };
    const reset = () => {
      cancelAnimationFrame(frame);
      stopAt.current = undefined;
    };
    const onVisibility = () => {
      if (document.hidden && stopAt.current !== undefined) audio.pause();
    };
    document.addEventListener('visibilitychange', onVisibility);
    audio.addEventListener('timeupdate', stopIfDue);
    audio.addEventListener('playing', play);
    audio.addEventListener('pause', reset);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      audio.removeEventListener('timeupdate', stopIfDue);
      audio.removeEventListener('playing', play);
      audio.removeEventListener('pause', reset);
      if (stopAt.current !== undefined) audio.pause();
      reset();
    };
  }, [audio]);
  function sample() {
    if (!audio || !selected) return;
    if (!Number.isFinite(audio.duration) || audio.duration * 1000 < selected.endMs) {
      note('请核对音频是否已加载，时长需覆盖这个词。');
      return;
    }
    if (!audio.paused) {
      audio.pause();
      note('已暂停。再次点击可试听当前词。');
      return;
    }
    note('');
    audio.currentTime = selected.startMs / 1000;
    stopAt.current = selected.endMs;
    void audio.play().catch(() => {
      stopAt.current = undefined;
      note('不能播放音频，请检查文件格式。');
    });
  }
  const shift = (kind: 'start' | 'end' | 'move', ms: number) => change(moveWord(cue, index, ms, kind));
  function add(replace: boolean) {
    const a = Number(start),
      b = Number(end);
    if (
      !text.trim() ||
      !start ||
      !end ||
      ![a, b].every(Number.isSafeInteger) ||
      a < cue.startMs ||
      a >= b ||
      b > cue.endMs
    ) {
      note('填写词语和原句内的起止毫秒数，结束须晚于开始。');
      return;
    }
    const words = cue.words.slice();
    const next = replace ? index : words.length;
    words[next] = { text, startMs: a, endMs: b };
    change({ ...cue, words });
    select(next);
    from(end);
    word('');
    to('');
    note('');
  }
  if (duration < 1 || !Number.isSafeInteger(duration) || cue.startMs < 0)
    return <p role="alert">请先修正原句时间。</p>;
  return (
    <>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <span>
          {cue.startMs}–{cue.endMs} ms · {cue.words.length} 个词
        </span>
        <button type="button" className={button} onClick={locate}>
          定位整句
        </button>
      </div>
      <p className="whitespace-pre-wrap rounded-lg bg-white/5 p-2 leading-5 [overflow-wrap:anywhere]">
        {cue.text}
      </p>
      {mismatch && (
        <p role="alert" className="mt-2 text-amber-200">
          词序或文字与原句不一致，请核对标点和遗漏的词。
        </p>
      )}
      {selected ? (
        <>
          <div className="mt-3 overflow-x-auto rounded bg-black/30">
            <div
              ref={track}
              className="relative h-16 min-w-72"
              style={{ width: Math.min(6000, Math.max(288, duration / 10)) + 'px', minWidth: '100%' }}
            >
              {cue.words.map((w, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={'第 ' + (i + 1) + ' 个词 ' + w.text}
                  aria-pressed={i === index}
                  className="absolute top-2 h-12 touch-none cursor-grab overflow-hidden rounded border border-cyan-100/40 bg-cyan-900 text-white aria-pressed:z-10 aria-pressed:border-amber-100 aria-pressed:bg-amber-800"
                  style={{
                    left: ((w.startMs - cue.startMs) / duration) * 100 + '%',
                    width: ((w.endMs - w.startMs) / duration) * 100 + '%',
                  }}
                  onClick={() => select(i)}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    select(i);
                    drag.current = {
                      x: e.clientX,
                      span: track.current!.getBoundingClientRect().width,
                      original: cue,
                      index: i,
                      pointer: e.pointerId,
                    };
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (!d || d.pointer !== e.pointerId || !d.span) return;
                    change(moveWord(d.original, d.index, ((e.clientX - d.x) * duration) / d.span, 'move'));
                  }}
                  onPointerUp={() => {
                    drag.current = null;
                  }}
                  onPointerCancel={() => {
                    if (drag.current) change(drag.current.original);
                    drag.current = null;
                  }}
                  onLostPointerCapture={() => {
                    drag.current = null;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.preventDefault();
                      select(i);
                      change(
                        moveWord(cue, i, (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 100 : 10), 'move'),
                      );
                    }
                  }}
                >
                  {w.text}
                </button>
              ))}
            </div>
          </div>
          <p className="my-1 text-white/60">拖动只平移当前词。方向键微调 10 ms，按住 Shift 调整 100 ms。</p>
          <label className="block">
            当前词
            <select className={field} value={index} onChange={(e) => select(Number(e.target.value))}>
              {cue.words.map((w, i) => (
                <option key={i} value={i}>
                  {i + 1} · {w.text} · {w.startMs}–{w.endMs} ms
                </option>
              ))}
            </select>
          </label>
          {(['start', 'end'] as const).map((handle) => (
            <label className="mt-2 block" key={handle}>
              {handle === 'start' ? '词开始' : '词结束'}{' '}
              {handle === 'start' ? selected.startMs : selected.endMs} ms
              <input
                className="block h-8 w-full accent-cyan-300"
                type="range"
                step={1}
                min={handle === 'start' ? cue.startMs : selected.startMs + 1}
                max={handle === 'end' ? cue.endMs : selected.endMs - 1}
                value={handle === 'start' ? selected.startMs : selected.endMs}
                onChange={(e) =>
                  shift(
                    handle,
                    Number(e.target.value) - (handle === 'start' ? selected.startMs : selected.endMs),
                  )
                }
              />
            </label>
          ))}
          <div className="my-2 flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => shift('move', -1)}>
              提前 1 ms
            </button>
            <button type="button" className={button} onClick={() => shift('move', 1)}>
              延后 1 ms
            </button>
            {audio && (
              <button type="button" className={button} onClick={sample}>
                试听当前词
              </button>
            )}
            <button
              type="button"
              className={button}
              onClick={() => {
                change({ ...cue, words: cue.words.filter((_, i) => i !== index) });
                select(Math.max(0, index - 1));
              }}
            >
              移除当前词
            </button>
          </div>
          <ul aria-label="词时间检查" className="max-h-36 overflow-auto">
            {notes.map(
              (issues, i) =>
                issues.length > 0 && (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => select(i)}
                      className="min-h-8 text-left text-amber-200 [overflow-wrap:anywhere]"
                    >
                      {i + 1} · {cue.words[i].text} · {issues.join('、')}
                    </button>
                  </li>
                ),
            )}
          </ul>
        </>
      ) : (
        <p className="my-3 text-white/65">本句没有词级时间。可导入时间文件，或对照录音逐词标记。</p>
      )}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="col-span-2">
          词语（含标点）
          <input className={field} value={text} maxLength={300} onChange={(e) => word(e.target.value)} />
        </label>
        <label>
          起点 ms
          <input
            className={field}
            type="number"
            min={cue.startMs}
            max={cue.endMs - 1}
            value={start}
            onChange={(e) => from(e.target.value)}
          />
        </label>
        <label>
          终点 ms
          <input
            className={field}
            type="number"
            min={cue.startMs + 1}
            max={cue.endMs}
            value={end}
            onChange={(e) => to(e.target.value)}
          />
        </label>
        {audio && (
          <>
            <button
              type="button"
              className={button}
              onClick={() => from(String(Math.round(audio.currentTime * 1000)))}
            >
              取播放起点
            </button>
            <button
              type="button"
              className={button}
              onClick={() => to(String(Math.round(audio.currentTime * 1000)))}
            >
              取播放终点
            </button>
          </>
        )}
      </div>
      <button
        type="button"
        className={button + ' mt-2'}
        onClick={() => add(false)}
        disabled={cue.words.length >= 500}
      >
        追加词区间
      </button>
      {selected && (
        <>
          <button
            type="button"
            className={button + ' mt-2'}
            onClick={() => {
              word(selected.text);
              from(String(selected.startMs));
              to(String(selected.endMs));
            }}
          >
            填入当前词
          </button>
          <button type="button" className={button + ' mt-2'} onClick={() => add(true)}>
            更新当前词
          </button>
        </>
      )}
      {message && (
        <p role="alert" className="mt-2 text-amber-200">
          {message}
        </p>
      )}
    </>
  );
}

export function WordTimingPanel({
  cues,
  onLocate,
}: {
  cues: readonly SpeedCue[];
  onLocate: (id: string) => void;
}) {
  const [open, expand] = useState(false);
  const [draft, save] = useState<TimedSentence[]>();
  const [source, load] = useState<string>();
  const [audio, bindAudio] = useState<HTMLAudioElement | null>(null);
  const [index, choose] = useState(0);
  const [file, stage] = useState<TimedSentence[]>();
  const [warning, warn] = useState('');
  const [version, bump] = useState(0);
  const [reading, wait] = useState(false);
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source);
    },
    [source],
  );
  const current = useMemo(() => (open ? timingTemplate(cues) : []), [open, cues]);
  if (!draft && !cues.length) return null;
  const lines = draft ?? current;
  const dirty = !!draft && !matchesTimeline(draft, current);
  const selected = lines[index] ?? lines[0];
  const checks = useMemo(
    () => (open ? lines.map((c) => c.words.length > 0 && !inspectWords(c).blocked) : []),
    [open, lines],
  );
  const ready = checks.filter(Boolean).length;
  async function read(f: File) {
    wait(true);
    warn('');
    stage(undefined);
    try {
      if (f.size > 8 * 1024 * 1024) throw new Error('文件过大，请选择 8 MB 以内的 JSON 文件。');
      stage(parseTimingFile(await f.text(), lines));
    } catch (e) {
      warn(e instanceof Error ? e.message : '无法打开文件。');
    } finally {
      wait(false);
    }
  }
  function reset(next?: TimedSentence[]) {
    choose(0);
    save(next);
    stage(undefined);
    bump((v) => v + 1);
    warn('');
  }
  function download(data: TimedSentence[], name: string) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([timingJson(data)], { type: 'application/json' }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return (
    <details
      className="mt-3 min-w-0 rounded-xl border border-white/10 bg-white/[.025] p-3 text-xs text-white/80"
      onToggle={(e) => {
        expand(e.currentTarget.open);
        if (!e.currentTarget.open) audio?.pause();
      }}
    >
      <summary className="cursor-pointer font-medium text-white">词级时间修订</summary>
      {open && (
        <>
          <p className="my-2 leading-5 text-white/65">
            使用相对全片起点的毫秒数。仅在此页核对，不上传录音、不改项目。离开前请下载修订文件，空隙可能是停顿。
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className={button}
              type="button"
              onClick={() => download(current, 'word-template.json')}
              disabled={!current.length}
            >
              下载空白模板
            </button>
            <label className={button + ' inline-flex cursor-pointer items-center focus-within:ring-2'}>
              导入词时间
              <input
                className="sr-only"
                type="file"
                accept=".json"
                disabled={dirty || reading || !!file}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void read(f);
                }}
              />
            </label>
            <button
              className={button}
              type="button"
              onClick={() => download(lines, 'word-draft.json')}
              disabled={!draft}
            >
              下载草稿
            </button>
            <button
              className={button}
              type="button"
              disabled={dirty || !ready || ready !== lines.length || reading || !!file}
              onClick={() => download(lines, 'word-times.json')}
            >
              下载修订文件
            </button>
          </div>
          {file && (
            <div className="my-2 rounded-lg bg-amber-100/10 p-2">
              <p className="mb-2">
                应用后共有 {file.reduce((n, c) => n + c.words.length, 0)}{' '}
                个词。文件中的字幕行将替换本页对应草稿。
              </p>
              <button
                type="button"
                className={button}
                disabled={!matchesTimeline(file, current)}
                onClick={() => reset(file)}
              >
                确认应用
              </button>
              <button type="button" className={button} onClick={() => stage(undefined)}>
                取消导入
              </button>
            </div>
          )}
          {warning && (
            <p role="alert" className="mt-2 text-amber-200">
              {warning}
            </p>
          )}
          {dirty && (
            <div role="alert" className="mt-2 text-amber-200">
              时间线已变化。请下载旧稿，再重新读取当前字幕。
              <button
                type="button"
                className={button}
                onClick={() => {
                  if (window.confirm('将丢弃本页修订，确定已保存草稿？')) reset();
                }}
              >
                放弃旧稿并重读
              </button>
            </div>
          )}
          <label className={button + ' mt-3 inline-flex cursor-pointer items-center focus-within:ring-2'}>
            本机全片录音（可选）{source ? ' · 更换' : ''}
            <input
              type="file"
              className="sr-only"
              accept="audio/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) load(URL.createObjectURL(f));
              }}
            />
          </label>
          <audio ref={bindAudio} className="my-2 w-full" controls src={source} hidden={!source} />
          <p role="status" className="my-2">
            格式通过 {ready} / {lines.length} 句 · 仅核对文字和时间关系，需听音确认
          </p>
          {selected ? (
            <fieldset className="min-w-0" disabled={dirty || !!file || reading}>
              <label>
                核对字幕
                <select
                  className={field}
                  value={selected.id}
                  onChange={(e) => choose(e.target.selectedIndex)}
                >
                  {lines.map((c, i) => (
                    <option key={c.id} value={c.id}>
                      {i + 1} · {c.words.length === 0 ? '未标记' : checks[i] ? '格式通过' : '待修订'} ·{' '}
                      {c.text.slice(0, 38)}
                    </option>
                  ))}
                </select>
              </label>
              <WordEditor
                key={JSON.stringify([version, selected.id])}
                audio={source ? audio : null}
                cue={selected}
                locate={() => onLocate(selected.id)}
                change={(next) => save(lines.map((c) => (c.id === next.id ? next : c)))}
              />
            </fieldset>
          ) : (
            <p>当前时间线没有启用的字幕。</p>
          )}
        </>
      )}
    </details>
  );
}
