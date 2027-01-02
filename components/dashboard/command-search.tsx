'use client';
import { useEffect, useRef, useState, useId } from 'react';
import { useRouter } from 'next/navigation';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { getToken } from '@/lib/auth';
import { dashboardLabels } from '@/lib/dashboard-labels';
import { useWorkbenchLocale } from '@/hooks/use-workbench-text';
import { matchQuery, shortcuts, type SearchPage } from '@/lib/workbench-find';

export function CommandSearch({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const locale = useWorkbenchLocale();
  const t = dashboardLabels(locale);
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [open, toggle] = useState(false),
    [q, query] = useState(''),
    [offset, page] = useState(0),
    [index, select] = useState(0);
  const [result, set] = useState<SearchPage>(),
    [error, fail] = useState(false),
    [composing, compose] = useState(false);
  const id = useId();
  const term = q.trim();
  const commands =
    offset === 0
      ? shortcuts
          .filter(([name, , alias]) => matchQuery(term)(name, t(name), alias))
          .map(([name, href]) => ({ label: t(name), href, context: t('常用操作') }))
      : [];
  const items = [...commands, ...(result?.items ?? [])];
  function show() {
    if (!dialog.current || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
    previous.current = document.activeElement as HTMLElement;
    dialog.current.showModal();
    toggle(true);
    input.current?.focus();
  }
  function reset() {
    toggle(false);
    set(undefined);
    query('');
    page(0);
    select(0);
    fail(false);
    compose(false);
    if (previous.current?.isConnected) previous.current.focus({ preventScroll: true });
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        !(e.metaKey || e.ctrlKey) ||
        e.key.toLowerCase() !== 'k'
      )
        return;
      if (dialog.current?.open) {
        e.preventDefault();
        dialog.current.close();
        return;
      }
      if ((e.target as HTMLElement)?.closest?.('textarea,input,select,[contenteditable="true"]')) return;
      e.preventDefault();
      show();
    };
    function close() {
      dialog.current?.close();
    }
    function changed(e: StorageEvent) {
      if (!e.key || e.key === 'qfmj-user' || e.key === 'qfmj-token') close();
    }
    window.addEventListener('keydown', handler);
    window.addEventListener('storage', changed);
    document.addEventListener('visibilitychange', close);
    return () => {
      window.removeEventListener('keydown', handler);
      window.removeEventListener('storage', changed);
      document.removeEventListener('visibilitychange', close);
    };
  }, []);
  useEffect(() => {
    if (!open || !term || composing) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const token = getToken();
        if (!token) throw new Error();
        const res = await fetch('/api/workbench/find', {
          method: 'POST',
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: term, offset, locale }),
          cache: 'no-store',
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!Array.isArray(data.items) || getToken() !== token) throw new Error();
        if (!controller.signal.aborted) set(data);
      } catch {
        if (!controller.signal.aborted) fail(true);
      }
    }, 220);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, q, offset, composing, locale]);
  function turn(next: number) {
    select(0);
    page(next);
    set(undefined);
    fail(false);
    input.current?.focus();
  }
  function visit(i: number) {
    const item = items[i];
    if (!item) return;
    previous.current = null;
    dialog.current?.close();
    const target = new URL(item.href, location.origin);
    if (target.pathname === location.pathname && target.hash) {
      history.pushState(null, '', target.pathname + location.search + target.hash);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else router.push(item.href);
  }
  const status = error
    ? t('检索失败，请重试')
    : !term
      ? t('常用操作')
      : !result
        ? t('正在查找…')
        : !items.length
          ? t('本页没有匹配项')
          : t('匹配结果') + ' ' + items.length;
  return (
    <>
      <button
        title={t('全局搜索') + ' (Ctrl / ⌘ K)'}
        aria-label={t('全局搜索')}
        aria-keyshortcuts="Control+k Meta+k"
        type="button"
        onClick={show}
        className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-lg bg-zinc-900 px-2 text-white hover:bg-zinc-800 focus-visible:outline"
      >
        <MagnifyingGlass size={17} aria-hidden />
        {!compact && <kbd className="hidden text-xs sm:inline">⌘ K</kbd>}
      </button>
      <dialog
        ref={dialog}
        onClose={reset}
        aria-label={t('全局搜索')}
        className="fixed inset-0 m-auto max-h-[88dvh] w-[min(36rem,92vw)] rounded-2xl border border-white/15 bg-zinc-950 p-4 text-white backdrop:bg-black/70"
      >
        <div className="flex items-center gap-3">
          <input
            ref={input}
            role="combobox"
            aria-label={t('搜索项目、镜头、角色或任务')}
            autoComplete="off"
            aria-expanded={open}
            aria-controls={id}
            aria-activedescendant={items[index] ? id + '-' + index : undefined}
            className="min-h-11 min-w-0 flex-1 rounded-lg bg-white/10 px-3 text-base"
            placeholder={t('搜索项目、镜头、角色或任务')}
            value={q}
            maxLength={96}
            onCompositionStart={() => compose(true)}
            onCompositionEnd={() => compose(false)}
            onChange={(e) => {
              query(e.target.value);
              turn(0);
            }}
            onKeyDown={(e) => {
              if (composing || e.nativeEvent.isComposing || items.length === 0) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                visit(index);
                return;
              }
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              e.preventDefault();
              const i = (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
              select(i);
              document.getElementById(id + '-' + i)?.scrollIntoView({ block: 'nearest' });
            }}
          />
          <button className="min-h-11 px-1 text-xs" type="button" onClick={() => dialog.current?.close()}>
            Esc
          </button>
        </div>
        <div role="status" className="my-3 text-xs text-white/75">
          {status}
        </div>
        <ul role="listbox" aria-label={t('匹配结果')} id={id} className="max-h-[45dvh] overflow-y-auto">
          {items.map((r, i) => (
            <li
              id={id + '-' + i}
              role="option"
              key={r.href}
              aria-selected={i === index}
              onClick={() => visit(i)}
              className="cursor-pointer rounded-lg px-3 py-2 [overflow-wrap:anywhere] hover:bg-white/10 aria-selected:bg-amber-300/15 aria-selected:ring-1 aria-selected:ring-inset aria-selected:ring-amber-300/50"
            >
              <div className="text-sm font-semibold">{r.label}</div>
              <div className="text-xs text-white/70">{r.context}</div>
            </li>
          ))}
        </ul>
        {result?.limited && <p className="mt-2 text-xs">{t('结果较多，请缩小范围')}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-white/75">
          <span>
            ↑ ↓ {t('选择')} · Enter {t('打开')} · Esc {t('关闭')}
          </span>
          {offset > 0 && (
            <button type="button" className="min-h-11 px-2 text-amber-200" onClick={() => turn(offset - 12)}>
              {t('上一页')}
            </button>
          )}
          {result?.next != null && (
            <button type="button" className="min-h-11 px-2 text-amber-200" onClick={() => turn(result.next!)}>
              {t('继续查找')}
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
