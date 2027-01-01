'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useEffect, useRef, useState } from 'react';
import { checkHandoff, maxPackageBytes, HandoffCheckError } from '@/lib/handoff-check';

export function LocalHandoffCheck() {
  const uiText = useWorkbenchText();
  const current = useRef<AbortController | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => () => current.current?.abort(), []);
  async function verify(file: File) {
    current.current?.abort();
    const task = (current.current = new AbortController());
    setStatus('正在读取交接包…');
    setBusy(true);
    try {
      if (file.size > maxPackageBytes) throw new HandoffCheckError('size');
      const data = new Uint8Array(await file.arrayBuffer());
      const {
        index,
        files,
        omissions: m,
      } = await checkHandoff(data, task.signal, (percent) => {
        setStatus('正在检查包内数据 ' + percent + '%…');
      });
      if (task.signal.aborted) return;
      setStatus(
        [
          '格式 v' +
            index.version +
            ' · ' +
            index.shots.length +
            ' 镜 · 已核对 ' +
            files.size +
            ' 个媒体文件。',
          index.version === 2 ? '附 ' + index.subtitleEdits.length + ' 条时间线字幕修订。' : '',
          index.shots.length ? '' : '当前无分镜，请核对来源项目。',
          m.excluded ? '未勾选媒体 ' + m.excluded + ' 条，需要媒体时请勾选后重新导出。' : '',
          m.external ? '外链 ' + m.external + ' 条，请先在来源项目中保存到本地。' : '',
          m.missing ? '缺失 ' + m.missing + ' 条，请找回原件。' : '',
          m.unsupported ? '不支持 ' + m.unsupported + ' 条，请检查媒体格式或 FFmpeg。' : '',
          m['too-large'] ? '超限 ' + m['too-large'] + ' 条，请减小文件。' : '',
          index.withheld ? '已隐去 ' + index.withheld + ' 个文本字段，请核对原稿。' : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (e) {
      if (!task.signal.aborted)
        setStatus(e instanceof HandoffCheckError ? e.message : '读取失败，请检查原始文件。');
    } finally {
      if (!task.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="mt-1 border-t border-white/10 pt-2 text-xs leading-relaxed">
      <label className="cursor-pointer underline focus-within:outline">
        {uiText("在本机检查交接包")}
        <input
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void verify(file);
          }}
        />
      </label>
      <p className="opacity-75">{uiText("只读检查，不上传、不解压到磁盘、不创建项目。")}</p>
      {busy && (
        <button
          type="button"
          className="ml-2 py-2 underline"
          onClick={() => {
            current.current?.abort();
            setStatus('已取消检查，可以重新选择文件。');
            setBusy(false);
          }}
        >
          {uiText("取消检查")}
        </button>
      )}
      <p role="status">{status}</p>
    </div>
  );
}
