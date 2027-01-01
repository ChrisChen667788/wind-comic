'use client';
import { useState } from 'react';
import { getToken } from '@/lib/auth';
import type { Screening, ScreeningInventory } from '@/lib/screening';
import { ScreeningView } from './ScreeningView';

const button = 'rounded-md border border-white/20 px-2 py-1.5 disabled:opacity-50 hover:bg-white/10';
const primary = button + ' bg-amber-300 text-black font-semibold hover:bg-amber-200';
const localDate = (date: Date) =>
  new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
async function call<T>(project: string, method = 'GET', payload?: unknown): Promise<T> {
  const token = getToken();
  if (!token) throw Error('请先登录。');
  const response = await fetch('/api/projects/' + encodeURIComponent(project) + '/screenings', {
    method,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok) throw Error(body.message || '请重试。');
  return body;
}
export function ScreeningInvite({ projectId }: { projectId: string }) {
  const [project, setProject] = useState(projectId);
  const [inventory, setInventory] = useState<ScreeningInventory>();
  const [refs, setRefs] = useState<string[]>([]);
  const [draft, setDraft] = useState<{ draft: string; preview: Screening }>();
  const [expires, setExpires] = useState(() => localDate(new Date(Date.now() + 86400000)));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [link, setLink] = useState<{ url: string; id: string }>();
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      await fn();
    } catch (e) {
      setNote(e instanceof Error ? e.message : '操作失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  function load(id: string) {
    return run(async () => {
      const next = await call<ScreeningInventory>(id);
      if (!next.episodes.some((e) => e.id === projectId)) throw Error('当前剧集已变更，请重新打开项目。');
      setInventory(next);
      setProject(id);
      setRefs([]);
      setDraft(undefined);
      setLink(undefined);
    });
  }
  return (
    <details
      className="rounded-lg border border-amber-200/25 bg-black/15 p-2 text-xs"
      onToggle={(e) => {
        if (e.currentTarget.open && !inventory) void load(projectId);
      }}
    >
      <summary className="cursor-pointer text-amber-200">邀请审片 · 只发选定镜头</summary>
      <p className="my-2 leading-5 text-white/70">
        接收人无需加入项目。每次选一集、最多 6 镜，每镜一版。仅可选择授权允许公开、已存本机且不超过 30 秒的
        MP4。预览左上角会写入项目代号、邀请编号及到期时间，原片不变。
      </p>
      {!inventory ? (
        <button type="button" className={button} disabled={busy} onClick={() => load(projectId)}>
          重新读取
        </button>
      ) : (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <label className="block">
            选择剧集
            <select
              className="mt-1 block w-full rounded border border-white/20 bg-neutral-900 p-2"
              value={project}
              onChange={(e) => load(e.target.value)}
            >
              {inventory.episodes.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.episode ? '第 ' + e.episode + ' 集' : '独立项目'}
                  {e.id === projectId ? ' · 当前' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="max-h-48 overflow-y-auto">
            {!inventory.choices.length && <p>本集暂无单镜视频。</p>}
            {inventory.choices.map((c, i) => (
              <label key={c.ref} className="flex items-center gap-2 border-b border-white/10 py-2">
                <input
                  type="checkbox"
                  className="accent-amber-300"
                  disabled={
                    !!c.blocked ||
                    (!refs.includes(c.ref) &&
                      refs.length >= 6 &&
                      !inventory.choices.some((d) => c.shot === d.shot && refs.includes(d.ref)))
                  }
                  checked={refs.includes(c.ref)}
                  onChange={(e) => {
                    const keep = refs.filter(
                      (r) => inventory.choices.find((d) => d.ref === r)?.shot !== c.shot,
                    );
                    setRefs(e.target.checked ? [...keep, c.ref] : keep);
                    setDraft(undefined);
                  }}
                />
                <span>
                  镜头 {c.shot} · 版本 {c.version}
                  {inventory.choices.some((a, j) => j !== i && a.shot === c.shot && a.version === c.version)
                    ? ' · 候选 ' + (i + 1)
                    : ''}
                </span>
                {c.blocked && <span className="ml-auto text-amber-200">{c.blocked}</span>}
              </label>
            ))}
          </div>
          <label className="block">
            到期时间（本地，最多 7 天）
            <input
              type="datetime-local"
              className="mt-1 block w-full min-w-0 rounded border border-white/15 bg-neutral-900 p-2 [color-scheme:dark]"
              value={expires}
              onChange={(e) => {
                setExpires(e.target.value);
                setDraft(undefined);
              }}
            />
          </label>
          <button
            type="button"
            className={button}
            disabled={!refs.length || !expires}
            onClick={() =>
              run(async () => {
                setDraft(undefined);
                setDraft(await call(project, 'POST', { refs, expires: new Date(expires).toISOString() }));
              })
            }
          >
            预览对方所见 · {refs.length} 镜
          </button>
          {draft && (
            <div className="space-y-2">
              <ScreeningView screening={draft.preview} />
              <p className="leading-5">任何持有链接的人均可查看及保存预览副本。只向可信接收人发送。</p>
              <button
                type="button"
                className={primary}
                onClick={() =>
                  run(async () => {
                    const result = await call<{ url: string; active: ScreeningInventory['active'][number] }>(
                      project,
                      'PATCH',
                      { id: draft.draft },
                    );
                    setLink({ url: location.origin + result.url, id: result.active.id });
                    setInventory({ ...inventory, active: [result.active, ...inventory.active] });
                    setDraft(undefined);
                  })
                }
              >
                确认并生成审片链接
              </button>
            </div>
          )}
          {link && (
            <div className="space-y-2">
              <label className="block">
                仅本次显示，请及时复制
                <input
                  className="mt-1 w-full rounded bg-black p-2"
                  readOnly
                  value={link.url}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                type="button"
                className={button}
                onClick={() =>
                  run(async () => {
                    await navigator.clipboard.writeText(link.url);
                    setNote('已复制，请私下转发。');
                  })
                }
              >
                复制审片链接
              </button>
            </div>
          )}
          {inventory.active.length > 0 && (
            <div>
              <h3 className="text-white/60">本集有效邀请</h3>
              {inventory.active.map((a, i) => (
                <div key={a.id} className="flex items-center justify-between gap-1 py-1">
                  <span>
                    {a.watermark || '旧版无水印'}
                    <br />#{i + 1} · 镜头 {a.shots.join('、')}
                    <br />
                    {new Date(a.expires).toLocaleString('zh-CN')} 到期
                  </span>
                  <button
                    type="button"
                    className={button}
                    onClick={() =>
                      run(async () => {
                        await call(project, 'DELETE', { id: a.id });
                        if (a.id === link?.id) setLink(undefined);
                        setInventory({ ...inventory, active: inventory.active.filter((x) => x.id !== a.id) });
                        setNote('已撤销，不再提供新的预览。');
                      })
                    }
                  >
                    撤销审片
                  </button>
                </div>
              ))}
            </div>
          )}
        </fieldset>
      )}
      <p role="status" className="mt-1 text-amber-200">
        {busy ? '正在处理，请稍候…' : note}
      </p>
    </details>
  );
}
