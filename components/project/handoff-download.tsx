'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useState, useRef, useEffect } from 'react';
import { LocalHandoffCheck } from './handoff-check';
import { getToken } from '@/lib/auth';

export function HandoffDownload({ projectId }: { projectId: string }) {
  const uiText = useWorkbenchText();
  const [includeSubtitles, setIncludeSubtitles] = useState(false);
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
        '/api/projects/' +
          encodeURIComponent(projectId) +
          '/handoff?media=' +
          (media ? '1' : '0') +
          (includeSubtitles ? '&subtitles=1' : ''),
        {
          cache: 'no-store',
          signal: ctrl.signal,
          headers: token ? { Authorization: 'Bearer ' + token } : {},
        },
      );
      if (ctrl.signal.aborted) return;
      if (!r.ok) {
        setInfo(
          r.status === 422
            ? '字幕时间或时长异常，请先检查时间线。'
            : r.status === 429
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
      if (includeSubtitles && r.headers.get('X-Handoff-Version') !== '2') {
        setInfo('当前服务未提供字幕修订。请升级服务或改用主稿对白。');
        return;
      }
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
          ' 个文本字段。' +
          (includeSubtitles ? ' 已附 ' + count('Subtitle-Edits') + ' 条字幕修订。' : ''),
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
      <summary className="py-1 cursor-pointer">{uiText("只读交接包")}</summary>
      <p>{uiText("包含主稿对白、画面和缺件清单。不会上传或发给其他人。")}</p>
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
        {uiText("附可用本地媒体（单份 48 MiB，合计 96 MiB）")}
      </label>
      <label className="my-2 block">
        {uiText("字幕交接")}
        <select
          className="mt-1 w-full rounded border border-white/20 bg-neutral-800 p-1.5"
          value={includeSubtitles ? '2' : '1'}
          disabled={busy}
          onChange={(e) => {
            setIncludeSubtitles(e.target.value === '2');
            setBundle(undefined);
            setInfo('');
          }}
        >
          <option value="1">{uiText("只带主稿对白（v1）")}</option>
          <option value="2">{uiText("附时间线字幕修订（v2）")}</option>
        </select>
      </label>
      {includeSubtitles && (
        <p className="text-amber-200">{uiText("含修订文字、起始偏移、时长和静音。请确认接收端支持 v2。")}</p>
      )}
      <p className="opacity-75">{uiText("外链不会下载。请在分享前人工检查剧本、画面、声音和版权。")}</p>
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
            {uiText("取消打包")}
          </button>
        ) : (
          <button type="button" className="py-2 underline" onClick={() => void prepare()}>
            {uiText("准备交接包")}
          </button>
        )}
        {bundle && (
          <button type="button" className="py-2 text-amber-300 underline" onClick={save}>
            {uiText("下载 ZIP")}
          </button>
        )}
      </div>
      <p role="status">{busy ? uiText("正在打包…") : info}</p>
      <LocalHandoffCheck />
    </details>
  );
}
