'use client';
import { useState } from 'react';
import { getToken } from '@/lib/auth';
import { changeRoles, changeStates, type ChangePreview } from '@/lib/review-changes';

const field = 'block w-full min-w-0 rounded-lg bg-black/30 border border-white/15 px-2 py-2 mt-1';
export function ReviewChanges({ projectId }: { projectId: string }) {
  const [shot, setShot] = useState(''),
    [role, setRole] = useState(''),
    [stage, setStage] = useState('');
  const [comments, include] = useState(false);
  const [busy, working] = useState(false);
  const [message, notify] = useState('');
  const [result, show] = useState<ChangePreview>();
  const reset = () => {
    show(undefined);
    notify('');
  };
  async function run(csv = false) {
    if (busy || (csv && !result?.matched)) return;
    const params = new URLSearchParams({ shot, role, stage, comments: comments ? '1' : '0' });
    if (csv && result) params.set('csv', result.revision);
    working(true);
    notify('');
    try {
      const t = getToken();
      const r = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/review-changes?' + params, {
        cache: 'no-store',
        headers: t ? { Authorization: 'Bearer ' + t } : {},
      });
      if (!r.ok) {
        show(undefined);
        notify((await r.json()).message || '读取失败，请重试。');
        return;
      }
      if (!csv) {
        show(await r.json());
        return;
      }
      if (!r.headers.get('content-type')?.startsWith('text/csv')) throw new Error();
      const href = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = 'review-changes.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 30000);
      notify('已请求下载，请核对文件。');
    } catch {
      show(undefined);
      notify('未能读取清单，请刷新重试。');
    } finally {
      working(false);
    }
  }
  return (
    <details
      className="cinema-card-hi min-w-0 p-4 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open && !result) void run();
      }}
    >
      <summary className="cursor-pointer font-semibold text-amber-200">修改清单与导出</summary>
      <p className="mt-2 text-xs leading-5 opacity-75">
        列出未完成的逐帧批注。普通评论没有结案标记，勾选后会单列。清单只显示责任岗位，请在转交前复核文字。
      </p>
      <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <label>
            镜头号
            <input
              inputMode="numeric"
              placeholder="全部"
              maxLength={9}
              className={field}
              value={shot}
              onChange={(e) => {
                setShot(e.target.value);
                reset();
              }}
            />
          </label>
          <label>
            处理状态
            <select
              className={field}
              value={stage}
              onChange={(e) => {
                setStage(e.target.value);
                reset();
              }}
            >
              <option value="">全部状态</option>
              {Object.entries(changeStates)
                .filter(([key]) => comments || key !== 'discussion')
                .map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
            </select>
          </label>
          <label>
            责任岗位
            <select
              className={field}
              value={role}
              onChange={(e) => {
                setRole(e.target.value);
                reset();
              }}
            >
              <option value="">全部岗位</option>
              {Object.entries(changeRoles).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={comments}
            onChange={(e) => {
              include(e.target.checked);
              if (stage === 'discussion') setStage('');
              reset();
            }}
          />
          包含普通评论
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => run()} className="cinema-btn">
            {result ? '刷新清单' : '应用筛选'}
          </button>
          <button
            type="button"
            disabled={!result?.matched}
            onClick={() => run(true)}
            className="cinema-btn cinema-btn-primary disabled:opacity-40"
          >
            导出 CSV
          </button>
        </div>
      </fieldset>
      <p role="status" className="mt-2 text-xs text-amber-200">
        {busy ? '正在核对…' : message}
      </p>
      {result && (
        <>
          <div className="my-2 text-xs leading-relaxed">
            {result.summary} · 命中 {result.matched} / {result.total} 条
            {result.matched > result.preview.length ? '，仅预览前 60 条，导出包含全部命中项。' : ''}
          </div>
          {result.matched === 0 ? (
            <p className="opacity-70">没有符合条件的记录。</p>
          ) : (
            <ol className="max-h-80 space-y-2 overflow-y-auto">
              {result.preview.map((item, i) => (
                <li key={i} className="space-y-1 rounded-lg border border-white/10 p-3">
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    <strong>{item.shot ? '镜头 ' + item.shot : '全项目'}</strong>
                    <span>{item.source}</span>
                    {item.time && (
                      <span className="tabular-nums">
                        {item.time} · 帧 {item.frame} · 版本 {item.version}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-amber-200">
                    {changeStates[item.stage]} · {changeRoles[item.role]}
                  </p>
                  <p className="break-words [overflow-wrap:anywhere]">{item.request}</p>
                  {item.reason && <p className="break-words text-xs opacity-80">退回原因 · {item.reason}</p>}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </details>
  );
}
