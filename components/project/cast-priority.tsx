'use client';
import { useState } from 'react';
import { swapReference } from '@/lib/screen-pair';
import type { CastPreview } from '@/lib/cast-preview';

const routes = {
  board: '重画分镜',
  seedance4k: 'Seedance 4K',
  minimax: 'MiniMax S2V',
  frame: '只传首帧的路径',
};
const reasons = {
  missing: '没有独立参考图',
  unreadable: '图片无法读取',
  limit: '超出参考上限',
  frame: '只传首帧',
};
type Props = {
  order: string[];
  busy: boolean;
  report: CastPreview;
  enabled: boolean;
  changed: boolean;
  save: (order: string[] | null) => void;
};
export function CastPriority({ order, report, busy, enabled, changed, save }: Props) {
  const [route, setRoute] = useState<keyof CastPreview>('board');
  const { limit, sent, omitted } = report[route];
  const disabled = route === 'board' && !enabled;
  const choices = omitted.filter((item) => item.reason === 'limit' && order.includes(item.name));
  const targets = sent.filter((name) => order.includes(name));
  if (sent.length < limit) {
    for (const item of omitted) {
      if (item.reason === 'unreadable' && order.includes(item.name)) targets.push(item.name);
    }
  }
  const label = (name: string) => (order.includes(name) ? name : '自动补入的主角参考');
  const cls = 'rounded border border-current/25 px-2 py-1.5 disabled:opacity-50';
  return (
    <div className="min-w-0 space-y-3 break-words">
      <label className="block">
        预览参考路径
        <select
          className="mt-1 w-full rounded bg-zinc-800 p-2 text-white"
          value={route}
          onChange={(e) => setRoute(e.target.value as keyof CastPreview)}
        >
          {Object.entries(routes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p>
        切换预览不会更换引擎，也不会发起生成。以下为单镜生成前的选图，实际采用情况还取决于模型和降级路径。
      </p>
      {disabled ? (
        <p role="status">已关闭角色参考，重画分镜时不附带角色图。</p>
      ) : (
        <div aria-live="polite" className="rounded bg-white/5 p-2">
          <p className="font-medium">
            最多 {limit} 人，拟发送 {sent.length} 人
          </p>
          {sent.length > 0 && (
            <ol aria-label="拟发送顺序">
              {sent.map((n, i) => (
                <li key={n}>
                  {i + 1} · {label(n)}
                </li>
              ))}
            </ol>
          )}
          {omitted.length > 0 && (
            <div className="mt-2 text-amber-200">
              未采用 {omitted.length} 人
              <ul>
                {omitted.map(({ name, reason }) => (
                  <li key={name}>
                    {label(name)} · {reasons[reason]}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {!disabled && limit > 0 && (
        <>
          <p>
            调整会立即保存到本镜，各路径共用顺序。只改选图优先级，不指定左右站位，不改台词、配音或已有画面。
          </p>
          {choices.length > 0 && targets.length > 0 && (
            <fieldset disabled={busy} className="min-w-0 space-y-2">
              <legend className="font-medium">替换参考图</legend>
              {targets.map((target) => (
                <label key={target} className="grid min-w-0 grid-cols-2 items-center gap-2">
                  <span>{sent.includes(target) ? target : target + '（图不可读）'}</span>
                  <select
                    aria-label={'替换' + target + '的参考图'}
                    className="min-w-0 rounded bg-zinc-800 p-2 text-white"
                    value=""
                    onChange={(e) => {
                      const next = swapReference(order, target, e.target.value);
                      if (next) save(next);
                    }}
                  >
                    <option disabled value="">
                      换成…
                    </option>
                    {choices.map(({ name }) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </fieldset>
          )}
          <ol aria-label="角色优先级" className="space-y-1">
            {order.map((name, i) => (
              <li key={name} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  {i + 1} · {name}
                </span>
                <button
                  type="button"
                  className={cls + ' shrink-0'}
                  aria-label={'优先选择' + name}
                  disabled={busy || !i}
                  onClick={() => save([name, ...order.filter((n) => n !== name)])}
                >
                  {i ? '移到首位' : '第一位'}
                </button>
              </li>
            ))}
          </ol>
          {changed && (
            <button disabled={busy} type="button" className={cls} onClick={() => save(null)}>
              恢复剧本顺序
            </button>
          )}
        </>
      )}
      {route === 'frame' && <p>这条路径只看首帧。请先核对分镜中的人物和位置。</p>}
    </div>
  );
}
