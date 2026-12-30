'use client';
import { useState } from 'react';
import { revisionState } from '@/lib/model-revision';
import { getToken } from '@/lib/auth';
import type { StageModel } from '@/lib/stage-models';
import type { auditModelArchive } from '@/lib/model-archive';

export function ModelRecovery({
  model,
  info,
  saving,
  onBusy,
  onRecovered,
}: {
  model: StageModel;
  info: Awaited<ReturnType<typeof auditModelArchive>>;
  saving: boolean;
  onBusy: (value: boolean) => void;
  onRecovered: (thumbnail: string, message: string) => void;
}) {
  const [upload, setUpload] = useState<File>();
  const [fix, setFix] = useState(false);
  const [error, setError] = useState('');
  if (info.original === 'ready' && info.preview === 'ready' && !info.references.stale) return null;
  async function recover() {
    if (saving) return;
    onBusy(true);
    setError('');
    const body = new FormData();
    body.set('expected', revisionState(model));
    if (upload) body.set('file', upload);
    if (fix && info.references.stale) body.set('repairLinks', 'yes');
    const token = getToken();
    try {
      const res = await fetch('/api/stage-models/' + encodeURIComponent(model.id) + '/recover', {
        method: 'POST',
        headers: token ? { Authorization: 'Bearer ' + token } : {},
        body,
      });
      const result = await res.json();
      if (!res.ok) return setError(result.error || '未能恢复，请重试。');
      onRecovered(
        result.thumbnail,
        (result.reused ? '复用已有原件' : '已恢复原件') +
          '，缩略图已核对，更新 ' +
          result.repaired +
          ' 个镜头。' +
          (result.localOnly ? '仅恢复了本地副本，请检查对象存储。' : ''),
      );
    } catch {
      setError('连接中断，请先重新检查归档，再决定是否重试。');
    } finally {
      onBusy(false);
    }
  }
  return (
    <fieldset
      disabled={saving}
      className="min-w-0 space-y-2 rounded border border-[var(--cinema-border)] p-2"
    >
      <legend>从原件恢复</legend>
      {info.original !== 'ready' && (
        <label className="block">
          原始 GLB（最多 40 MiB）
          <input
            className="block max-w-full"
            type="file"
            accept=".glb"
            onChange={(e) => {
              setUpload(e.target.files?.[0]);
              setError('');
            }}
          />
        </label>
      )}
      <p>核对入库摘要后恢复原件和预览。不同版本请走「导入修订」。不发起建模任务。</p>
      {info.references.stale > 0 && (
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={fix} onChange={(e) => setFix(e.target.checked)} />
          同时修复我拥有的项目里这件模型的异常引用，保留摆位。协作项目请联系项目所有者。
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        className="rounded border border-[var(--cinema-amber)] p-1 disabled:opacity-50"
        onClick={recover}
        disabled={
          saving ||
          (info.original !== 'ready' && !upload) ||
          (info.original === 'ready' && info.preview === 'ready' && !fix)
        }
      >
        {saving ? '恢复中…' : '确认恢复'}
      </button>
    </fieldset>
  );
}
