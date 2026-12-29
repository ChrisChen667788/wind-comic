'use client';
import { useEffect, useState } from 'react';
import type { CastFrame } from '@/lib/repos/cast-review';

function Still({
  endpoint,
  frame,
  label,
  loaded,
}: {
  endpoint: string;
  frame: CastFrame;
  label: string;
  loaded: (id: string) => void;
}) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let blob: string | undefined;
    void (async () => {
      try {
        const res = await fetch(
          endpoint + '?' + new URLSearchParams({ frame: frame.id, revision: frame.revision }),
          { cache: 'no-store', signal: controller.signal },
        );
        if (!res.ok) throw Error();
        const bytes = await res.blob();
        if (controller.signal.aborted) return;
        blob = URL.createObjectURL(bytes);
        setUrl(blob);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => {
      controller.abort();
      if (blob) URL.revokeObjectURL(blob);
    };
  }, [endpoint, frame.id, frame.revision]);
  return (
    <figure className="min-w-0 space-y-1">
      <figcaption>
        {label} · 第 {frame.number} 镜
      </figcaption>
      <div className="grid min-h-28 place-items-center rounded bg-black/40 p-1">
        {failed ? (
          <span>未找到本机画面，请检查分镜图后刷新。</span>
        ) : url ? (
          <img
            src={url}
            alt={label + '第 ' + frame.number + ' 镜'}
            className="max-h-80 w-full object-contain"
            onError={() => setFailed(true)}
            onLoad={() => loaded(frame.revision)}
          />
        ) : (
          <span>读取中…</span>
        )}
      </div>
      {frame.flags.length > 0 && (
        <p className="text-amber-200">
          停用自动参考 ·{' '}
          {frame.flags
            .map((f) => f.name + ' ' + [f.face && '脸型', f.costume && '服饰'].filter(Boolean).join('、'))
            .join(' / ')}
        </p>
      )}
      {!frame.flags.length && !!frame.blockedBy && (
        <p className="text-amber-200">与第 {frame.blockedBy} 镜共用已停用的图，请到该镜复核。</p>
      )}
    </figure>
  );
}

function Compare({
  endpoint,
  frames,
  refresh,
}: {
  endpoint: string;
  frames: CastFrame[];
  refresh: () => Promise<void>;
}) {
  const names = [...new Set(frames.flatMap((f) => [...f.cast, ...f.flags.map((x) => x.name)]))];
  const [role, setRole] = useState('');
  const name = names.includes(role) ? role : names[0];
  const list = frames.filter((f) => f.cast.includes(name) || f.flags.some((x) => x.name === name));
  const [index, setIndex] = useState(1);
  const i = Math.min(index, list.length - 1);
  const a = list[i - 1],
    b = list[i];
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [ready, setReady] = useState<string[]>([]);
  const mark = (id: string) => setReady((old) => (old.includes(id) ? old : [...old, id]));
  if (!name || !b) return <p>需要有明确出场人物的分镜图。</p>;
  const canMark = b.cast.includes(name) && ready.includes(b.revision);
  const marked = list.flatMap((f, at) => (f.flags.some((x) => x.name === name) ? [at] : []));
  const flag = b.flags.find((x) => x.name === name);
  const choose = (n: number) => {
    setIndex(n);
    setNote('');
    setReady([]);
  };
  async function save(face: boolean, costume: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: b.id, revision: b.revision, name, face, costume }),
      });
      if (res.status === 409) {
        setNote('画面已更新，本次未保存。请刷新后重新核对。');
        return;
      }
      if (!res.ok) {
        setNote(res.status === 403 ? '需要项目编辑权限。' : '复核未保存，请重试。');
        return;
      }
      setNote(face || costume ? '已记录偏差，后续任务不再自动引用本图。' : '已清除此人的偏差标记。');
      await refresh();
    } catch {
      setNote('未确认保存结果，请刷新。');
    } finally {
      setBusy(false);
    }
  }
  const cls = 'rounded border border-current/25 px-3 py-2 disabled:opacity-50';
  return (
    <div className="min-w-0 space-y-3 break-words">
      <label className="block">
        复核角色
        <select
          className="mt-1 w-full rounded bg-zinc-800 p-2 text-white"
          value={name}
          disabled={busy}
          onChange={(e) => {
            setRole(e.target.value);
            choose(1);
          }}
        >
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        {a ? (
          <Still key={'a' + name + a.revision} endpoint={endpoint} frame={a} label="上次出场" loaded={mark} />
        ) : (
          <p>这是该角色首次出场。</p>
        )}
        <Still key={'b' + name + b.revision} endpoint={endpoint} frame={b} label="当前" loaded={mark} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={cls} disabled={busy || !a} onClick={() => choose(i - 1)}>
          上一张
        </button>
        <span>
          {i + 1} / {list.length}
        </span>
        <button
          type="button"
          className={cls}
          disabled={busy || i + 1 >= list.length}
          onClick={() => choose(i + 1)}
        >
          下一张
        </button>
      </div>
      {marked.length > 0 && (
        <label className="block">
          跳到此人的偏差镜头（{marked.length}）
          <select
            className="mt-1 w-full rounded bg-zinc-800 p-2 text-white"
            value={marked.includes(i) ? String(i) : ''}
            disabled={busy}
            onChange={(e) => choose(Number(e.target.value))}
          >
            <option disabled value="">
              选择镜头
            </option>
            {marked.map((at) => (
              <option key={list[at].id} value={at}>
                第 {list[at].number} 镜
              </option>
            ))}
          </select>
        </label>
      )}
      <p>
        标记当前图后，新任务不再自动将这张图用于其他镜头。共用同图的镜头也受影响。清除所有人的标记后恢复。原图和视频保留。
      </p>
      {!b.cast.includes(name) && <p>该角色已离开本镜，只能清除原有标记。</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={cls}
          aria-pressed={!!flag?.face}
          disabled={busy || !canMark}
          onClick={() => void save(!flag?.face, !!flag?.costume)}
        >
          {flag?.face ? '已标记脸型' : '脸型偏差'}
        </button>
        <button
          type="button"
          className={cls}
          aria-pressed={!!flag?.costume}
          disabled={busy || !canMark}
          onClick={() => void save(!!flag?.face, !flag?.costume)}
        >
          {flag?.costume ? '已标记服饰' : '服饰偏差'}
        </button>
        {flag && (
          <button type="button" className={cls} disabled={busy} onClick={() => void save(false, false)}>
            清除此人标记
          </button>
        )}
      </div>
      <p role="status">{note}</p>
    </div>
  );
}

export function CastDriftPanel({ projectId }: { projectId: string }) {
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/cast-review';
  const [frames, setFrames] = useState<CastFrame[]>();
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  async function refresh() {
    setLoading(true);
    try {
      const response = await fetch(endpoint, { cache: 'no-store' });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data.frames)) throw Error();
      setFrames(data.frames);
      setStatus('');
    } catch {
      setStatus('复核列表加载失败，请刷新。');
      setFrames(undefined);
    } finally {
      setLoading(false);
    }
  }
  return (
    <details
      className="cinema-card min-w-0 space-y-3 p-4 text-xs leading-relaxed"
      onToggle={(e) => {
        if (e.currentTarget.open && !frames && !loading) void refresh();
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">角色漂移复核</summary>
      <button
        type="button"
        className="underline"
        disabled={loading}
        onClick={() => {
          setReload((v) => v + 1);
          void refresh();
        }}
      >
        {loading ? '读取中…' : '刷新分镜'}
      </button>
      {status && <p role="alert">{status}</p>}
      {frames && <Compare key={reload} endpoint={endpoint} frames={frames} refresh={refresh} />}
    </details>
  );
}
