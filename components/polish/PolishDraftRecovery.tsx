'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useCallback, useEffect, useState, useRef } from 'react';
import { isPrimaryScript } from '@/lib/script-asset';
import { reviewFits } from '@/lib/text-diff';
import DiffPanel from './DiffPanel';
import {
  draftConflict,
  polishDraftKey,
  parseDraft,
  draftLifetime,
  type PolishDraft,
} from '@/lib/polish-draft';

interface Source {
  assetId: string;
  revision: string;
  text: string;
}
interface Props {
  reader: string;
  projectId: string;
  current: Source;
  text: string;
  assemble: (data: unknown) => string;
  restore: (value: string) => void;
  disabled: boolean;
}
export default function PolishDraftRecovery({
  reader,
  projectId,
  current,
  text,
  assemble,
  restore,
  disabled,
}: Props) {
  const uiText = useWorkbenchText();
  const key = polishDraftKey(reader, projectId);
  const [draft, setDraft] = useState<PolishDraft | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [remote, setRemote] = useState<Source>(current);
  const [pending, setPending] = useState(false);
  const [compare, setCompare] = useState(false);
  const [verified, setVerified] = useState(true);
  const request = useRef(0);
  const conflict = !!draft && (draftConflict(draft, remote) || draftConflict(draft, current));
  const stale = draftConflict(current, remote);
  useEffect(() => {
    if (conflict || stale) setEnabled(false);
  }, [conflict, stale]);
  const different = text !== current.text && text !== draft?.text;
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      const saved = parseDraft(raw);
      if (raw && !saved) sessionStorage.removeItem(key);
      setDraft(saved);
      setReady(true);
    } catch {
      setMessage('本页无法读取暂存，请先复制正文。');
    }
    return () => {
      request.current++;
    };
  }, [key]);
  useEffect(() => {
    request.current++;
    setPending(false);
    setRemote(current);
    setVerified(true);
  }, [current.assetId, current.revision]);
  useEffect(() => {
    if (!draft) return;
    const expire = () => {
      setEnabled(false);
      setDraft(null);
      setCompare(false);
      setMessage('本页暂存已过期，请检查编辑区内容。');
      try {
        sessionStorage.removeItem(key);
      } catch {}
    };
    const id = setTimeout(expire, Math.max(0, draft.at + draftLifetime - Date.now()));
    return () => clearTimeout(id);
  }, [draft, key]);
  const check = useCallback(async () => {
    const seq = ++request.current;
    setPending(true);
    setVerified(false);
    try {
      const response = await fetch(
        '/api/assets?projectId=' + encodeURIComponent(projectId) + '&type=script',
        { cache: 'no-store' },
      );
      if (request.current !== seq) return;
      if ([401, 403, 404].includes(response.status)) {
        // Keep the owner's copy in session storage but remove access from this view.
        setEnabled(false);
        setReady(false);
        setCompare(false);
        setDraft(null);
        setMessage('登录或项目访问权限已变化，请重新登录后刷新页面。');
        return;
      }
      if (!response.ok) throw Error();
      const assets = await response.json();
      if (request.current !== seq) return;
      const asset = Array.isArray(assets)
        ? assets.find((row) => row && isPrimaryScript(row.name))
        : undefined;
      if (
        !asset ||
        asset.readerId !== reader ||
        typeof asset.scriptRevision !== 'string' ||
        !/^[a-f0-9]{64}$/.test(asset.scriptRevision) ||
        !asset.id
      ) {
        setEnabled(false);
        setReady(false);
        setCompare(false);
        setDraft(null);
        setMessage('账号或剧本已更换，请刷新页面后重新核对。');
        return;
      }
      setRemote({ assetId: asset.id, revision: asset.scriptRevision, text: assemble(asset.data) });
      setVerified(true);
      setMessage('');
    } catch {
      if (request.current === seq) {
        setEnabled(false);
        setMessage('暂时无法核对服务器。已暂停暂存，可下载留存。');
      }
    } finally {
      if (request.current === seq) setPending(false);
    }
  }, [reader, projectId, assemble]);
  useEffect(() => {
    function reconnect() {
      if (draft) void check();
    }
    function offline() {
      request.current++;
      setVerified(false);
      setPending(false);
    }
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', offline);
    };
  }, [check, draft !== null]);
  useEffect(() => {
    if (!enabled || !ready || pending || conflict || stale || !text.trim() || text === draft?.text) return;
    if (text.length > 32000) {
      setMessage('正文超过 32,000 个字符，未更新暂存。');
      return;
    }
    const value = { assetId: current.assetId, revision: current.revision, text, at: Date.now() };
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
      setDraft(value);
      setMessage('');
    } catch {
      setEnabled(false);
      setMessage('暂存失败，请检查浏览器存储空间或复制正文。');
    }
  }, [enabled, ready, pending, conflict, stale, key, current.assetId, current.revision, text, draft?.text]);
  function remove() {
    try {
      sessionStorage.removeItem(key);
      setDraft(null);
      setEnabled(false);
      setMessage('已清除本页暂存。');
      setCompare(false);
    } catch {
      setMessage('清除失败，请检查浏览器存储权限。');
    }
  }
  function download() {
    if (!draft || Date.now() - draft.at >= draftLifetime) return;
    const url = URL.createObjectURL(new Blob([draft.text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'polish-draft.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <section
      aria-label={uiText("本页原文暂存")}
      className="mb-4 rounded-lg border border-white/10 p-3 text-xs leading-relaxed"
    >
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={enabled && ready && !conflict && !stale}
          disabled={!ready || pending || conflict || stale || (!enabled && !!draft && draft.text !== text)}
          onChange={(e) => {
            setEnabled(e.target.checked);
            setMessage('');
          }}
        />
        {uiText("本标签页暂存原文（选填）")}
      </label>
      <p className="mt-1 text-white/70">
        {uiText("只暂存左侧正文，明文保存在当前浏览器标签页，会话结束或 24 小时后过期。共用设备请勿开启。清空编辑区不会清除暂存。")}
      </p>
      {pending && <p>{uiText("正在核对服务器，核对期间暂停更新暂存。")}</p>}
      {stale && !draft && <p>{uiText("服务器已更新，请先复制编辑区内容并刷新页面。")}</p>}
      {message && (
        <p role="status" className="text-amber-200">
          {message}
        </p>
      )}
      {draft && ready && (
        <>
          <p className="mt-1">
            {uiText("暂存")} {draft.text.length} {uiText("字 ·")} {new Date(draft.at).toLocaleString()}
          </p>
          {conflict && (
            <p role="alert" className="text-amber-200">
              {uiText("服务器版本已变化。两份内容均已保留，请对比或将暂存另存为文件。")}
            </p>
          )}
          {!verified && !pending && <p>{uiText("未核对服务器最新状态。")}</p>}
          {different && !enabled && <p>{uiText("编辑区也有改动，为保留两份内容，请先下载暂存。")}</p>}
          <div className="flex flex-wrap gap-x-3">
            <button
              type="button"
              className="min-h-9 underline"
              disabled={pending}
              onClick={() => void check()}
            >
              {pending ? uiText("正在核对…") : uiText("核对服务器")}
            </button>
            <button
              type="button"
              className="min-h-9 underline"
              aria-expanded={compare}
              onClick={() => setCompare(!compare)}
            >
              {compare ? uiText("收起对比") : uiText("对比服务器与暂存")}
            </button>
            <button type="button" className="min-h-9 underline" onClick={download}>
              {uiText("另存暂存稿")}
            </button>
            {text !== draft.text && (
              <button
                type="button"
                className="min-h-9 underline disabled:opacity-40"
                disabled={!!conflict || !verified || different || pending || disabled}
                onClick={() => restore(draft.text)}
              >
                {uiText("恢复到编辑区")}
              </button>
            )}
            <button
              type="button"
              className="min-h-9 underline"
              onClick={() => {
                if (window.confirm(uiText("只清除本页暂存？编辑区和项目内容不变。"))) remove();
              }}
            >
              {uiText("清除暂存")}
            </button>
          </div>
          {compare && (
            <>
              <p>{uiText("左侧为最近读取的服务器原文，右侧为本页暂存。润色历史或其他项目字段更新也会触发版本差异。")}</p>
              {reviewFits(remote.text, draft.text) ? (
                <DiffPanel
                  before={remote.text}
                  after={draft.text}
                  maxHeight="35vh"
                  labels={['服务器原文', '本页暂存']}
                />
              ) : (
                <>
                  <p>{uiText("行数过多，改为并排展示全文。")}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <label>
                      {uiText("服务器原文")}
                      <textarea className="w-full h-48" readOnly value={remote.text} />
                    </label>
                    <label>
                      {uiText("本页暂存")}
                      <textarea className="w-full h-48" readOnly value={draft.text} />
                    </label>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
