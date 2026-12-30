'use client';

import { useEffect, useRef, useState } from 'react';
import { ModelRecovery } from './model-recovery';
import { getToken } from '@/lib/auth';
import type { auditModelArchive, ArchiveFileState } from '@/lib/model-archive';
import type { StageModel } from '@/lib/stage-models';

type Health = Awaited<ReturnType<typeof auditModelArchive>>;
const fileStates: Record<ArchiveFileState, string> = {
  ready: '摘要核对通过',
  missing: '本地未找到',
  remote: '本地未缓存，远端未核对',
  damaged: '文件损坏或内容变化',
  unreadable: '无法读取',
};

function CostReview({ info }: { info: Health }) {
  const { first, shots, api, studio } = info.usage;
  const number = (n: number) => Number(n.toPrecision(5)).toString();
  return (
    <section aria-label="模型使用成本" className="space-y-1 rounded bg-black/10 p-2">
      <p>
        首次关联任务 ·{' '}
        {first
          ? (first.channel === 'api' ? 'API' : 'Studio') +
            ' ' +
            (first.basis === 'reused'
              ? '复用'
              : (first.basis === 'reported' ? '实扣 ' : '估算 ') + number(first.credits) + ' 积分')
          : '无回执'}
      </p>
      {info.references.stale || info.references.unreadable ? (
        <p>有镜头引用待核对，暂不计算每镜均价。修复后请重新检查。</p>
      ) : (
        <p>已用于 {shots} 镜 · 同一镜重复摆放只计一次</p>
      )}
      {(
        [
          ['API', api],
          ['Studio', studio],
        ] as const
      ).map(([name, v]) =>
        v.reported !== null || v.estimated !== null || v.reused ? (
          <p key={name}>
            {name} · {v.reported === null ? '暂无实扣记录' : '实扣 ' + number(v.reported) + ' 积分'}
            {v.perShot !== null ? ' · 平均 ' + number(v.perShot) + ' 积分/镜' : ''}
            {v.estimated !== null ? ' · 另有估算 ' + number(v.estimated) + ' 积分' : ''}
            {v.reused ? ' · 复用回执 ' + v.reused + ' 次' : ''}
          </p>
        ) : null,
      )}
      <p className="opacity-75">
        仅用已记录的实扣积分除以当前可见的引用镜数。估算不计入均摊，未使用时不计算均价。
      </p>
    </section>
  );
}

export function ModelHealth({
  model,
  onRecovered,
}: {
  model: StageModel;
  onRecovered: (thumbnail: string) => void;
}) {
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState<Health>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function inspect() {
    controller.current?.abort();
    const req = new AbortController();
    controller.current = req;
    setBusy(true);
    setInfo(undefined);
    setError('');
    const token = getToken();
    try {
      const r = await fetch('/api/stage-models/' + encodeURIComponent(model.id) + '/health', {
        cache: 'no-store',
        signal: req.signal,
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const data = await r.json();
      if (req.signal.aborted) return;
      if (!r.ok || !data.references) return setError(data.error || '无法读取检查结果。');
      setInfo(data);
    } catch {
      if (!req.signal.aborted) setError('检查失败，请核对连接后重试。');
    } finally {
      if (!req.signal.aborted) setBusy(false);
    }
  }
  return (
    <section
      aria-label="归档检查"
      className="space-y-2 rounded border border-[var(--cinema-border)] p-2 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all">{model.name} · 归档</span>
        <button
          type="button"
          className="rounded border border-[var(--cinema-amber)] px-2 py-1"
          disabled={busy || saving}
          onClick={() => {
            setMessage('');
            void inspect();
          }}
        >
          {busy ? '检查中…' : info || error ? '重新检查' : '检查归档'}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {info && (
        <div aria-live="polite" className="space-y-2">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt>模型原件</dt>
            <dd>{fileStates[info.original]}</dd>
            <dt>缩略图</dt>
            <dd>{fileStates[info.preview]}</dd>
            <dt>积分回执</dt>
            <dd>
              {!info.jobs
                ? '未关联生成任务，手工上传无需回执'
                : info.recorded === info.jobs
                  ? info.recorded + ' 条，已齐全'
                  : info.recorded + ' / ' + info.jobs + ' 条，请核对生成记录'}
            </dd>
            <dt>可见镜头</dt>
            <dd>
              {info.references.shots
                ? info.references.shots + ' 镜引用，' + info.references.stale + ' 镜地址不符'
                : '当前未引用'}
            </dd>
          </dl>
          {info.usage && <CostReview info={info} />}
          {info.references.unreadable > 0 && (
            <p>有 {info.references.unreadable} 个可见镜头的站位无法检查，引用数可能不完整。</p>
          )}
          {info.original === 'ready' && info.preview !== 'ready' && (
            <p>原件可用，可以用它重建缩略图，无需重新生成模型。</p>
          )}
          {info.original !== 'ready' && <p>先核对存储位置、访问权限和原始备份。请保留镜头中的摆位。</p>}
          {info.references.stale > 0 && <p>核对这些镜头使用的模型版本，再决定是否更新引用。</p>}
          <ModelRecovery
            model={model}
            info={info}
            saving={saving}
            onBusy={setSaving}
            onRecovered={(thumbnail, notice) => {
              onRecovered(thumbnail);
              setMessage(notice);
              void inspect();
            }}
          />
          <p className="opacity-70">检查只读取本地文件和当前账号可见的记录，不会生成模型或改变摆位。</p>
        </div>
      )}
    </section>
  );
}
