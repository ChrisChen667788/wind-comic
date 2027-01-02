'use client';
import { useEffect, useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import {
  deploymentRows,
  deploymentStates,
  isDeploymentReport,
  type CheckName,
  type CheckValue,
  type DeploymentReport,
} from '@/lib/deployment-report';

const advice: Record<CheckValue['state'], string> = {
  ok: '',
  fallback: '指定的工具不可用，当前使用其他可执行文件。请检查容器内配置。',
  absent: '尚未保存本地素材。请先确认素材卷已挂载，再尝试写入。',
  missing: '请核对卷挂载或安装对应工具后重试。',
  denied: '核对挂载读写模式及应用进程的读写、进入目录权限。',
  wrongType: '应挂载目录。请先备份原文件，再修正挂载目标。',
  noSpace: '先暂停导出，核对剩余容量和可清理的临时文件。',
  capacityUnknown: '无法读取可用容量，请在宿主机核对配额。',
  unreachable: '检查数据库连接及服务状态，勿将连接串贴到公开日志。',
  driverMismatch: '数据库设置与实际驱动不符，请核对部署配置后重启。',
  unknown: '当前未能确认，请在部署机器上检查。',
};
function space(bytes: number) {
  if (!bytes) return '0 B';
  if (bytes < 1024 * 1024) return '< 1 MiB';
  if (bytes < 1024 ** 3) return Math.floor(bytes / 1024 ** 2) + ' MiB';
  return (Math.floor((bytes / 1024 ** 3) * 10) / 10).toFixed(1) + ' GiB';
}
export function DeploymentPanel() {
  const [report, show] = useState<DeploymentReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, say] = useState('');
  const [denied, block] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  async function check() {
    if (active.current) return;
    const controller = (active.current = new AbortController());
    const timer = setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    show(null);
    say('');
    try {
      const token = getToken();
      const res = await fetch('/api/admin/deployment', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      if (active.current !== controller) return;
      if (res.status === 401 || res.status === 403) {
        block(true);
        return;
      }
      if (!res.ok) throw new Error();
      const next = await res.json();
      if (!isDeploymentReport(next) || controller.signal.aborted) throw new Error();
      if (active.current === controller) show(next);
    } catch {
      if (active.current === controller) say('未能读取部署状态。请检查服务健康状态后重试。');
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }
  if (denied) return <p role="alert">仅已登录的管理员可核对部署状态。</p>;
  const attention = report
    ? Object.values(deploymentRows).length -
      Object.keys(deploymentRows).filter((k) => report.checks[k as CheckName].state === 'ok').length
    : 0;
  return (
    <section
      aria-label="部署预检"
      className="mb-4 rounded-xl border border-white/15 bg-zinc-950 p-4 text-sm leading-6 text-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">部署预检</h3>
        <button
          type="button"
          onClick={check}
          disabled={loading}
          className="min-h-10 rounded-lg border border-amber-300 px-3 text-amber-200 disabled:opacity-60"
        >
          {loading ? '检查中…' : report ? '重新检查' : '检查本机部署'}
        </button>
      </div>
      <p className="mt-2 text-xs leading-5 text-white/75">
        只读检查，不试写、不运行转码或调用模型。多个目录可能共用磁盘，容量不能相加。
      </p>
      {message && (
        <p role="alert" className="mt-2 text-amber-200">
          {message}
        </p>
      )}
      {report && (
        <>
          <p className="my-3 font-medium" role="status">
            {report.driver === 'postgres' ? 'PostgreSQL' : 'SQLite'} ·{' '}
            {attention ? attention + ' 项需要核对' : '本次检查的 6 项均可用'}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {(Object.keys(deploymentRows) as CheckName[]).map((k) => {
              const { state, freeBytes } = report.checks[k];
              return (
                <li key={k} className="rounded-lg border border-white/15 bg-white/5 p-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>{deploymentRows[k]}</span>
                    <b className={state === 'ok' ? 'text-emerald-200' : 'text-amber-200'}>
                      {state === 'ok' ? '✓ ' : '! '}
                      {deploymentStates[state]}
                    </b>
                  </div>
                  {freeBytes !== undefined && (
                    <p className="text-xs tabular-nums text-white/80">可用 {space(freeBytes)}</p>
                  )}
                  {advice[state] && <p className="mt-1 text-xs leading-5 text-white/75">{advice[state]}</p>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
