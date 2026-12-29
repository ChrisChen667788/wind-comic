'use client';
import { useState } from 'react';
import { checkEpisodeOrder, type EpisodeReferences } from '@/lib/series-continuity';

export function SeriesContinuity({
  seriesId,
  auth,
}: {
  seriesId: string;
  auth: () => Record<string, string>;
}) {
  const [source, setSource] = useState<EpisodeReferences[]>();
  const [draft, setDraft] = useState<EpisodeReferences[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  async function load() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/series/' + encodeURIComponent(seriesId) + '/continuity', {
        headers: auth(),
        cache: 'no-store',
      });
      const data = await r.json();
      if (!r.ok || !Array.isArray(data.rows)) {
        setError(data.error || '无法核对，请重试。');
        return;
      }
      setDraft(data.rows);
      setSource(data.rows);
      setFilter('');
    } catch {
      setError('无法读取最新资料，请重试。');
    } finally {
      setBusy(false);
    }
  }
  function move(i: number, delta: number) {
    const next = [...draft];
    const j = i + delta;
    [next[i], next[j]] = [next[j], next[i]];
    setDraft(next);
  }
  const issues = checkEpisodeOrder(draft);
  const show = issues.filter((n) => !filter || n.category === filter);
  const styles = 'px-2 py-1 text-cyan-200 hover:underline disabled:opacity-30';
  return (
    <details
      className="mb-5 rounded-xl border border-white/10 p-4 text-xs leading-relaxed text-gray-300"
      onToggle={(e) => {
        if (e.currentTarget.open && !source) void load();
      }}
    >
      <summary className="cursor-pointer text-sm text-cyan-200">跨集引用检查</summary>
      <p className="my-2">
        试排或暂时跳过某一集，查看后续镜头会失去哪些参考。仅在本页预览，不改集号、不删除内容。报告里的集号始终指原集。
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="underline" disabled={busy} onClick={() => void load()}>
          重新检查
        </button>
        <button
          type="button"
          className="underline"
          disabled={busy || !source || draft === source}
          onClick={() => {
            setDraft(source ?? []);
            setFilter('');
          }}
        >
          恢复原顺序
        </button>
        <span role="status">
          {busy
            ? '正在核对…'
            : error
              ? error
              : source
                ? '试排 ' + draft.length + ' 集 · ' + issues.length + ' 项待核对'
                : ''}
        </span>
      </div>
      {source && !error && (
        <fieldset className="mt-3 min-w-0 space-y-3" disabled={busy}>
          <ol className="max-h-52 divide-y divide-white/10 overflow-y-auto">
            {draft.map((e, i) => (
              <li className="flex flex-wrap items-center justify-between py-1" key={e.project}>
                <span>
                  {i + 1}. 第 {e.number} 集 · {e.shots.length} 镜
                </span>
                <span>
                  {[-1, 1].map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={styles}
                      aria-label={(d > 0 ? '下移' : '上移') + '第' + e.number + '集'}
                      disabled={!draft[i + d]}
                      onClick={() => move(i, d)}
                    >
                      {d > 0 ? '下移' : '上移'}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={draft.length <= 1}
                    className={styles}
                    aria-label={'跳过第' + e.number + '集'}
                    onClick={() => setDraft(draft.filter((r) => r !== e))}
                  >
                    跳过
                  </button>
                </span>
              </li>
            ))}
          </ol>
          <label className="block">
            问题类型{' '}
            <select
              className="rounded bg-zinc-900 p-2 text-white"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">全部</option>
              {['人物', '场景', '造型', '时间', '前情', '剧本'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <p>
            按角色名和明确填写的地点名匹配。旁白不需要人物图。只比较整集默认剧情日，单镜回忆不计入倒序提示。请人工核对别名和未标注的场景。
          </p>
          {show.length ? (
            <ul className="max-h-72 space-y-2 overflow-y-auto">
              {show.map((n, i) => (
                <li key={i} className="break-words rounded-lg bg-black/20 p-2">
                  <a
                    className="mr-2 text-cyan-200 underline"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={
                      '/projects/' + encodeURIComponent(n.project) + (n.shot ? '#series-shot-' + n.shot : '')
                    }
                  >
                    第 {n.number} 集{n.shot ? ' · 第 ' + n.shot + ' 镜' : ''}
                  </a>
                  <span>
                    {n.category} · {n.message}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>当前范围内没有需要复核的项目。</p>
          )}
        </fieldset>
      )}
    </details>
  );
}
