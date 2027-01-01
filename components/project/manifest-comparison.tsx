'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  compareManifests,
  ManifestProblem,
  readManifest,
  type DiffFlag,
  type DiffRow,
  type ManifestReport,
} from '@/lib/manifest-diff';
import type { ManifestRow, ProjectManifest } from '@/lib/portable-manifest';

const names: Record<ManifestRow['kind'], string> = {
  storyboard: '分镜',
  'storyboard-sketch': '草图',
  video: '镜头视频',
  final_video: '成片',
  script: '剧本',
  timeline: '时间线',
  character: '角色',
  scene: '场景',
  prop: '道具',
  audio: '音频',
  'shot-audio': '逐镜配音',
  voice: '配音',
  music: '音乐',
  sfx: '音效',
  subtitle: '字幕',
  cover: '封面',
  styleBible: '风格',
  plan: '计划',
  other: '其他素材',
};
const labels: Record<DiffFlag, string> = {
  added: '新增',
  removed: '移除',
  changed: '文件内容变化',
  moved: '镜号调整',
  retyped: '类别调整',
  references: '引用数变化',
  order: '文件顺序调整',
  availability: '可用状态变化',
  unknown: '缺少完整摘要',
  same: '文件相同',
  noFiles: '无文件引用',
};
type Selected = { name: string; manifest: ProjectManifest } | { problem: string } | { loading: true };
function describe(entry: DiffRow['before']) {
  if (!entry) return '无';
  return [
    names[entry.kind],
    entry.shot === null ? '' : '镜头 ' + entry.shot,
    '第 ' + entry.row + ' 条',
    entry.files ? entry.verified + '/' + entry.files + ' 个有摘要' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function save(report: ManifestReport) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'wind-comic-diff.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const pageSize = 25;
const important = (r: DiffRow) => r.flags.some((f) => f !== 'same' && f !== 'noFiles');

function Results({ report }: { report: ManifestReport }) {
  const uiText = useWorkbenchText();
  const [filter, setFilter] = useState('attention');
  const [shown, setShown] = useState(pageSize);
  const { captions, counts, rows } = report;
  const items = useMemo(
    () =>
      rows.filter(
        (r) =>
          filter === 'all' || (filter === 'attention' ? important(r) : r.flags.some((f) => f === filter)),
      ),
    [filter, rows],
  );
  return (
    <>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(['added', 'removed', 'changed', 'unknown'] as const).map((f) => (
          <div key={f} className="rounded-lg border border-white/10 px-3 py-2">
            <div className="text-xs text-neutral-300">{labels[f]}</div>
            <strong className="text-xl tabular-nums">{counts[f]}</strong>
          </div>
        ))}
      </div>
      <div className="my-3 space-y-1 text-sm leading-relaxed" role="status">
        <p>
          {uiText("文件相同")} {counts.same} {uiText("条 · 无文件引用")} {counts.noFiles} {uiText("条")}
        </p>
        {captions ? (
          <p className="text-amber-200">
            {uiText("时间线字幕")} {captions.before} → {captions.after} {uiText("段 ·")}{' '}
            {captions.textChanged ? uiText("文字有变化") : uiText("文字相同")} ·{' '}
            {captions.timingChanged ? uiText("时间或静音有变化") : uiText("时间和静音相同")}
          </p>
        ) : (
          <p className="text-amber-200">{uiText("字幕无法核对。请使用两份含时间线摘要的 v2 清单。")}</p>
        )}
        {report.legacy && <p className="text-amber-200">{uiText("旧清单缺少项目标记，请自行确认来源一致。")}</p>}
        <p className="text-xs text-neutral-400">
          {uiText("按素材条目计数，同一条可能有多种变化。只比较文件摘要，无法判断生成次数或费用。")}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          aria-label={uiText("筛选变化")}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setShown(pageSize);
          }}
          className="rounded-md border border-white/20 bg-neutral-800 p-2 text-sm"
        >
          <option value="attention">{uiText("变化和待核对")}</option>
          <option value="all">{uiText("全部条目")}</option>
          {(Object.keys(labels) as DiffFlag[])
            .filter((k) => counts[k] > 0)
            .map((k) => (
              <option key={k} value={k}>
                {labels[k]} · {counts[k]}
              </option>
            ))}
        </select>
        <button type="button" className="cinema-btn cinema-btn-primary" onClick={() => save(report)}>
          {uiText("下载完整报告")}
        </button>
      </div>
      {items.length === 0 ? (
        <p className="mt-3 py-2 text-neutral-300">{uiText("当前筛选没有素材条目。")}</p>
      ) : (
        <>
          <p className="mt-3 text-xs text-neutral-400">{uiText("共")} {items.length} {uiText("条 · 序号对应下载清单中的位置")}</p>
          <ul className="mt-2 max-h-72 divide-y divide-white/10 overflow-auto" aria-label={uiText("素材对照")}>
            {items.slice(0, shown).map((r) => (
              <li
                key={(r.before?.row ?? '-') + '/' + (r.after?.row ?? '-')}
                className="py-3 text-sm leading-relaxed"
              >
                <p className="text-amber-200">{r.flags.map((f) => labels[f]).join(' · ')}</p>
                <p>{uiText("旧")}　{describe(r.before)}</p>
                <p>{uiText("新")}　{describe(r.after)}</p>
              </li>
            ))}
            {shown < items.length && (
              <li>
                <button
                  className="cinema-btn mt-2"
                  type="button"
                  onClick={() => setShown((n) => n + pageSize)}
                >
                  {uiText("显示更多")}
                </button>
              </li>
            )}
          </ul>
        </>
      )}
    </>
  );
}

export function ManifestComparison({ close }: { close: () => void }) {
  const uiText = useWorkbenchText();
  const [comparison, setComparison] = useState(0);
  const [slots, setSlots] = useState<(Selected | undefined)[]>([]);
  const revisions = useRef([0, 0]);
  useEffect(
    () => () => {
      revisions.current[0]++;
      revisions.current[1]++;
    },
    [],
  );
  async function select(i: number, file: File) {
    setComparison((n) => n + 1);
    const seen = ++revisions.current[i];
    function update(selected: Selected) {
      if (revisions.current[i] === seen)
        setSlots((s) => {
          const next = s.slice();
          next[i] = selected;
          return next;
        });
    }
    update({ loading: true });
    try {
      update({ manifest: await readManifest(file), name: file.name });
    } catch (e) {
      update({ problem: e instanceof ManifestProblem ? e.message : '读取失败，请重新选择。' });
    }
  }
  const result = useMemo(() => {
    const [a, b] = slots;
    if (!a || !('manifest' in a) || !b || !('manifest' in b)) return null;
    try {
      return compareManifests(a.manifest, b.manifest);
    } catch (e) {
      return e instanceof ManifestProblem ? e.message : '无法比较，请核对清单。';
    }
  }, [slots]);
  const busy = slots.some((s) => s && 'loading' in s);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="w-[calc(100%-2rem)] max-w-2xl p-5 text-sm text-neutral-100">
        <DialogHeader>
          <DialogTitle>{uiText("比较交接清单")}</DialogTitle>
          <DialogDescription>
            {uiText("选择同一项目的两份 JSON 清单，每份最多 4 MiB。只在浏览器内比较，不上传文件或修改项目。")}
          </DialogDescription>
        </DialogHeader>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {['旧清单', '新清单'].map((name, i) => {
            const selected = slots[i];
            return (
              <div key={name} className="min-w-0 rounded-lg border border-white/15 p-3">
                <label className="inline-flex cursor-pointer rounded border border-white/20 px-3 py-1.5 focus-within:outline">
                  {uiText("选择")}{name}
                  <input
                    type="file"
                    className="sr-only"
                    accept=".json,application/json"
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (f) void select(i, f);
                    }}
                  />
                </label>
                <p className="mt-2 break-all text-xs leading-relaxed text-neutral-300" aria-live="polite">
                  {!selected ? (
                    uiText("尚未选择")
                  ) : 'problem' in selected ? (
                    <span role="alert" className="text-rose-300">
                      {selected.problem}
                    </span>
                  ) : 'loading' in selected ? (
                    uiText("正在读取…")
                  ) : (
                    <>
                      {selected.name} · v{selected.manifest.version} · {selected.manifest.assets.length} {uiText("条")}
                    </>
                  )}
                </p>
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex gap-4 text-xs text-neutral-300">
          <button
            className="py-1 underline disabled:opacity-40"
            type="button"
            disabled={busy || !slots[0] || !slots[1]}
            onClick={() => {
              setComparison((n) => n + 1);
              setSlots(([a, b]) => [b, a]);
            }}
          >
            {uiText("交换新旧")}
          </button>
          <button
            className="py-1 underline disabled:opacity-40"
            type="button"
            disabled={!slots.length}
            onClick={() => {
              revisions.current[0]++;
              revisions.current[1]++;
              setSlots([]);
            }}
          >
            {uiText("清空选择")}
          </button>
        </div>
        {typeof result === 'string' ? (
          <p className="my-3 text-amber-200" role="alert">
            {result}
          </p>
        ) : result ? (
          <Results key={comparison} report={result} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
