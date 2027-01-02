'use client';
import { useEffect, useRef, useState } from 'react';
import { diskSize, type ExportBudget } from '@/lib/export-space';

type Estimate = { budget: ExportBudget; room: boolean; withCopies: boolean };
export function ExportSpacePanel({ projectId }: { projectId: string }) {
  const [size, select] = useState('1080p');
  const [copies, toggle] = useState(false);
  const [estimate, set] = useState<Estimate | null>(null);
  const [loading, pending] = useState(false);
  const [error, fail] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function inspect() {
    active.current?.abort();
    const controller = (active.current = new AbortController());
    const timer = setTimeout(() => controller.abort(), 35000);
    fail('');
    pending(true);
    set(null);
    try {
      const r = await fetch(
        '/api/projects/' + encodeURIComponent(projectId) + '/export-space?resolution=' + size,
        { cache: 'no-store', signal: controller.signal },
      );
      if (!r.ok) throw Error(String(r.status));
      const info: Estimate = await r.json();
      const budget = info?.budget;
      if (
        !budget ||
        typeof info.room !== 'boolean' ||
        typeof info.withCopies !== 'boolean' ||
        typeof budget.durationKnown !== 'boolean' ||
        ![budget.upload, budget.proxy, budget.temporary, budget.output, budget.needed].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        )
      )
        throw Error();
      if (!controller.signal.aborted) set(info);
    } catch (e) {
      if (active.current === controller)
        fail(
          e instanceof Error && e.message === '409'
            ? '缺少可读取的本地成片，不会自动下载。'
            : '暂时无法估算，请核对项目权限与存储状态。',
        );
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        pending(false);
      }
    }
  }
  const budget = estimate?.budget;
  const enough = copies ? estimate?.withCopies : estimate?.room;
  return (
    <details className="mt-2 border-t border-white/10 px-1 pt-2 text-xs leading-5">
      <summary className="cursor-pointer">估算导出空间</summary>
      <div className="my-2 flex flex-wrap gap-2">
        <select
          aria-label="估算分辨率"
          value={size}
          disabled={loading}
          className="rounded border border-white/20 bg-zinc-950 px-2"
          onChange={(e) => {
            select(e.target.value);
            set(null);
            fail('');
          }}
        >
          {['720p', '1080p', '2160p'].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button
          type="button"
          className="min-h-9 rounded border border-amber-300 px-2 text-amber-200"
          disabled={loading}
          onClick={inspect}
        >
          {loading ? '核对中…' : '按本片估算'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {budget && (
        <>
          <label className="block">
            <input type="checkbox" checked={copies} onChange={(e) => toggle(e.target.checked)} />{' '}
            另留一份上传源与代理
          </label>
          <p role="status" className={enough ? 'text-emerald-200' : 'text-amber-200'}>
            {enough ? '预计够用' : '预计空间不足'} · 约需{' '}
            {diskSize(budget.needed + (copies ? budget.upload + budget.proxy : 0))}
          </p>
          <dl className="my-2 grid grid-cols-2 gap-1">
            <dt>等量上传源</dt>
            <dd>{diskSize(budget.upload)}</dd>
            <dt>预览代理</dt>
            <dd>{diskSize(budget.proxy)}</dd>
            <dt>临时空间</dt>
            <dd>{diskSize(budget.temporary)}</dd>
            <dt>转码成片</dt>
            <dd>{diskSize(budget.output)}</dd>
          </dl>
          <p className="text-white/75">
            {budget.durationKnown ? '按成片时长估算。' : '未读到时长，按文件大小估算。'}含 128 MiB
            安全余量，未抵扣缓存，片头片尾另计。此处只估算，不创建副本。
          </p>
        </>
      )}
    </details>
  );
}
