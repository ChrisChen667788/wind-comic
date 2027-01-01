'use client';

import { useId, useState } from 'react';
import { getToken } from '@/lib/auth';
import { formatVideoAmount } from '@/lib/video-cost-evidence';
import type { VideoReadiness } from '@/lib/shot-video-capabilities';
import { trialReport, type TrialReceipt, type TrialSelection, type TrialTask } from '@/lib/video-trials';

export function VideoTrialsPanel({ data, locale }: { data: VideoReadiness; locale: string }) {
  const zh = locale.startsWith('zh');
  const [items, setItems] = useState<TrialReceipt[]>([]);
  const [picked, setPicked] = useState<TrialSelection[]>([]);
  const [status, setStatus] = useState<'initial' | 'loading' | 'ready' | 'error'>('initial');
  const [index, setIndex] = useState(-1);
  const [task, setTask] = useState<TrialTask | ''>('');
  const [usable, setUsable] = useState(false);
  const comparisonId = useId();
  const [comparison, setComparison] = useState<TrialTask | 'all'>('all');
  const current = items[index];
  const report = trialReport(data, items, picked);
  const rows = report.measured.flatMap(({ provider, cases, ...total }) => {
    const metrics = comparison === 'all' ? total : cases.find((c) => c.task === comparison)?.metrics;
    return metrics ? [{ provider, cases, ...metrics }] : [];
  });
  function reset() {
    setIndex(-1);
    setTask('');
    setUsable(false);
  }
  async function load() {
    setStatus('loading');
    try {
      const token = getToken();
      const result = await fetch('/api/health/video-trials', {
        cache: 'no-store',
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      if (!result.ok) throw Error();
      const body = await result.json();
      if (!Array.isArray(body?.receipts)) throw Error();
      setItems(body.receipts);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }
  function match() {
    if (!current || task === '' || picked.some((x) => x.index === index)) return;
    if (
      !window.confirm(
        zh
          ? '我已核对真实任务记录和结果，确认使用同样的素材、提示词和规格。'
          : 'I verified the actual run, result, source assets, prompt and settings.',
      )
    )
      return;
    setPicked((list) => [...list, { index, task, usable: current.complete && usable }]);
    reset();
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'video-trials.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const names = {
    first: zh ? '首帧' : 'First frame',
    subject: zh ? '首帧与角色' : 'Subject and first frame',
    last: zh ? '首尾帧' : 'First and last frames',
  };
  const field = 'block w-full rounded-md border border-white/20 bg-neutral-900 p-2 text-white';
  const btn = 'rounded-md border border-white/25 px-3 py-2 disabled:opacity-50';
  return (
    <section className="mt-4 space-y-3 border-t border-white/10 pt-4 text-xs">
      <h3 className="text-sm font-medium">{zh ? '供应商同题验收' : 'Provider comparison'} · 5s · 16:9</h3>
      <p className="text-white/75">
        {zh
          ? '为每家使用同一份有权使用的素材。候选只说明接口条件匹配。页面不发起生成，清单不含项目内容。'
          : 'Use the same authorized assets for each provider. Contract matches only. No generation or project data in the download.'}
      </p>
      <ol className="grid gap-2 lg:grid-cols-3">
        {report.checklist.map((t) => (
          <li className="space-y-1 rounded-lg bg-white/5 p-3" key={t.id}>
            <strong>{names[t.id]}</strong>
            <p>{t.prompt}</p>
            <p className="text-white/70">{t.criterion}</p>
            <p>{t.providers.join(' · ') || (zh ? '没有匹配的公开引擎' : 'No matching public provider')}</p>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={download}>
          {zh ? '下载去隐私清单' : 'Download sanitized checklist'}
        </button>
        {status !== 'ready' && (
          <button type="button" disabled={status === 'loading'} className={btn} onClick={load}>
            {zh ? '核对我的回执' : 'Review my receipts'}
          </button>
        )}
      </div>
      {status === 'error' && (
        <p role="alert">{zh ? '回执读取失败，请重试。' : 'Could not load receipts. Please retry.'}</p>
      )}
      {status === 'ready' && !items.length && (
        <p>{zh ? '没有带任务摘要的可核对回执。' : 'No eligible receipts with a task digest.'}</p>
      )}
      {status === 'ready' && !!items.length && (
        <div className="space-y-2 rounded-lg border border-white/15 p-3">
          <p>
            {zh
              ? '从最近 200 条带摘要的记录中选择，逐条核对。计时从本地登记到获得结果。关联仅保存在当前面板内。'
              : 'Review up to 200 recent receipts. Latency is registration to result. Matches stay in this panel only.'}
          </p>
          <label className="block">
            {zh ? '真实任务回执' : 'Receipt'}
            <select
              className={field}
              value={index}
              onChange={(e) => {
                reset();
                setIndex(Number(e.target.value));
              }}
            >
              <option value={-1}>{zh ? '请选择' : 'Choose a receipt'}</option>
              {items.map((r, i) => (
                <option key={i} disabled={picked.some((p) => p.index === i)} value={i}>
                  {r.provider} · {new Date(r.at).toLocaleString(locale)} · #{r.shot} ·{' '}
                  {(r.elapsedMs / 1000).toFixed(2)}s ·{' '}
                  {r.complete ? (zh ? '已完成' : 'Complete') : zh ? '失败' : 'Failed'}
                </option>
              ))}
            </select>
          </label>
          {current && (
            <>
              <label className="block">
                {zh ? '关联测试题' : 'Case'}
                <select
                  className={field}
                  value={task}
                  onChange={(e) => setTask(e.target.value as TrialTask | '')}
                >
                  <option value="">{zh ? '按素材和规格选择' : 'Choose matching inputs'}</option>
                  {report.checklist
                    .filter((t) => t.providers.includes(current.provider))
                    .map((t) => (
                      <option value={t.id} key={t.id}>
                        {names[t.id]}
                      </option>
                    ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!current.complete}
                  checked={usable}
                  onChange={(e) => setUsable(e.target.checked)}
                />
                {zh ? '已审看，镜头可用' : 'Reviewed and usable'}
              </label>
              <button className={btn} disabled={task === ''} type="button" onClick={match}>
                {zh ? '确认同题并计入' : 'Confirm matching run'}
              </button>
            </>
          )}
          {picked.map((p) => (
            <div className="flex flex-wrap items-center gap-2" key={p.index}>
              <span>
                {items[p.index].provider} · {names[p.task]} ·{' '}
                {p.usable ? (zh ? '可用' : 'Usable') : zh ? '不可用' : 'Unusable'}
              </span>
              <button
                type="button"
                className="underline"
                onClick={() => {
                  if (picked.length === 1) setComparison('all');
                  setPicked((list) => list.filter((x) => x.index !== p.index));
                }}
              >
                {zh ? '移除' : 'Remove'}
              </button>
            </div>
          ))}
        </div>
      )}
      {!report.measured.length ? (
        <p>
          {zh
            ? '仅有接口匹配结果，暂无已核对的同题实测。'
            : 'Contract checks only. No confirmed matching trials.'}
        </p>
      ) : (
        <>
          <fieldset className="min-w-0">
            <legend className="mb-2 font-medium">{zh ? '按测试题比较' : 'Compare by task'}</legend>
            <div className="flex flex-wrap gap-2">
              {(['all', ...report.checklist.map((t) => t.id)] as const).map((id) => (
                <label
                  key={id}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-white/20 px-3 has-checked:border-white has-checked:bg-white/10 focus-within:outline-2 focus-within:outline-offset-2"
                >
                  <input
                    type="radio"
                    name={comparisonId}
                    value={id}
                    checked={comparison === id}
                    onChange={() => setComparison(id)}
                  />
                  {id === 'all' ? (zh ? '全部题型' : 'All tasks') : names[id]}
                </label>
              ))}
            </div>
          </fieldset>
          <p>
            {zh
              ? '按同一题型比较耗时、可用率和费用。下载包含全部已核对样本的汇总和分题统计。'
              : 'Compare latency, usability and cost for one task. Downloads include totals and all task breakdowns.'}
          </p>
          <p role="status">
            {rows.length
              ? (zh ? `有样本的引擎数 ${rows.length}` : `Providers with samples ${rows.length}`)
              : (zh ? '这道题暂无已核对的样本。' : 'No confirmed samples for this task.')}
          </p>
          {rows.map((r) => (
            <article key={r.provider} className="space-y-1 rounded-lg bg-white/5 p-3">
              <strong>{r.provider}</strong>
              <p>
                {zh ? '平均耗时' : 'Average'} {(r.meanMs / 1000).toFixed(2)}s · {zh ? '可用率' : 'Usability'}{' '}
                {r.usable}/{r.attempts} ({Math.round((100 * r.usable) / r.attempts)}%)
              </p>
              <p>
                {comparison === 'all'
                  ? r.cases.map((t) => names[t.task] + ' × ' + t.count).join(' · ')
                  : names[comparison] + ' × ' + r.attempts}
              </p>
              <p>
                {zh ? '上游回执' : 'Billed'} {formatVideoAmount(r.cost.receipt.cny)} ·{' '}
                {zh ? '估算' : 'Estimated'} {formatVideoAmount(r.cost.estimate.cny)} ·{' '}
                {zh ? '未知' : 'Unknown'} {r.cost.unknown}
              </p>
            </article>
          ))}
        </>
      )}
    </section>
  );
}
