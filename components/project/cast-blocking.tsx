'use client';
import { useState } from 'react';
import type { CastPreview } from '@/lib/cast-preview';
import { CastPriority } from './cast-priority';
import { pairFor, type ScreenPair } from '@/lib/screen-pair';

type Shot = {
  preview?: CastPreview;
  referenceOrder?: string[];
  shotNumber: number;
  shotId: string;
  characters: string[];
  screenPair?: ScreenPair;
};
type View = { revision: string; shot: Shot };
type Props = {
  enabled?: boolean;
  projectId: string;
  shotNumber: number;
  disabled: boolean;
  saving: (v: boolean) => void;
  refresh: () => void;
};

export function CastBlocking({ projectId, shotNumber, enabled = true, disabled, saving, refresh }: Props) {
  const [view, setView] = useState<View>();
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/timeline';
  async function load() {
    setPending(true);
    setStatus('正在核对角色参考…');
    try {
      const response = await fetch(endpoint + '?castPreview=' + shotNumber, { cache: 'no-store' });
      if (!response.ok) throw Error();
      const { shots, revision } = await response.json();
      const shot = shots.find((s: Shot) => s.shotNumber === shotNumber);
      if (!shot?.shotId || !revision) throw Error();
      setView({ revision, shot });
      setStatus('');
    } catch {
      setView(undefined);
      setStatus('无法读取这一镜，请重新加载。');
    } finally {
      setPending(false);
    }
  }
  async function save(pair: ScreenPair | null, order?: string[] | null) {
    if (!view || pending || disabled) return;
    setPending(true);
    saving(true);
    setStatus('正在保存…');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revision: view.revision,
          ...(order !== undefined
            ? { priority: { shotId: view.shot.shotId, order } }
            : { blocking: { shotId: view.shot.shotId, pair } }),
        }),
      });
      if (response.status === 409) {
        setView(undefined);
        setStatus('剧本已更新，请重新加载并核对角色顺序。');
        return;
      }
      if (!response.ok) throw Error();
      const { revision } = await response.json();
      if (!revision) throw Error();
      if (order !== undefined) {
        await load();
        return;
      }
      setView({ revision, shot: { ...view.shot, screenPair: pair ?? undefined } });
      setStatus(pair ? '站位已保存，正在重新核对参考图。' : '已恢复剧本出场顺序。');
    } catch {
      setView(undefined);
      setStatus('保存结果未确认，请重新加载。');
    } finally {
      setPending(false);
      saving(false);
      refresh();
    }
  }
  const names = view?.shot.characters;
  const current = pairFor(view?.shot);
  const shown =
    current ?? pairFor({ characters: names, screenPair: { left: names?.[0], right: names?.[1] } });
  const cls = 'rounded border border-current/30 px-3 py-2 disabled:opacity-50';
  return (
    <details
      className="cinema-card min-w-0 space-y-2 p-3 text-xs leading-relaxed"
      onToggle={(e) => {
        if (e.currentTarget.open && !view && !pending) void load();
      }}
    >
      <summary className="cursor-pointer font-medium">角色站位与参考顺序</summary>
      {view &&
        (view.shot.preview ? (
          <CastPriority
            enabled={enabled}
            busy={pending || disabled}
            report={view.shot.preview}
            order={view.shot.referenceOrder ?? view.shot.characters}
            changed={!!view.shot.referenceOrder}
            save={(order) => void save(null, order)}
          />
        ) : shown ? (
          <div className="space-y-2">
            <p>
              {current ? '已绑定左右站位' : '尚未绑定，按剧本顺序预览'}
              。交换站位保留每人的服装与声音，已有画面保持不变。
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[shown.left, shown.right].map((name, i) => (
                <div key={name} className="min-w-0 break-words rounded bg-white/5 p-2">
                  <span className="block opacity-70">{i ? '画面右侧' : '画面左侧'}</span>
                  <strong>{name}</strong>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {!current && (
                <button
                  type="button"
                  disabled={disabled || pending}
                  className={cls}
                  onClick={() => void save(shown)}
                >
                  绑定当前站位
                </button>
              )}
              <button
                type="button"
                disabled={disabled || pending}
                className={cls}
                onClick={() => void save({ left: shown.right, right: shown.left })}
              >
                交换并保存
              </button>
              {current && (
                <button
                  type="button"
                  disabled={disabled || pending}
                  className={cls}
                  onClick={() => void save(null)}
                >
                  解除绑定
                </button>
              )}
            </div>
          </div>
        ) : (
          <p>两名不同角色可绑定站位。三至六十四名角色可调整参考顺序，请先检查剧本角色是否重名或缺失。</p>
        ))}
      <p role="status">{status}</p>
      {!view && !pending && (
        <button type="button" className={cls} onClick={() => void load()}>
          重新加载
        </button>
      )}
    </details>
  );
}
