'use client';
import { useState, useRef, useEffect } from 'react';
import { LocalHandoffCheck } from './handoff-check';
import { getToken } from '@/lib/auth';

export function HandoffDownload({ projectId }: { projectId: string }) {
  const [media, setMedia] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [bundle, setBundle] = useState<Blob>();
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  async function prepare() {
    if (busy) return;
    const ctrl = (task.current = new AbortController());
    setBusy(true);
    setInfo('');
    setBundle(undefined);
    try {
      const token = getToken();
      const r = await fetch(
        '/api/projects/' + encodeURIComponent(projectId) + '/handoff?media=' + (media ? '1' : '0'),
        { cache: 'no-store', signal: ctrl.signal, headers: token ? { Authorization: 'Bearer ' + token } : {} },
      );
      if (ctrl.signal.aborted) return;
      if (!r.ok) {
        setInfo(
          r.status === 429
            ? '正在处理其他交接包，请稍后再试。'
            : r.status === 413
              ? '项目过大，请精简素材后重试。'
              : r.status === 409
                ? '镜号重复或无效，请先核对主稿。'
                : [401, 403].includes(r.status)
                  ? '请确认已登录且有查看权限。'
                  : '未能打包，请重试。',
        );
        return;
      }
      if (!r.headers.get('content-type')?.startsWith('application/zip')) throw Error();
      const file = await r.blob();
      if (ctrl.signal.aborted) return;
      const count = (key: string) => Number(r.headers.get('X-Handoff-' + key)) || 0;
      setInfo(
        count('Shots') +
          ' 镜 · 已附 ' +
          count('Included') +
          ' 条媒体引用，未附 ' +
          count('Omitted') +
          ' 条，已隐去 ' +
          count('Withheld') +
          ' 个文本字段。',
      );
      setBundle(file);
    } catch {
      if (!ctrl.signal.aborted) setInfo('打包中断，请重试。');
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  function save() {
    if (!bundle) return;
    const link = document.createElement('a');
    const url = URL.createObjectURL(bundle);
    link.href = url;
    link.download = 'wind-comic-handoff.zip';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    setBundle(undefined);
  }
  return (
    <details className="border-t border-white/10 mt-2 pt-2 px-1 text-xs leading-relaxed">
      <summary className="py-1 cursor-pointer">只读交接包</summary>
      <p>包含主稿对白、画面和缺件清单。不会上传或发给其他人。</p>
      <label className="flex gap-2 items-start py-2">
        <input
          className="mt-0.5"
          type="checkbox"
          disabled={busy}
          checked={media}
          onChange={(e) => {
            setMedia(e.target.checked);
            setBundle(undefined);
            setInfo('');
          }}
        />
        附可用本地媒体（单份 48 MiB，合计 96 MiB）
      </label>
      <p className="opacity-75">外链不会下载。请在分享前人工检查剧本、画面、声音和版权。</p>
      <div className="flex flex-wrap gap-x-3">
        {busy ? (
          <button
            type="button"
            className="py-2 underline"
            onClick={() => {
              task.current?.abort();
              setBusy(false);
              setInfo('已取消，项目未更改。');
            }}
          >
            取消打包
          </button>
        ) : (
          <button type="button" className="py-2 underline" onClick={() => void prepare()}>
            准备交接包
          </button>
        )}
        {bundle && (
          <button type="button" className="py-2 text-amber-300 underline" onClick={save}>
            下载 ZIP
          </button>
        )}
      </div>
      <p role="status">{busy ? '正在打包…' : info}</p>
      <LocalHandoffCheck />
    </details>
  );
}
