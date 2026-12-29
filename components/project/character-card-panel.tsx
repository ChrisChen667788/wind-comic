'use client';
import { useState } from 'react';
import { cardViews, colorNames, type CardList } from '@/lib/character-card';

const input = 'block w-full min-w-0 rounded border border-white/20 bg-zinc-900 p-2 text-white';
export function CharacterCardPanel({ projectId }: { projectId: string }) {
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/character-card';
  const [data, setData] = useState<CardList & { canExport: boolean }>();
  const [index, setIndex] = useState(0);
  const [label, setLabel] = useState('角色 1');
  const [views, setViews] = useState<Record<string, number>>({});
  const [colors, setColors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const role = data?.roles[index];
  function choose(n: number) {
    setIndex(n);
    setLabel('角色 ' + (n + 1));
    setViews({});
    setColors({});
    setStatus('');
  }
  async function load() {
    setBusy(true);
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setData(await res.json());
      choose(0);
    } catch {
      setData(undefined);
      setStatus('无法读取角色，请刷新重试。');
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    if (!role || busy || !data?.canExport) return;
    setBusy(true);
    setStatus('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ index, revision: data?.revision, label, views, colors }),
      });
      if (!res.ok) {
        if (res.status === 403 || res.status === 401) {
          setData(undefined);
          setStatus('项目权限已变化，请刷新角色列表。');
          return;
        }
        if (res.status === 409) setData(undefined);
        setStatus((await res.json()).message || '下载失败，请重试。');
        return;
      }
      const link = document.createElement('a');
      const href = URL.createObjectURL(await res.blob());
      link.href = href;
      link.download = 'character-card.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 30000);
      setStatus(
        '已生成交付卡，含 ' +
          res.headers.get('X-Card-Images') +
          ' 张图片，缺 ' +
          res.headers.get('X-Card-Missing') +
          ' 项。',
      );
    } catch {
      setStatus('下载失败，请检查网络后重试。');
    } finally {
      setBusy(false);
    }
  }
  const ready = Object.values(views).length;
  return (
    <details
      className="cinema-card min-w-0 space-y-3 break-words p-4 text-xs leading-relaxed"
      onToggle={(e) => {
        if (e.currentTarget.open && !data && !busy) void load();
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">角色交付卡</summary>
      <p>
        导出非商业公开用的 ZIP，内含图文卡、姿态索引、配色和缺件清单。只有已登记公开或商业授权的本机图片可选。
      </p>
      <button type="button" className="underline" disabled={busy} onClick={() => void load()}>
        {busy ? '处理中…' : '刷新授权与角色'}
      </button>
      {status && <p role="status">{status}</p>}
      {data && !data.canExport && <p>仅制片人和编辑可下载角色交付卡。你可以查看角色和图片授权。</p>}
      {data && !role && <p>项目中还没有角色定妆图。</p>}
      {data && role && (
        <fieldset className="min-w-0 space-y-3" disabled={busy}>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="min-w-0">
              项目角色
              <select value={index} className={input} onChange={(e) => choose(Number(e.target.value))}>
                {data.roles.map((r) => (
                  <option key={r.index} value={r.index}>
                    {r.name} · {r.index + 1}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              公开称呼
              <input
                className={input}
                maxLength={20}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
          </div>
          <p>
            默认使用匿名编号。称呼限 1 至 16 个汉字或英文字母，可加空格和最多 3 位数字。请勿填写隐私信息。
          </p>
          <ul>
            {role.slots.map((s) => (
              <li key={s.index}>
                图片 {s.index + 1} · {s.label}
              </li>
            ))}
          </ul>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            {Object.entries(cardViews).map(([key, title]) => (
              <label className="min-w-0" key={key}>
                {title}
                <select
                  className={input}
                  value={views[key] ?? ''}
                  onChange={(e) => {
                    const next = { ...views };
                    if (e.target.value === '') delete next[key];
                    else next[key] = Number(e.target.value);
                    setViews(next);
                    setStatus('');
                  }}
                >
                  <option value="">未指定</option>
                  {role.slots
                    .filter((s) => s.usable)
                    .map((s) => (
                      <option
                        key={s.index}
                        value={s.index}
                        disabled={s.index !== views[key] && Object.values(views).includes(s.index)}
                      >
                        图片 {s.index + 1}
                      </option>
                    ))}
                </select>
              </label>
            ))}
          </div>
          <p>配色为 sRGB 十六进制色值。不确定可以留空。</p>
          <div className="grid min-w-0 gap-2 sm:grid-cols-3">
            {Object.entries(colorNames).map(([key, title]) => (
              <label className="min-w-0" key={key}>
                {title}
                <span className="flex items-center gap-2">
                  <input
                    className={input}
                    value={colors[key] ?? ''}
                    maxLength={7}
                    placeholder="#342A26"
                    onChange={(e) => {
                      const next = { ...colors };
                      if (e.target.value) next[key] = e.target.value;
                      else delete next[key];
                      setColors(next);
                      setStatus('');
                    }}
                  />
                  {/^#[a-f\d]{6}$/i.test(colors[key]) && (
                    <span
                      className="h-6 w-6 shrink-0 rounded border border-white/20"
                      style={{ background: colors[key] }}
                    />
                  )}
                </span>
              </label>
            ))}
          </div>
          <p>已选 {ready} / 4 个视角。未指定、无法读取或与其他视角重复的图片会列入缺件清单。</p>
          <button
            type="button"
            className="rounded bg-amber-200 px-3 py-2 text-zinc-950 disabled:opacity-50"
            disabled={!data.canExport}
            onClick={() => void download()}
          >
            下载角色交付卡
          </button>
        </fieldset>
      )}
    </details>
  );
}
