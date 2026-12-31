import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { searchWorkspace, workspaceSearchIndex, type SearchMetadata } from '@/lib/workspace-search';
import type { ViewItem } from '@/lib/asset-views';

const pageSize = 30;
export function WorkspaceSearch({ index, scripts, checks, jump }: SearchMetadata & {
  index: Map<string, ViewItem>; jump: (item: ViewItem) => void;
}) {
  const [query, setQuery] = useState('');
  const [cursor, select] = useState(0);
  const [limit, setLimit] = useState(pageSize);
  const list = useId();
  const active = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => workspaceSearchIndex(index.values(), { scripts, checks }), [index, scripts, checks]);
  const hits = useMemo(() => searchWorkspace(rows, query), [rows, query]);
  const visible = hits.slice(0, limit);
  const current = Math.min(cursor, visible.length - 1);
  useEffect(() => {
    if (cursor > 0) active.current?.scrollIntoView?.({ block: 'nearest' });
  }, [cursor]);
  function edit(value: string) {
    setQuery(value);
    select(0);
    setLimit(pageSize);
  }
  return <div className="my-3">
    <div className="flex gap-2">
      <input type="search" className="cinema-input min-w-0 flex-1 !text-sm" maxLength={150}
        aria-label="搜索项目工作区" autoComplete="off" placeholder="搜角色、场次、对白或任务状态"
        aria-controls={list} aria-describedby={list+'-summary'}
        value={query} onChange={e => edit(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape') { e.preventDefault(); edit(''); return; }
          if (!visible.length) return;
          if (e.key === 'Enter') { e.preventDefault(); jump(visible[current].item); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            select((current + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length);
          }
        }}/>
      {query && <button type="button" className="underline" onClick={() => edit('')}>清除搜索</button>}
    </div>
    <p className="my-2 opacity-80" id={list+'-summary'} role="status">
      {query.trim() ? hits.length ? `共 ${hits.length} 项。上下键选择，回车定位。当前第 ${current+1} 项。`
        : '本项目没有匹配项。请换个名字、场次或状态。' : '搜索本项目四个视图，可用空格组合关键词。'}
    </p>
    <ul id={list} className="max-h-64 overflow-y-auto">
      {visible.map(({item, title}, i) => <li key={item.asset.id}>
        <button type="button" aria-current={current === i}
          ref={i === current ? active : undefined}
          className="w-full rounded p-2 text-left [overflow-wrap:anywhere] aria-[current=true]:text-amber-200 aria-[current=true]:bg-amber-200/10"
          onClick={() => jump(item)}>{title}</button>
      </li>)}
    </ul>
    {visible.length < hits.length && <button type="button" className="underline py-2"
      onClick={() => setLimit(n => n + pageSize)}>显示更多结果</button>}
  </div>;
}
