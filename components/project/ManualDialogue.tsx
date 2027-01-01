'use client';
import { useEffect, useState } from 'react';
import { getToken } from '@/lib/auth';
type Props = { projectId: string; shotNumber: number; onSaved: () => void };
type Check = { revision: string; declaration: string; text: string; speaker: string };
function headers(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
}
const btn = 'rounded border border-white/20 px-2 py-1 disabled:opacity-40 hover:bg-white/10';
export function ManualDialogue({ projectId, shotNumber, onSaved }: Props) {
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [offset, setOffset] = useState('0');
  const [allowed, setAllowed] = useState(false);
  const [message, setMessage] = useState('');
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/manual-dialogue?shot=' + shotNumber;
  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  function reset() {
    setCheck(null);
    setFile(null);
    setAllowed(false);
    setOffset('0');
    setMessage('');
  }
  async function open() {
    setBusy(true);
    setMessage('');
    try {
      const reply = await fetch(endpoint, { headers: headers(), cache: 'no-store' });
      const data = await reply.json();
      if (!reply.ok) {
        setMessage(data.message);
        return;
      }
      setCheck(data);
    } catch {
      setMessage('无法核对原声。');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!file || busy || !allowed || !check) return;
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch(endpoint + '&offset=' + Number(offset), {
        method: 'POST',
        headers: {
          ...headers(),
          'Content-Type': 'application/octet-stream',
          'If-Match': check.revision,
          'X-Recording-Consent': 'project-dialogue-v1',
        },
        body: file,
      });
      const b = await r.json();
      if (!r.ok) {
        setMessage(b.message);
        return;
      }
      reset();
      setMessage('已另存。请在下方试听带入点的补录，采用后可选「补录前原声」撤回。');
      onSaved();
    } catch {
      setMessage('结果未确认，请先核对版本列表。');
    } finally {
      setBusy(false);
      setAllowed(false);
    }
  }
  return (
    <section
      aria-label={'镜 ' + shotNumber + ' 真人补录'}
      className="text-[11px] space-y-2 text-white/75 rounded-md bg-black/20 p-2"
    >
      {!check ? (
        <button className={btn} type="button" disabled={busy} onClick={open}>
          导入真人补录
        </button>
      ) : (
        <fieldset className="min-w-0 space-y-2" disabled={busy}>
          <p className="break-words text-white/90">
            镜 {shotNumber} · {check.speaker || '未标角色'} · {check.text}
          </p>
          <p>
            可先在浏览器预听。确认后才发送到工作室服务器的本地磁盘，不调用云存储或克隆。WAV / MP3，最大 16
            MB，含入点最长 60 秒。
          </p>
          <label className="inline-flex cursor-pointer flex-wrap gap-1 border border-white/20 rounded p-2 focus-within:ring-1 focus-within:ring-amber-300">
            <span className="text-[#E8C547]">{file ? '更换录音' : '选择录音'}</span>
            {file && (
              <span>
                {' '}
                · {file.name.split('.').pop()?.toUpperCase()} · {Math.ceil(file.size / 1024)} KB
              </span>
            )}
            <input
              className="sr-only"
              type="file"
              accept=".wav,.mp3,audio/wav,audio/mpeg"
              aria-label="选择补录文件"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setAllowed(false);
                setMessage('');
                if (f && (!f.size || f.size > 16 * 1024 * 1024 || !/\.(mp3|wav)$/i.test(f.name))) {
                  setMessage('请选择非空且不超过 16 MB 的 WAV 或 MP3 文件。');
                  setFile(null);
                  e.target.value = '';
                  return;
                }
                setFile(f);
              }}
            />
          </label>
          {preview && <audio className="w-full h-8" controls src={preview} aria-label="原文件预听" />}
          <label className="block">
            从镜头起点延后{' '}
            <input
              type="number"
              min={0}
              max={10000}
              className="w-16 rounded bg-white/10 p-1"
              aria-label="补录入点"
              value={offset}
              onChange={(e) => setOffset(e.target.value)}
            />{' '}
            毫秒
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={allowed}
              disabled={!file}
              onChange={(e) => setAllowed(e.target.checked)}
            />
            {check.declaration}
          </label>
          <div className="flex gap-2 flex-wrap">
            <button
              type="button"
              className={btn + ' text-[#E8C547]'}
              disabled={
                !allowed ||
                !file ||
                !offset ||
                !Number.isSafeInteger(Number(offset)) ||
                Number(offset) < 0 ||
                Number(offset) > 10000
              }
              onClick={save}
            >
              {busy ? '导入中…' : '发送并另存补录'}
            </button>
            <button type="button" className={btn} onClick={reset}>
              取消导入
            </button>
          </div>
        </fieldset>
      )}
      {message && (
        <p className="text-[#E8C547]" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
