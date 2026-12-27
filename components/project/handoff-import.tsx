'use client';
import { useState, useRef } from 'react';
import { getToken } from '@/lib/auth';
import { checkHandoff, maxPackageBytes, HandoffCheckError } from '@/lib/handoff-check';
export function HandoffImport({ onCreated }: { onCreated: (id: string) => void }) {
  const [selected, setSelected] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const pending = useRef(false);
  async function preview(file: File) {
    if (pending.current) return;
    pending.current = true;
    setSelected(undefined);
    setStatus('正在本机检查…');
    setBusy(true);
    try {
      if (file.size > maxPackageBytes) throw new HandoffCheckError('size');
      const { index, files } = await checkHandoff(new Uint8Array(await file.arrayBuffer()));
      const missing = index.media.filter((m) => m.state !== 'ready').length;
      setStatus(
        '「' +
          (index.title || '交接项目') +
          '」 · ' +
          index.shots.length +
          ' 镜，' +
          files.size +
          ' 个媒体文件，未附 ' +
          missing +
          ' 条引用，已隐去 ' +
          index.withheld +
          ' 个文本字段。',
      );
      setSelected(file);
    } catch (e) {
      setStatus(e instanceof HandoffCheckError ? e.message : '无法读取文件。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function upload() {
    if (!selected || pending.current) return;
    pending.current = true;
    setBusy(true);
    setStatus('正在导入，请勿重复提交。');
    try {
      const token = getToken();
      const res = await fetch('/api/projects/import-handoff', {
        method: 'POST',
        body: selected,
        headers: {
          'Content-Type': 'application/zip',
          'X-Wind-Import': 'create-copy',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
      });
      if (!res.ok) {
        setStatus(
          res.status === 401
            ? '请先登录。'
            : res.status === 429
              ? '当前有其他导入任务，请稍后重试。'
              : res.status === 413
                ? '文件超过上传限制。'
                : res.status === 400
                  ? '交接包或媒体校验失败，请检查原件。'
                  : '导入失败，请检查存储或数据库。',
        );
        return;
      }
      const { projectId } = await res.json();
      if (typeof projectId !== 'string' || !projectId) throw Error();
      setSelected(undefined);
      setStatus('副本已创建。');
      onCreated(projectId);
    } catch {
      setSelected(undefined);
      setStatus('没有收到完整回执，请先刷新项目列表核对，避免重复创建。');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }
  return (
    <details className="mb-4 rounded-lg border border-white/10 p-3 text-sm leading-relaxed">
      <summary className="cursor-pointer">从交接包新建项目</summary>
      <p className="mt-2 opacity-75">
        先在本机预览。确认后会上传到当前工作室及其配置的媒体存储。同名项目会保留。
      </p>
      <label className="cursor-pointer underline focus-within:outline">
        选择 ZIP
        <input
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void preview(file);
          }}
        />
      </label>
      <p role="status" className="break-words">
        {status}
      </p>
      {selected && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className="cinema-btn cinema-btn-primary"
            disabled={busy}
            onClick={() => void upload()}
          >
            导入为新项目
          </button>
          <button
            type="button"
            className="cinema-btn"
            disabled={busy}
            onClick={() => {
              setSelected(undefined);
              setStatus('');
            }}
          >
            取消
          </button>
        </div>
      )}
    </details>
  );
}
