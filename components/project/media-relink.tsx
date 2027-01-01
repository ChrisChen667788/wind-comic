'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { getToken } from '@/lib/auth';
import { maxRelinkBytes, type RelinkScan, type RelinkTarget } from '@/lib/media-relink-format';

type Match = { file: File; target: RelinkTarget };
const kinds: Record<string, string> = {
  storyboard: '分镜',
  video: '视频',
  final_video: '成片',
  character: '角色',
  prop: '道具',
  scene: '场景',
  audio: '音频',
  voice: '配音',
  music: '音乐',
  cover: '封面',
  sfx: '音效',
};
const label = (t: RelinkTarget) =>
  (t.shot ? '镜头 ' + t.shot + ' · ' : '') +
  (kinds[t.kind] || '素材') +
  ' · 版本 ' +
  t.version +
  ' · 文件 ' +
  (t.slot + 1);
async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
async function matchFiles(files: File[], targets: RelinkTarget[], signal: AbortSignal) {
  const byHash = new Map<string, File>();
  let skipped = 0;
  for (const file of files) {
    signal.throwIfAborted();
    if (file.size === 0 || file.size > maxRelinkBytes) {
      skipped++;
      continue;
    }
    const hash = await digest(await file.arrayBuffer());
    for (const value of [hash, hash.slice(0, 32)]) {
      byHash.set(await digest(new TextEncoder().encode(value).buffer), file);
    }
  }
  const matches: Match[] = [];
  for (const target of targets) {
    const file = byHash.get(target.match);
    if (file && (target.bytes === null || file.size === target.bytes)) matches.push({ target, file });
  }
  return { matches, skipped };
}
function Candidate({ file }: { file: File }) {
  const uiText = useWorkbenchText();
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!src) return null;
  if (file.type === 'video/mp4')
    return (
      <video controls playsInline preload="auto" className="max-h-56 w-full rounded bg-black" src={src} />
    );
  if (file.type.startsWith('audio/')) return <audio controls className="w-full" src={src} />;
  if (['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    return (
      <img src={src} alt={uiText("本机候选原片")} className="mx-auto max-h-56 max-w-full rounded object-contain" />
    );
  return <p>{uiText("浏览器没有提供可预览的媒体格式。请先在本机确认文件内容。")}</p>;
}
class RelinkProblem extends Error {}
export function MediaRelink({ projectId, close }: { projectId: string; close: () => void }) {
  const uiText = useWorkbenchText();
  const [scan, setScan] = useState<RelinkScan>();
  const [matches, setMatches] = useState<Match[]>([]);
  const [position, setPosition] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const current = useRef<AbortController | null>(null);
  const selected = matches[position];
  useEffect(() => () => current.current?.abort(), []);
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    try {
      await task(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        setMessage(e instanceof RelinkProblem ? e.message : '操作中断，请先重新查找缺件，核对结果后再试。');
    } finally {
      current.current = null;
      setBusy(false);
    }
  }
  async function request(signal: AbortSignal, method: string, match?: Match) {
    const token = getToken();
    const res = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/media-relink', {
      method,
      signal,
      cache: 'no-store',
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(method === 'POST' ? { 'X-Wind-Relink': 'remember' } : {}),
        ...(match ? { 'X-Wind-Relink': 'restore', 'X-Wind-Reference': match.target.ref } : {}),
      },
      body: match?.file,
    });
    if (!res.ok) {
      if (method === 'PUT' && [401, 403, 409, 422].includes(res.status)) reset();
      const reason = await res.json().catch(() => ({}));
      throw new RelinkProblem(
        [401, 403].includes(res.status)
          ? '请使用有项目编辑权限的账号登录。'
          : typeof reason.message === 'string'
            ? reason.message.slice(0, 120)
            : '无法恢复，请先检查工作室存储。',
      );
    }
    return res.json();
  }
  function reset() {
    setPosition(0);
    setMatches([]);
    setScan(undefined);
  }
  function remember() {
    void run(async (signal) => {
      reset();
      setMessage('正在计算本机文件摘要…');
      const info = await request(signal, 'POST');
      setMessage(
        '已记录 ' +
          info.recorded +
          ' 份摘要，保留 ' +
          info.retained +
          ' 份原记录，跳过 ' +
          info.skipped +
          ' 份。' +
          (info.changed ? '另有 ' + info.changed + ' 份文件内容已变化，保留最初摘要。' : '') +
          '请另行备份原片。',
      );
    });
  }
  function search() {
    void run(async (signal) => {
      reset();
      setMessage('正在检查当前项目…');
      const data: RelinkScan = await request(signal, 'GET');
      setScan(data);
      setMessage(
        data.missing.length ? '选择搬迁后的原片，可多选。只在浏览器中匹配。' : '没有可按摘要恢复的缺件。',
      );
    });
  }
  function select(files: File[]) {
    if (!scan || !files.length) return;
    void run(async (signal) => {
      setPosition(0);
      setMatches([]);
      if (!globalThis.crypto?.subtle) throw new RelinkProblem('请通过 HTTPS 或 localhost 打开后再匹配。');
      setMessage('正在本机核对文件内容…');
      const { matches: found, skipped } = await matchFiles(files, scan.missing, signal);
      signal.throwIfAborted();
      setMatches(found);
      setMessage(
        (found.length
          ? '匹配到 ' + found.length + ' 条引用。请预览后逐项确认。'
          : '没有内容一致的原片，同名文件也不会被绑定。') +
          (skipped ? ' 已跳过 ' + skipped + ' 个空文件或超限文件。' : ''),
      );
    });
  }
  function bind() {
    if (!selected) return;
    void run(async (signal) => {
      setMessage('正在上传并复核所选文件…');
      const result = await request(signal, 'PUT', selected);
      if (!result.restored) throw Error();
      reset();
      const data: RelinkScan = await request(signal, 'GET').catch(() => {
        throw new RelinkProblem('原片已恢复。刷新清单失败，请重新查找缺失媒体。');
      });
      const candidates = new Map(matches.map((m) => [m.target.ref + ':' + m.target.match, m.file]));
      setScan(data);
      setMatches(
        data.missing.flatMap((target) => {
          const file = candidates.get(target.ref + ':' + target.match);
          return file ? [{ file, target }] : [];
        }),
      );
      setMessage('原片已恢复。重新打开项目即可使用。');
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="w-[calc(100%-2rem)] max-w-lg p-5 text-sm text-neutral-100">
        <DialogHeader>
          <DialogTitle>{uiText("找回本地媒体")}</DialogTitle>
          <DialogDescription>
            {uiText("搬迁前先记录文件摘要，原片需要另行备份。已按内容存储的素材也可直接查找。")}
          </DialogDescription>
        </DialogHeader>
        <div className="my-4 flex flex-wrap gap-2">
          <button type="button" className="cinema-btn" disabled={busy} onClick={remember}>
            {uiText("搬迁前记录摘要")}
          </button>
          <button type="button" className="cinema-btn cinema-btn-primary" disabled={busy} onClick={search}>
            {uiText("查找缺失媒体")}
          </button>
        </div>
        {scan && (
          <div className="rounded-md border border-white/10 p-3 leading-relaxed">
            <p>
              {uiText("可匹配")} {scan.missing.length} {uiText("· 缺少摘要")} {scan.unverified} {uiText("· 超限")} {scan.oversized}
            </p>
            {scan.missing.length > 0 && (
              <>
                <ul className="mt-1 max-h-24 overflow-auto text-xs text-neutral-300">
                  {scan.missing.map((t) => (
                    <li key={t.ref}>
                      {label(t)} · {t.full ? uiText("完整摘要") : uiText("存储摘要")}
                    </li>
                  ))}
                </ul>
                <label className="mt-3 inline-flex cursor-pointer items-center rounded border border-white/25 px-3 py-1.5 focus-within:outline">
                  {uiText("选择本机原片")}
                  <input
                    type="file"
                    multiple
                    disabled={busy}
                    className="sr-only"
                    accept=".jpg,.jpeg,.webp,.png,.wav,.mp3,.mp4"
                    onChange={(e) => {
                      const files = Array.from(e.currentTarget.files || []);
                      e.currentTarget.value = '';
                      select(files);
                    }}
                  />
                </label>
              </>
            )}
          </div>
        )}
        <p role="status" className="my-3 break-words text-sm text-amber-200">
          {message}
        </p>
        {selected && (
          <div className="space-y-3">
            {matches.length > 1 ? (
              <select
                aria-label={uiText("匹配的素材")}
                className="w-full rounded bg-neutral-800 p-2"
                disabled={busy}
                value={position}
                onChange={(e) => setPosition(Number(e.currentTarget.value))}
              >
                {matches.map((m, i) => (
                  <option value={i} key={m.target.ref}>
                    {i + 1}. {label(m.target)}
                  </option>
                ))}
              </select>
            ) : (
              <p className="font-medium">{label(selected.target)}</p>
            )}
            <Candidate file={selected.file} key={selected.target.ref} />
            <p className="break-all">
              {selected.file.name} · {(selected.file.size / 1048576).toFixed(2)} MiB
            </p>
            <p className="text-xs text-neutral-400">
              {uiText("确认后只上传所选原片。使用相同存储地址的引用会一起恢复。旧路径的文件不会被覆盖。")}
            </p>
            <button type="button" className="cinema-btn cinema-btn-primary" disabled={busy} onClick={bind}>
              {uiText("确认恢复原片")}
            </button>
          </div>
        )}
        <p className="mt-4 text-xs text-neutral-400">
          {uiText("仅检查工作室本机存储，不访问外链。支持 JPG、PNG、WebP、MP4、WAV、MP3，每个文件最多 128 MiB。")}
        </p>
      </DialogContent>
    </Dialog>
  );
}
