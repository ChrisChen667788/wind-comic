'use client';
import { useState, useEffect } from 'react';
import { getToken } from '@/lib/auth';
import { type AffectedProject, type Engine, migrationEngines } from '@/lib/video-migration';

const path = '/api/health/video-migration';
function headers(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
}
export function VideoMigrationPanel({ locale }: { locale: string }) {
  const zh = locale.startsWith('zh');
  const [from, setFrom] = useState<Engine>('seedance-ark');
  const [to, setTo] = useState<Engine | ''>('');
  const [view, setView] = useState<{ projects: AffectedProject[]; targets: Engine[] } | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    (async () => {
      try {
        const r = await fetch(path + '?from=' + from, {
          cache: 'no-store',
          headers: headers(),
          signal: controller.signal,
        });
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!Array.isArray(data?.targets) || !Array.isArray(data?.projects)) throw Error();
        if (!controller.signal.aborted) setView(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [from, epoch]);
  function refresh() {
    setView(null);
    setTo('');
    setEpoch((v) => v + 1);
  }
  async function save(row: AffectedProject, undo: boolean) {
    if (saving || (!undo && !to)) return;
    const action = undo
      ? zh
        ? '恢复原有路由'
        : 'Restore original routing'
      : migrationEngines[from] + ' → ' + migrationEngines[to as Engine];
    if (
      !window.confirm(
        row.title +
          ' · ' +
          action +
          '\n' +
          (zh
            ? '只更改这个项目后续生成时的引擎顺序。不会发起生成或更改历史账单。'
            : 'Only future attempts in this project will change. This does not generate media or alter past charges.'),
      )
    )
      return;
    setSaving(true);
    try {
      const res = await fetch(path, {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: row.id,
          from,
          to: undo ? null : to,
          confirmed: true,
          revision: row.revision,
        }),
      });
      if (!res.ok) throw Error();
      setMessage(zh ? '已保存，历史用量保持不变。' : 'Saved. Past usage is unchanged.');
    } catch {
      setMessage(
        zh
          ? '未能确认更改，请重新核对配置和项目状态。'
          : 'Could not confirm. Check the project and provider configuration again.',
      );
    } finally {
      refresh();
      setSaving(false);
    }
  }
  const control = 'w-full rounded-lg border border-white/20 bg-neutral-900 px-2 py-2 text-white';
  return (
    <section
      aria-label={zh ? '视频服务下线演练' : 'Video provider migration'}
      className="mb-5 space-y-3 rounded-2xl border border-white/10 p-4 text-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{zh ? '视频服务下线演练' : 'Video provider migration'}</h3>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setMessage('');
            refresh();
          }}
        >
          {zh ? '刷新清单' : 'Refresh'}
        </button>
      </div>
      <p className="text-xs opacity-80">
        {zh
          ? '按我的项目回执和历史用量查找。两类记录可能重叠。仅在候选引擎中优先替代服务，仍受时长、画幅和预算约束。此处不探测余额或调用模型。'
          : 'Find owned projects by receipts and usage. These can overlap. Replacement respects eligibility and budget. No paid probes.'}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          {zh ? '准备停用' : 'Retiring'}
          <select
            className={control}
            value={from}
            disabled={saving}
            onChange={(e) => {
              setFrom(e.target.value as Engine);
              setMessage('');
              refresh();
            }}
          >
            {Object.entries(migrationEngines).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {zh ? '优先替代' : 'Preferred replacement'}
          <select
            className={control}
            value={to}
            disabled={saving || !view?.targets.length}
            onChange={(e) => setTo(e.target.value as Engine)}
          >
            <option value="">
              {view && !view.targets.length
                ? zh
                  ? '未配置其他引擎'
                  : 'No alternatives configured'
                : zh
                  ? '请选择'
                  : 'Choose a provider'}
            </option>
            {view?.targets.map((k) => (
              <option key={k} value={k}>
                {migrationEngines[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {message && <p role="status">{message}</p>}
      {failed ? (
        <p role="alert">{zh ? '清单读取失败，请刷新。' : 'Load failed. Please refresh.'}</p>
      ) : !view ? (
        <p>{zh ? '正在检查…' : 'Checking…'}</p>
      ) : !view.projects.length ? (
        <p>{zh ? '没有匹配的项目记录。' : 'No matching project records.'}</p>
      ) : (
        <ul className="max-h-96 space-y-2 overflow-y-auto">
          {view.projects.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/5 p-3"
            >
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <strong>{p.title}</strong>
                <p className="text-xs">
                  {zh ? '提交回执' : 'Receipts'} {p.receipts} · {zh ? '用量记录' : 'Usage rows'} {p.usage}
                </p>
                {p.active && (
                  <p className="text-amber-300">
                    {migrationEngines[p.active.from]} → {migrationEngines[p.active.to]}
                  </p>
                )}
              </div>
              {p.active && p.active.from !== from ? (
                <span>{zh ? '已有其他替换，请先回退' : 'Restore the existing rule first'}</span>
              ) : (
                <button
                  className="rounded-lg border px-2 py-1 disabled:opacity-50"
                  type="button"
                  disabled={saving || (!p.active && !to)}
                  onClick={() => save(p, !!p.active)}
                >
                  {p.active ? (zh ? '回退替换' : 'Restore') : zh ? '仅替换此项目' : 'Switch this project'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
