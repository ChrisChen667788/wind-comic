'use client';
import { useEffect, useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import { MAX_HIDDEN_NODES, type StageProp } from '@/lib/stage-props';

type Part = { node: number; name: string };

export function StagePartPicker({
  model,
  onChange,
}: {
  model: StageProp;
  onChange: (ids?: number[]) => void;
}) {
  const [parts, setParts] = useState<Part[]>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const hidden = model.hiddenNodes ?? [];
  async function read() {
    const token = getToken();
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/stage-models/' + encodeURIComponent(model.modelId) + '/parts', {
        cache: 'no-store',
        signal: request.signal,
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const data = await r.json();
      if (request.signal.aborted) return;
      if (!r.ok) return setError(data.error || '部件读取失败。');
      if (data.url !== model.url || !Array.isArray(data.parts))
        return setError('模型版本已变化，请重新选择模型。');
      setParts(data.parts);
    } catch {
      if (!request.signal.aborted) setError('无法读取部件，请检查连接。');
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  const matches =
    parts?.filter((p) => (p.name + ' #' + p.node).toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const [limit, setLimit] = useState(40);
  return (
    <details
      className="w-full min-w-0"
      onToggle={(e) => {
        if (e.currentTarget.open && !busy && !parts) void read();
      }}
    >
      <summary className="cursor-pointer">
        {model.name} 的部件{hidden.length ? ' · 已隐藏 ' + hidden.length + ' 个' : ''}
      </summary>
      <div className="space-y-1 p-1">
        <p>只改变这件模型在本镜的 3D 视图和草图。隐藏父节点也会隐藏其子节点，整体占地不变。</p>
        {!!hidden.length && (
          <button type="button" className="underline" onClick={() => onChange()}>
            全部显示
          </button>
        )}
        {busy && <p role="status">正在读取部件…</p>}
        {error && (
          <p role="alert">
            {error}{' '}
            <button type="button" className="underline" onClick={read}>
              重试
            </button>
          </p>
        )}
        {parts && !parts.length && <p>没有命名部件。可在 Blender 中为物体命名，导出 GLB 并作为修订导入。</p>}
        {parts && parts.length > 0 && (
          <>
            {parts.length > 10 && (
              <input
                className="w-full rounded border border-[var(--cinema-border)] bg-transparent px-1"
                type="search"
                aria-label="搜索部件"
                placeholder="搜索部件名称或编号"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(40);
                }}
              />
            )}
            {hidden.length >= MAX_HIDDEN_NODES && (
              <p>已经隐藏 {MAX_HIDDEN_NODES} 个部件，请先勾选要恢复的部件。</p>
            )}
            <div className="max-h-52 overflow-y-auto">
              {matches.slice(0, limit).map(({ node, name }) => {
                const off = hidden.includes(node);
                return (
                  <label className="flex items-center gap-2 py-1" key={node}>
                    <input
                      type="checkbox"
                      checked={!off}
                      disabled={!off && hidden.length >= MAX_HIDDEN_NODES}
                      onChange={() => {
                        const ids = off ? hidden.filter((id) => id !== node) : [...hidden, node];
                        onChange(ids.length ? ids : undefined);
                      }}
                    />
                    <span className="min-w-0 break-all">
                      {name} · #{node}
                    </span>
                  </label>
                );
              })}
              {!matches.length && <p>没有匹配的部件。</p>}
              {matches.length > limit && (
                <button type="button" className="underline" onClick={() => setLimit((n) => n + 40)}>
                  显示更多
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
