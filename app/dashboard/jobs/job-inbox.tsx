'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { getToken } from '@/lib/auth';
import { inboxGroups, type InboxChange, type InboxItem, type InboxGroup } from '@/lib/job-inbox';

const groups: Record<InboxGroup, string> = {
  episode: '项目 / 集',
  shot: '镜头',
  stage: '工序',
  handler: '处理人',
};
const field = 'max-w-full rounded-lg border border-white/20 bg-neutral-900 px-2 py-2 text-white';
const button = 'min-h-9 rounded-lg border border-white/20 px-3 py-1 disabled:opacity-50';
const endpoint = '/api/pipeline-jobs/inbox';
function headers(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
}

export function JobInbox({ onAccessChange }: { onAccessChange?: () => void } = {}) {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [group, setGroup] = useState<InboxGroup>('episode');
  const [filter, setFilter] = useState('all');
  const [message, setMessage] = useState('');
  const [offset, move] = useState(0);
  const [more, setMore] = useState(false);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const seq = useRef(0);
  const saving = useRef(false);
  const reading = useRef(false);
  const refresh = useCallback(
    async (notice = '', background = false) => {
      // Do not discard a slow response on every poll. Manual refresh can still supersede it.
      if (saving.current || (background && reading.current)) return;
      reading.current = true;
      const id = ++seq.current;
      try {
        const res = await fetch(endpoint + '?offset=' + offset, { headers: headers(), cache: 'no-store' });
        if (!res.ok) {
          if (id === seq.current && [401, 403, 404].includes(res.status)) onAccessChange?.();
          throw Error();
        }
        const page = await res.json();
        if (!Array.isArray(page?.items)) throw Error();
        if (id !== seq.current) return;
        setItems(page.items);
        setMore(!!page.more);
        setMessage(notice);
        setReady(true);
      } catch {
        if (id !== seq.current) return;
        setItems([]);
        setMore(false);
        setReady(false);
        setMessage('收件箱暂时无法读取，请检查登录状态并刷新。');
      } finally {
        if (id === seq.current) reading.current = false;
      }
    },
    [offset, onAccessChange],
  );
  useEffect(() => {
    setReady(false);
    setItems([]);
    setMessage('');
    void refresh();
    const timer = setInterval(() => void refresh('', true), 15000);
    return () => {
      seq.current++;
      clearInterval(timer);
    };
  }, [refresh]);
  async function change(item: InboxItem, next: Partial<Pick<InboxItem, 'handler' | 'read'>>) {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    seq.current++;
    reading.current = false;
    const { id, projectId, version, read, handler, revision } = item;
    const body: InboxChange = { id, projectId, version, read, handler, revision, ...next };
    let notice = '';
    let denied = false;
    let conflict = false;
    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      denied = [401, 403, 404].includes(response.status);
      conflict = response.status === 409;
      if (denied || conflict) {
        onAccessChange?.();
        // A conflict can also mean a project was transferred. Hide stale names
        // and links before waiting for any follow-up request.
        setItems([]);
        setMore(false);
        setReady(false);
        notice = denied
          ? '登录或访问权限已变化。本次修改未保存，请检查权限后刷新。'
          : '任务或处理权限已变化，本次修改未保存。请重新核对。';
        setMessage(notice);
      } else if (!response.ok) throw Error();
    } catch {
      notice = '修改结果暂时无法确认，请查看刷新后的状态。';
    } finally {
      saving.current = false;
      if (!denied) {
        // Let manual refresh supersede a stalled read after a conflict. For
        // normal saves, keep edits disabled until the new revision arrives.
        if (conflict) void refresh(notice);
        else await refresh(notice);
      }
      setPending(false);
    }
  }
  const visible = items.filter(
    (x) => filter === 'all' || (filter === 'unread' ? !x.read : filter === x.kind),
  );
  const sections = inboxGroups(visible, group);
  return (
    <section
      aria-label="项目任务收件箱"
      className="mb-5 space-y-3 rounded-2xl border border-white/15 bg-white/[.03] p-4 text-xs text-white"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">项目任务收件箱</h2>
        {ready && (
          <span>
            本页未读 {items.filter((x) => !x.read).length} / {items.length}
          </span>
        )}
        <button type="button" className={button} disabled={pending} onClick={() => void refresh()}>
          刷新收件箱
        </button>
      </div>
      <p className="leading-relaxed text-white/70">
        只显示自己项目的失败任务和待核回执。处理人仅供自己跟进，不会发送消息。标为已读不会重投任务或确认扣费。
      </p>
      <div className="flex flex-wrap gap-2">
        <label>
          分组{' '}
          <select className={field} value={group} onChange={(e) => setGroup(e.target.value as InboxGroup)}>
            {Object.entries(groups).map(([value, name]) => (
              <option value={value} key={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          筛选{' '}
          <select className={field} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">本页全部</option>
            <option value="unread">只看未读</option>
            <option value="review">待核回执</option>
            <option value="failed">队列失败</option>
          </select>
        </label>
      </div>
      {message && (
        <p role="alert" className="text-amber-200">
          {message}
        </p>
      )}
      {!ready && !message && <p>正在读取…</p>}
      {ready && !visible.length && (
        <p className="text-white/80">
          {items.length ? '本页没有符合筛选条件的任务。' : '本页没有待核回执或失败任务。'}
        </p>
      )}
      {sections.map((section) => (
        <div key={section.key}>
          <h3 className="mb-2 break-words text-sm font-medium">
            {section.label} · {section.items.length}
          </h3>
          <ul className="divide-y divide-white/10 rounded-xl bg-black/25 px-3">
            {section.items.map((item) => (
              <li key={item.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className={item.read ? 'text-white/60' : 'text-amber-200'}>
                    {item.read ? '已读' : '未读'}
                  </strong>
                  <span>{item.kind === 'review' ? '视频受理情况待核对' : '失败 · ' + item.stage}</span>
                  {item.reason && <span className="text-rose-200">{item.reason}</span>}
                  <time className="text-white/70" dateTime={item.updated}>
                    {new Date(item.updated).toLocaleString()}
                  </time>
                </div>
                <p className="break-words">
                  {item.title}
                  {item.episode ? ' · 第 ' + item.episode + ' 集' : ''} ·{' '}
                  {item.shots.length ? '镜头 ' + item.shots.join('、') : '全片'}
                </p>
                {item.kind === 'review' && (
                  <p className="leading-relaxed text-amber-100">
                    请先到项目监看台核对受理记录，避免重复提交。
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="min-w-0">
                    处理人{' '}
                    <select
                      className={field}
                      disabled={pending}
                      value={item.handler}
                      onChange={(e) => void change(item, { handler: e.target.value })}
                    >
                      <option value="">未指定</option>
                      {item.choices.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className={button}
                    disabled={pending}
                    onClick={() => void change(item, { read: !item.read })}
                  >
                    {item.read ? '标为未读' : '标为已读'}
                  </button>
                  <Link
                    className="inline-flex min-h-9 items-center text-amber-200 underline"
                    href={'/projects/' + encodeURIComponent(item.projectId)}
                  >
                    打开项目
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {(more || offset > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            className={button}
            type="button"
            disabled={!offset || pending}
            onClick={() => move(offset - 100)}
          >
            上一页
          </button>
          <span>第 {offset / 100 + 1} 页</span>
          <button
            className={button}
            type="button"
            disabled={!ready || !more || pending}
            onClick={() => move(offset + 100)}
          >
            下一页
          </button>
        </div>
      )}
    </section>
  );
}
