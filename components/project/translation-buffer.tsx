'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { History } from '@/lib/language-editions';
import { translationBufferLifetime, parseTranslationBuffer, translationKey, type TranslationBuffer } from '@/lib/translation-buffer';

export type BufferContext = {
  projectId: string;
  scope?: string;
  revision: string;
  edition: string;
  lang: string;
  compare: number;
  onDenied: () => void;
};
type Status = 'ready' | 'offline' | 'checking' | 'conflict' | 'unknown';
const messages = {
  ready: '已读取服务器版本。暂存不会自动提交。',
  offline: '已离线，可以继续输入。联网后只核对版本。',
  checking: '正在核对服务器版本，可继续输入。',
  conflict: '服务器版本已变化。请复制改稿或保留暂存，取消编辑后刷新版本记录再核对。',
  unknown: '暂时无法核对服务器，请保留译句后再试。',
};
export function useTranslationBuffer(
  { projectId, scope, revision, edition, lang, onDenied, compare }: BufferContext,
  line: string,
) {
  const key = scope ? translationKey({ scope, edition, lang, line }) : '';
  const [status, change] = useState<Status>('ready');
  const [expired, setExpired] = useState(false);
  const [enabled, enable] = useState(false);
  const [saved, show] = useState<TranslationBuffer | null>(null);
  const [error, fail] = useState('');
  const [server, setServer] = useState<{ source: string; target: string } | null>(null);
  const previous = useRef<string[] | undefined>(undefined);
  const [tick, retry] = useState(0);
  const deny = useRef(onDenied);
  useEffect(() => {
    deny.current = onDenied;
  }, [onDenied]);

  useEffect(() => {
    if (!key) return;
    try {
      const raw = sessionStorage.getItem(key);
      const existing = parseTranslationBuffer(raw);
      if (raw && !existing) sessionStorage.removeItem(key);
      previous.current = existing?.before;
      show(existing);
    } catch {
      fail('无法读取本页暂存，请手动复制译句。');
    }
  }, [key]);

  // Clocks pause while tabs sleep. Revalidate on use as well as on wake.
  const expire = useCallback(() => {
    if (!key || !saved) return false;
    const now = Date.now();
    if (saved.at <= now && now - saved.at < translationBufferLifetime) return false;
    enable(false);
    setExpired(true);
    previous.current = undefined;
    show(null);
    try {
      const raw = sessionStorage.getItem(key);
      const newer = parseTranslationBuffer(raw, now);
      if (newer) {
        setExpired(false);
        previous.current = newer.before;
        show(newer);
      } else if (raw !== null) {
        sessionStorage.removeItem(key);
      }
      fail('');
    } catch {
      fail('暂存已过期，无法清除本页副本。请关闭此标签页。');
    }
    return true;
  }, [key, saved]);

  useEffect(() => {
    if (!saved || !key) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      if (expire()) return;
      timer = setTimeout(check, Math.max(1, saved.at + translationBufferLifetime - Date.now()));
    };
    check();
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [key, saved, expire]);

  useEffect(() => {
    let active: AbortController | undefined;
    function offline() {
      active?.abort();
      active = undefined;
      change('offline');
    }
    async function verify() {
      if (!navigator.onLine) {
        offline();
        return;
      }
      active?.abort();
      const request = (active = new AbortController());
      const timer = setTimeout(() => request.abort(), 15000);
      change('checking');
      try {
        const res = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/localize', {
          method: 'GET',
          cache: 'no-store',
          signal: request.signal,
        });
        if (active !== request) return;
        if ([401, 403, 404].includes(res.status)) {
          deny.current();
          return;
        }
        if (!res.ok) throw new Error();
        const history: History = await res.json();
        if (active !== request) return;
        if (request.signal.aborted) throw new Error();
        if (!history || history.draftScope !== scope) {
          deny.current();
          return;
        }
        if (!Array.isArray(history.editions) || !history.revision) throw new Error();
        const entry = history.editions.find((row) => row.id === edition && row.lang === lang);
        const current = entry?.lines.find((row) => row.key === line);
        if (history.revision !== revision || !history.masterAvailable || !current || entry?.legacy) {
          const newest = history.editions
            .find((row) => row.lang === lang && !row.legacy)
            ?.lines.find((row) => row.key === line);
          setServer({
            source: current?.current || newest?.current || '原句已移除',
            target: newest?.target || '最新版本没有对应译句',
          });
          change('conflict');
        } else {
          setServer(null);
          change('ready');
        }
      } catch {
        if (active === request) change('unknown');
      } finally {
        clearTimeout(timer);
        if (active === request) active = undefined;
      }
    }
    if (!navigator.onLine) offline();
    else if (tick || compare) void verify();
    window.addEventListener('online', verify);
    window.addEventListener('offline', offline);
    return () => {
      active?.abort();
      active = undefined;
      window.removeEventListener('online', verify);
      window.removeEventListener('offline', offline);
    };
  }, [projectId, key, edition, line, lang, scope, revision, tick, compare]);

  function store(segments: string[]) {
    if (expire()) return;
    if (!key) return;
    if ((status === 'checking' || status === 'conflict' || status === 'unknown') && !previous.current && saved)
      previous.current = saved.segments;
    const copy = { segments, revision, at: Date.now(), before: previous.current };
    try {
      const raw = JSON.stringify(copy);
      if (!parseTranslationBuffer(raw, copy.at)) throw new Error();
      sessionStorage.setItem(key, raw);
      show(copy);
      fail('');
      setExpired(false);
      enable(true);
    } catch {
      enable(false);
      fail('暂存失败，请复制编辑区内容。之前的暂存仍保留。');
    }
  }
  function clear() {
    try {
      sessionStorage.removeItem(key);
      previous.current = undefined;
      show(null);
      enable(false);
      fail('');
    } catch {
      fail('未能清除暂存，请关闭此标签页。');
    }
  }
  return {
    blocked: status !== 'ready',
    writing: (next: string[]) => {
      if (enabled) store(next);
    },
    controls: (segments: string[], restore: (next: string[]) => void) => {
      const button = 'rounded-lg border border-white/30 px-2 py-2 text-xs';
      const restoreCopy = (values: string[]) => {
        if (expire()) return;
        if (
          segments.join('\n') !== values.join('\n') &&
          !window.confirm('将暂存放入编辑区并替换当前输入？不会提交到服务器。')
        )
          return;
        if (expire()) return;
        enable(false);
        restore(values.slice());
      };
      return (
        <div
          aria-label="译句断网保护"
          role="group"
          className="space-y-2 rounded-lg border border-white/15 p-3 text-xs leading-5 [overflow-wrap:anywhere]"
        >
          <p role="status">
            {messages[status]}
            {expired && ' 本页暂存已到期，当前输入仍在。要继续暂存，请重新开启。'}
          </p>
          {status === 'unknown' && (
            <button type="button" className={button} onClick={() => retry((n) => n + 1)}>
              重新核对
            </button>
          )}
          {server && (
            <div className="grid gap-2 whitespace-pre-wrap sm:grid-cols-2">
              <p>
                服务器当前原句
                <br />
                {server.source}
              </p>
              <p>
                最新译稿对应句
                <br />
                {server.target}
              </p>
            </div>
          )}
          {key && (
            <>
              <p>
                仅在本标签页明文保留译句，最后一次暂存 24 小时后失效。共用设备请勿启用。另存新版本后可在原版本清除暂存。
              </p>
              {enabled ? (
                <button type="button" className={button} onClick={() => enable(false)}>
                  暂停本页暂存
                </button>
              ) : (
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    if (saved && !window.confirm('以当前译句继续暂存？将替换之前的暂存。')) return;
                    store(segments);
                  }}
                >
                  {saved ? '以当前输入继续暂存' : '开启本页暂存'}
                </button>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {saved && (
            <>
              {saved.revision !== revision && (
                <p className="text-amber-200">暂存基于其他版本，请逐句核对后再使用。</p>
              )}
              {(!enabled || server) && (
                <details>
                  <summary className="cursor-pointer">查看暂存译句</summary>
                  <p className="whitespace-pre-wrap">{saved.segments.join('\n')}</p>
                  <button type="button" className={button} onClick={() => restoreCopy(saved.segments)}>
                    放入编辑区
                  </button>
                </details>
              )}
              {saved.before && (
                <details>
                  <summary className="cursor-pointer">查看核对前的暂存</summary>
                  <p className="whitespace-pre-wrap">{saved.before.join('\n')}</p>
                  <button type="button" className={button} onClick={() => restoreCopy(saved.before!)}>
                    恢复核对前的译句
                  </button>
                </details>
              )}
              <button
                type="button"
                className={button + ' ml-1'}
                onClick={() => {
                  if (window.confirm('仅清除本标签页的译句暂存？')) clear();
                }}
              >
                清除译句暂存
              </button>
            </>
          )}
        </div>
      );
    },
  };
}
