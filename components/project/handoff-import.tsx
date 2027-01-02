'use client';

import { TrialPackages } from './trial-packages';
import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useState, useRef } from 'react';
import { getStoredUser, getToken } from '@/lib/auth';
import { checkHandoff, maxPackageBytes, HandoffCheckError } from '@/lib/handoff-check';

type Plan = {
  index: string;
  files: Map<string, Uint8Array>;
  key: string;
  id: string;
  owner: string;
  started: boolean;
  saved: number;
};
const account = () => String(getStoredUser()?.id || '');
function prior(key: string) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    if (value?.until > Date.now() && typeof value.id === 'string') return value.id as string;
    localStorage.removeItem(key);
  } catch {}
}
function remember(p: Plan, remove = false) {
  if (!p.owner) return false;
  try {
    if (remove) localStorage.removeItem(p.key);
    else localStorage.setItem(p.key, JSON.stringify({ id: p.id, until: Date.now() + 86400000 }));
    return true;
  } catch {
    return false;
  }
}
class TransferError extends Error {}
class FileError extends TransferError {}
class MissingSession extends TransferError {}

export function HandoffImport({ onCreated }: { onCreated: (id: string) => void }) {
  const uiText = useWorkbenchText();
  const [preparing, setPreparing] = useState(false);
  const [selected, setSelected] = useState<Plan>();
  const [failures, setFailures] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [canPause, setCanPause] = useState(false);
  const [volatile, setVolatile] = useState(false);
  const pending = useRef(false);
  const pause = useRef(false);
  async function preview(file: File) {
    if (pending.current) return;
    pending.current = true;
    setSelected(undefined);
    setStatus('正在本机检查…');
    setBusy(true);
    setVolatile(false);
    setFailures([]);
    try {
      if (file.size > maxPackageBytes) throw new HandoffCheckError('size');
      const owner = account();
      const { index, files } = await checkHandoff(new Uint8Array(await file.arrayBuffer()));
      if (!globalThis.crypto?.subtle) throw new HandoffCheckError('crypto');
      const json = JSON.stringify(index);
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
      const key =
        'wind:handoff:v1:' +
        owner +
        ':' +
        Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
      const old = owner ? prior(key) : undefined;
      const missing = index.media.filter((m) => m.state !== 'ready').length;
      setStatus(
        '「' +
          (index.title || '交接项目') +
          '」 · ' +
          index.shots.length +
          ' 镜，' +
          files.size +
          ' 个媒体文件，未附 ' +
          missing +
          ' 条引用，已隐去 ' +
          index.withheld +
          ' 个文本字段。' +
          (index.version === 2 ? ' 将恢复 ' + index.subtitleEdits.length + ' 条时间线字幕修订。' : '') +
          (old ? ' 找到未确认的导入记录，继续时会先核对已保存的文件和项目回执。' : ''),
      );
      setSelected({
        index: json,
        files,
        key,
        owner,
        id: old || crypto.randomUUID(),
        started: !!old,
        saved: 0,
      });
    } catch (e) {
      setStatus(e instanceof HandoffCheckError ? e.message : '无法读取文件。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function upload(cancel = false) {
    if (!selected || pending.current) return;
    const p = selected;
    const errors: string[] = [];
    setFailures([]);
    const token = getToken();
    pending.current = true;
    pause.current = false;
    setBusy(true);
    setCanPause(!cancel);
    setSelected({ ...p, started: true });
    setStatus(cancel ? '正在撤销导入…' : '正在核对已保存的素材及项目回执…');
    let current = '';
    let count = p.saved;
    const checkUser = () => {
      if (account() !== p.owner || token !== getToken())
        throw new TransferError('登录状态已变化，请切回原账号并重新选择交接包。');
    };
    async function send(method: string, body?: BodyInit, name?: string) {
      checkUser();
      const res = await fetch('/api/projects/import-handoff/checkpoint', {
        method,
        body,
        headers: {
          'X-Wind-Import': 'resume-copy',
          'X-Wind-Session': p.id,
          ...(p.started && method === 'POST' ? { 'X-Wind-Continue': '1' } : {}),
          ...(name ? { 'X-Wind-File': name } : {}),
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
      });
      checkUser();
      if (!res.ok) {
        if (res.status === 422) throw new TransferError('已保存的素材完整性异常，请管理员核查存储。');
        const msg =
          res.status === 401
            ? '请先登录原账号。'
            : res.status === 429
              ? '其他任务正在处理，请稍后继续。'
              : res.status === 413
                ? '文件超过上传限制。'
                : res.status === 400
                  ? '媒体校验失败，请检查原件。'
                  : res.status === 409
                    ? '正在处理或素材尚未齐全，请稍后继续核对。'
                    : '保存中断，请核对存储后继续。';
        if (method === 'POST' && res.status === 404)
          throw new MissingSession('导入记录不存在或已过期。请先核对项目列表，确认后再新建。');
        if (method === 'PUT' && [400, 413, 503].includes(res.status)) throw new FileError(msg);
        throw new TransferError(msg);
      }
      return res.json();
    }
    function complete(id: string) {
      if (!id || typeof id !== 'string') throw Error();
      remember(p, true);
      setSelected(undefined);
      setStatus('副本已创建。');
      onCreated(id);
    }
    try {
      checkUser();
      if (cancel) {
        const outcome = await send('DELETE');
        if (outcome.projectId) return complete(outcome.projectId);
        if (!outcome.cancelled) throw Error();
        remember(p, true);
        setSelected(undefined);
        setStatus('已撤销导入，原项目和已保存的共享文件均保留。');
        return;
      }
      setVolatile(!remember(p));
      const progress = await send('POST', p.index);
      if (progress.projectId) return complete(progress.projectId);
      const saved = new Set<string>(progress.saved);
      count = saved.size;
      let number = 0;
      for (const [name, content] of p.files) {
        number++;
        if (saved.has(name)) continue;
        if (pause.current) break;
        current = '素材 ' + number + '/' + p.files.size + '（' + name.slice(6, 14) + '）';
        setStatus('正在保存' + current);
        let result;
        try {
          result = await send('PUT', Uint8Array.from(content), name);
        } catch (error) {
          if (!(error instanceof FileError)) throw error;
          errors.push(current + ' · ' + error.message);
          setFailures([...errors]);
          current = '';
          continue;
        }
        if (result.projectId) return complete(result.projectId);
        if (!result.saved?.includes(name)) throw Error();
        count = result.saved.length;
        remember(p);
        current = '';
      }
      if (errors.length) {
        setSelected({ ...p, started: true, saved: count });
        setStatus(
          '已保存 ' + count + '/' + p.files.size + ' 个素材，' + errors.length + ' 个失败。继续时只补缺件。',
        );
        return;
      }
      if (pause.current) {
        setSelected({ ...p, started: true, saved: count });
        setStatus('已暂停，已保存 ' + count + '/' + p.files.size + ' 个素材。继续时会核对已保存的文件。');
        return;
      }
      setCanPause(false);
      setStatus('素材已保存，正在创建项目…');
      const outcome = await send('PATCH', p.index);
      complete(outcome.projectId);
    } catch (e) {
      if (e instanceof MissingSession) {
        remember(p, true);
        setSelected({ ...p, id: crypto.randomUUID(), started: false, saved: 0 });
        setStatus(e.message);
        return;
      }
      setSelected({ ...p, started: true, saved: count });
      setStatus(
        (current ? current + '未确认。' : '') +
          (e instanceof TransferError ? e.message : '未收到完整回执，请继续核对。') +
          ' 已确认 ' +
          count +
          '/' +
          p.files.size +
          ' 个素材。',
      );
    } finally {
      pending.current = false;
      setBusy(false);
      setCanPause(false);
    }
  }
  return (
    <details className="mb-4 rounded-lg border border-white/10 p-3 text-sm leading-relaxed">
      <summary className="cursor-pointer">{uiText("从交接包新建项目")}</summary>
      <p className="mt-2 opacity-75">
        {uiText("先在本机预览。确认后分批上传到当前工作室及其媒体存储。同名项目会保留。中断后请在 24 小时内用同一浏览器和账号重新选择原 ZIP。")}
      </p>
      <label className="cursor-pointer underline focus-within:outline">
        {uiText("选择 ZIP")}
        <input
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          disabled={busy || preparing}
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (f) void preview(f);
          }}
        />
      </label>
      {!selected && <TrialPackages preview={preview} disabled={busy} preparing={setPreparing} />}
      <p role="status" className="break-words">
        {status}
      </p>
      {failures.length > 0 && (
        <ul aria-label={uiText("未完成的素材")} className="my-2 max-h-40 overflow-y-auto break-words text-sm">
          {failures.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {selected && volatile && <p>{uiText("浏览器未记录此次导入，刷新前请先完成或撤销。")}</p>}
      {selected && (
        <div className="mt-2 flex flex-wrap gap-2">
          {canPause ? (
            <button
              type="button"
              className="cinema-btn"
              onClick={() => {
                pause.current = true;
                setStatus('当前文件保存后暂停…');
              }}
            >
              {uiText("暂停导入")}
            </button>
          ) : (
            <button
              type="button"
              className="cinema-btn cinema-btn-primary"
              disabled={busy}
              onClick={() => void upload()}
            >
              {selected.started ? uiText("继续导入") : uiText("导入为新项目")}
            </button>
          )}
          <button
            type="button"
            className="cinema-btn"
            disabled={busy}
            onClick={() => {
              if (selected.started) void upload(true);
              else {
                setSelected(undefined);
                setStatus('');
              }
            }}
          >
            {selected.started ? uiText("撤销导入") : uiText("取消")}
          </button>
        </div>
      )}
      {selected?.started && (
        <p className="text-xs opacity-75">
          {uiText("撤销会移除未完成的导入记录。已经创建的项目和可能共用的文件会保留。")}
        </p>
      )}
    </details>
  );
}
