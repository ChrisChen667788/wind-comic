'use client';
import { useEffect, useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import { mediaAreas, validPlan, type MediaPlan } from '@/lib/media-review';
import { diskSize } from '@/lib/export-space';
const date = (time: number) => new Date(time).toLocaleString('zh-CN', { hour12: false });
const labels: Record<number, string> = {
  409: '文件或引用已变更，或计划已过期。已撤销旧清单，请重新扫描。',
  422: '仅支持本机 SQLite 与本地文件。当前部署不会使用旧库判断引用。',
  423: '其他复核正在执行，请稍后重试。',
  403: '当前账号或演示环境不支持复核。',
  401: '请重新登录管理员账号。',
};
export function MediaReviewPanel() {
  const [plan, set] = useState<MediaPlan | null>(null);
  const [checked, choose] = useState<string[]>([]);
  const [limit, more] = useState(10);
  const [busy, wait] = useState(false);
  const [message, say] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!plan) return;
    const id = setTimeout(
      () => {
        set(null);
        choose([]);
        say('复核计划已过期，请重新扫描。');
      },
      Math.max(0, plan.until - Date.now()),
    );
    return () => clearTimeout(id);
  }, [plan]);
  async function run(id?: string) {
    if (active.current) return;
    const ctl = (active.current = new AbortController());
    const timer = setTimeout(() => ctl.abort(), 90000);
    wait(true);
    say('');
    if (!id) {
      set(null);
      choose([]);
      more(10);
    }
    try {
      const token = getToken();
      const res = await fetch('/api/admin/media-review', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-WC-Review': '1',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(id ? { action: 'confirm', id, token: plan?.token } : { action: 'scan' }),
        signal: ctl.signal,
      });
      if (!res.ok) throw Error(String(res.status));
      const data = await res.json();
      if (ctl.signal.aborted || !(data?.until > Date.now())) throw Error('409');
      if (id) {
        if (data.id !== id || data.until !== plan?.until) throw Error();
        choose((prev) => [...prev, id]);
        say('已确认这一项，文件仍在原处。');
      } else {
        if (!validPlan(data)) throw Error();
        set(data);
      }
    } catch (err) {
      set(null);
      choose([]);
      say(labels[Number((err as Error).message)] || '无法核对引用，已停止复核。请检查数据卷和服务状态。');
    } finally {
      clearTimeout(timer);
      active.current = null;
      wait(false);
    }
  }
  return (
    <section
      aria-label="媒体清理复核"
      className="my-4 rounded-xl border border-white/15 p-4 text-sm leading-6"
    >
      <h2 className="font-semibold">媒体清理复核</h2>
      <p className="my-2 text-white/80">
        扫描全库引用，按本地保留期列出候选。逐项确认只记录选择，不删除或移动文件。
      </p>
      <button
        type="button"
        className="min-h-11 rounded-md bg-amber-200 px-4 text-zinc-950 disabled:opacity-60"
        onClick={() => run()}
        disabled={busy}
      >
        {busy ? '正在复核…' : plan ? '重新扫描' : '扫描本地媒体'}
      </button>
      <p role="status">{message}</p>
      {plan && (
        <>
          <p className="mt-3">
            保护 {plan.protectedCount} 项 · 候选 {plan.items.length} 项 · 已确认 {checked.length} 项
          </p>
          <p className="text-xs leading-5 text-white/75">有效至 {date(plan.until)}。再次扫描将生成新计划。</p>
          {!!plan.blocked.length && (
            <p className="text-amber-200">
              没有识别到任何引用，跳过以下目录。{plan.blocked.map((a) => mediaAreas[a]).join('、')}
            </p>
          )}
          <ul>
            {plan.items.slice(0, limit).map((item) => (
              <li
                className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-3"
                key={item.id}
              >
                <div>
                  <p>
                    {mediaAreas[item.area]} · {item.ext.toUpperCase()} · {diskSize(item.bytes)}{' '}
                    <code className="text-xs">{item.id.slice(0, 10)}</code>
                  </p>
                  <p className="text-xs leading-5 text-white/80">
                    最近修改 {date(item.modified)}
                    <br />
                    最近扫描见引用 {item.lastSeen ? date(item.lastSeen) : '未知'}
                    <br />
                    保留 {item.days} 天，已于 {date(item.eligibleAt)} 到期
                  </p>
                </div>
                <button
                  type="button"
                  className="min-h-11 rounded-md border border-white/30 px-3"
                  disabled={busy || checked.includes(item.id)}
                  onClick={() => run(item.id)}
                >
                  {checked.includes(item.id) ? '已确认' : '确认这一项'}
                </button>
              </li>
            ))}
          </ul>
          {plan.items.length > limit && (
            <button type="button" className="mt-3 min-h-11 underline" onClick={() => more((n) => n + 10)}>
              显示更多
            </button>
          )}
        </>
      )}
    </section>
  );
}
