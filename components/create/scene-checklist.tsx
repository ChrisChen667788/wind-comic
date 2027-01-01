'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useMemo, useState } from 'react';
import type { Breakdown } from '@/lib/script-intent';
import {
  countSheet,
  planScenes,
  sceneStatus,
  readScene,
  type SceneReview,
  type Reviews,
} from '@/lib/scene-checklist';

function download(sheet: ReturnType<typeof countSheet>) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(sheet, null, 2)], { type: 'application/json' }));
  a.href = url;
  a.download = 'scene-counts.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function SceneChecklist({
  draft,
  locate,
}: {
  draft: Extract<Breakdown, { ok: true }>;
  locate: (line: number) => void;
}) {
  const uiText = useWorkbenchText();
  const scenes = useMemo(() => planScenes(draft), [draft]);
  const [saved, setSaved] = useState<Reviews>(new Map());
  const [limit, setLimit] = useState(10);
  const [waiting, setWaiting] = useState(false);
  const sheet = useMemo(() => countSheet(scenes, saved), [scenes, saved]);
  const approved = sheet.filter((row) => row.approved).length;
  const rows = waiting ? scenes.filter((_, i) => !sheet[i].approved) : scenes;
  const field = 'mt-1 block w-full min-w-0 rounded border border-white/20 bg-black/20 px-2 py-2 text-sm';
  return (
    <details className="cinema-card min-w-0 p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer text-sm">
        {uiText("拆镜确认单 · 已确认")} {approved}/{scenes.length} {uiText("场 ·")} {draft.shots.length} {uiText("镜")}
      </summary>
      <p className="mt-2">
        {uiText("角色来自对白署名，动作中的人物请手动补充。素材是准备建议，未检查库存。勾选只做本页记录，不改原稿、不生成素材。")}
      </p>
      <p className="mt-1 opacity-80">
        {uiText("原文、镜号或行号变化时需重新核对对应场次。刷新或离开页面前请自行留存备注。")}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <label className="flex min-h-10 items-center gap-2">
          <input
            type="checkbox"
            checked={waiting}
            onChange={(e) => {
              setWaiting(e.target.checked);
              setLimit(10);
            }}
          />
          {uiText("仅看待确认")}
        </label>
        <button type="button" className="min-h-10 underline" onClick={() => download(sheet)}>
          {uiText("下载逐场统计 JSON")}
        </button>
      </div>
      <p className="opacity-80">{uiText("统计文件只含数量、镜号和状态，省略姓名、场景名、正文和备注。")}</p>
      <ol className="max-h-[32rem] overflow-y-auto">
        {rows.slice(0, limit).map((scene) => {
          const note = readScene(scene, saved);
          const state = sceneStatus(scene, note);
          function edit(patch: Partial<SceneReview>) {
            setSaved((prev) =>
              new Map(prev).set(scene.scene, {
                stamp: scene.stamp,
                review: { ...readScene(scene, prev), approved: false, ...patch },
              }),
            );
          }
          return (
            <li
              key={scene.scene}
              className="mt-2 space-y-2 border-t border-white/15 py-2 [overflow-wrap:anywhere]"
            >
              <button
                type="button"
                className="block min-h-9 text-left font-semibold underline"
                onClick={() => locate(scene.line)}
              >
                {uiText("第")} {scene.scene} {uiText("场 ·")} {scene.location} · {scene.count} {uiText("镜（从镜")} {scene.first} {uiText("开始）")}
              </button>
              <p>
                {uiText("署名角色 ·")} {scene.roles.join('、') || uiText("未标明")}
                {scene.narrations > 0 ? ' · 旁白 ' + scene.narrations + ' 段' : ''}
              </p>
              <p>
                {uiText("素材建议 · 场景参考 1 份、角色参考")} {state.roles.length} {uiText("份、语音")} {scene.voices} {uiText("段")}{scene.actions > 0 ? '。另核对 ' + scene.actions + ' 镜动作与道具' : ''}
              </p>
              <label className="block">
                {uiText("补充出镜角色")}
                <input
                  className={field}
                  placeholder={uiText("多人用顿号分隔")}
                  value={note.extras}
                  maxLength={160}
                  onChange={(e) => edit({ extras: e.target.value, empty: false })}
                />
              </label>
              {!state.roles.length && (
                <label className="flex min-h-9 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={note.empty}
                    onChange={(e) => edit({ empty: e.target.checked })}
                  />
                  {uiText("确认本场无人出镜")}
                </label>
              )}
              <label className="block">
                {uiText("还需准备的素材")}
                <input
                  className={field}
                  placeholder={uiText("例如，黄铜钥匙特写、站台环境声")}
                  value={note.materials}
                  maxLength={240}
                  onChange={(e) => edit({ materials: e.target.value })}
                />
              </label>
              <label className="block">
                {uiText("待确认问题")}
                <input
                  className={field}
                  placeholder={uiText("解决后清空，才能确认本场")}
                  value={note.question}
                  maxLength={240}
                  onChange={(e) => edit({ question: e.target.value })}
                />
              </label>
              {state.roleMissing && <p className="text-amber-200">{uiText("请补充角色或确认无人出镜。")}</p>}
              {state.open && <p className="text-amber-200">{uiText("本场仍有待确认问题。")}</p>}
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  checked={state.approved}
                  disabled={state.roleMissing || state.open}
                  onChange={(e) => edit({ approved: e.target.checked })}
                />
                {uiText("确认第")} {scene.scene} {uiText("场")}
              </label>
            </li>
          );
        })}
      </ol>
      {!rows.length && <p role="status">{uiText("全部场次已确认。")}</p>}
      {rows.length > limit && (
        <button type="button" className="min-h-10 underline" onClick={() => setLimit((n) => n + 10)}>
          {uiText("继续查看（剩")} {rows.length - limit} {uiText("场）")}
        </button>
      )}
    </details>
  );
}
