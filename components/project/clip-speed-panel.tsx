'use client';
import { useState } from 'react';
import { frameTime, speeds, speedSchedule, type SpeedSnapshot, type SpeedPlan } from '@/lib/clip-speed';
import type { TrimInfo } from '@/lib/clip-trim';

const button =
  'min-h-10 rounded-lg border border-white/20 px-3 text-xs hover:bg-white/10 disabled:text-white/40';
const input = 'min-h-10 w-full min-w-0 rounded-lg border border-white/20 bg-zinc-900 px-2 text-sm text-white';
export function ClipSpeedPanel({
  info,
  initial,
  act,
}: {
  info: TrimInfo;
  initial: SpeedSnapshot;
  act: (
    action: 'speed-save' | 'speed-export',
    settings: { speedRevision: string; plan?: SpeedPlan },
  ) => Promise<SpeedSnapshot | void>;
}) {
  const base: SpeedPlan = { points: [{ frame: 0, speed: 1 }], audio: info.sound ? 'follow' : 'mute' };
  const [saved, setSaved] = useState(initial);
  const [edit, change] = useState<SpeedPlan>(initial.plan ?? base);
  const [message, say] = useState('');
  const dirty = !saved.plan || JSON.stringify(saved.plan) !== JSON.stringify(edit);
  const result = speedSchedule(edit, info);
  const seconds = (f: number) => frameTime(f, info.rate).toFixed(3);
  function set(plan: SpeedPlan) {
    change(plan);
    say('');
  }
  const setPoint = (i: number, patch: Partial<SpeedPlan['points'][number]>) =>
    set({ ...edit, points: edit.points.map((p, n) => (n === i ? { ...p, ...patch } : p)) });
  const gaps = edit.points
    .map((p, i) => ({ i, from: p.frame, length: (edit.points[i + 1]?.frame ?? info.frames) - p.frame }))
    .filter((g) => g.length >= 8)
    .sort((a, b) => b.length - a.length);
  function add() {
    if (!gaps[0] || edit.points.length >= 12) return;
    const { i, from, length } = gaps[0],
      points = edit.points.slice();
    points.splice(i + 1, 0, { frame: from + Math.floor(length / 2), speed: points[i].speed });
    set({ ...edit, points });
  }
  async function save() {
    const data = await act('speed-save', { speedRevision: saved.revision, plan: edit });
    if (data?.plan) {
      setSaved(data);
      change(data.plan);
      say('已保存到当前镜头。');
    }
  }
  return (
    <details className="min-w-0 space-y-3 rounded-lg border border-white/15 p-3">
      <summary className="cursor-pointer font-semibold text-white">镜内变速 · 完整原片</summary>
      <p>按原片帧号分段，速度持续到下一点。单独下载变速副本，不改动上面的修剪范围和项目成片。</p>
      {saved.changed && <p className="text-amber-200">原片已替换，旧速度点没有套用。保存将取代旧设置。</p>}
      {result ? (
        <div className="space-y-2">
          <div aria-hidden="true" className="flex h-9 overflow-hidden rounded bg-black/40">
            {result.steps.map((s, i) => (
              <div
                key={i}
                className="grid min-w-0 place-items-center overflow-hidden whitespace-nowrap border-r border-black/30 font-medium text-black"
                style={{
                  width: ((s.to - s.from) / result.frames) * 100 + '%',
                  background: s.speed === 1 ? '#bac7db' : s.speed < 1 ? '#86e6d5' : '#efc780',
                }}
              >
                {(s.to - s.from) / result.frames > 0.2 ? s.speed + '×' : ''}
              </div>
            ))}
          </div>
          <p className="text-cyan-200" role="status">
            {info.frames} → {result.frames} 帧 · {seconds(info.frames)} → {seconds(result.frames)} 秒
          </p>
        </div>
      ) : (
        <p role="alert" className="text-amber-200">
          请按升序输入帧号，每段至少 4 帧，输出最长 120 秒。
        </p>
      )}
      <div className="space-y-2">
        {edit.points.map((p, i) => (
          <div className="min-w-0" key={i}>
            <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
              <label className="min-w-0">
                起始帧 {i + 1}
                <input
                  type="number"
                  className={input}
                  min={0}
                  max={info.frames - 1}
                  disabled={i === 0}
                  value={Number.isFinite(p.frame) ? p.frame : ''}
                  onChange={(e) => setPoint(i, { frame: e.target.valueAsNumber })}
                />
              </label>
              <label className="min-w-0">
                倍速 {i + 1}
                <select
                  className={input}
                  value={p.speed}
                  onChange={(e) => setPoint(i, { speed: Number(e.target.value) })}
                >
                  {speeds.map((v) => (
                    <option key={v} value={v}>
                      {v}×
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={button}
                aria-label={'移除速度点 ' + (i + 1)}
                disabled={!i}
                onClick={() => set({ ...edit, points: edit.points.filter((_, n) => n !== i) })}
              >
                移除
              </button>
            </div>
            {result && (
              <p className="mt-1 text-white/65">
                原片 {p.frame}–{result.steps[i].end - 1} 帧 · 输出 {result.steps[i].from}–
                {result.steps[i].to - 1} 帧
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          disabled={!gaps.length || edit.points.length >= 12}
          onClick={add}
        >
          增加速度点
        </button>
        <button type="button" className={button} onClick={() => set(base)}>
          恢复原速
        </button>
        {saved.plan && dirty && (
          <button type="button" className={button} onClick={() => set(saved.plan!)}>
            撤回未保存修改
          </button>
        )}
      </div>
      <label className="block">
        变速声音
        <select
          className={input}
          value={edit.audio}
          disabled={!info.sound}
          onChange={(e) => set({ ...edit, audio: e.target.value === 'follow' ? 'follow' : 'mute' })}
        >
          {info.sound && <option value="follow">原声随速度改变音高</option>}
          <option value="mute">{info.sound ? '移除声音' : '原片无声音'}</option>
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!result || !dirty} onClick={save}>
          保存变速
        </button>
        <button
          type="button"
          className={button + ' text-cyan-200'}
          disabled={!result || dirty}
          onClick={() => act('speed-export', { speedRevision: saved.revision })}
        >
          下载变速副本
        </button>
      </div>
      <p role="status">{message || (dirty ? '修改尚未保存。' : '当前镜头的速度设置已保存。')}</p>
    </details>
  );
}
