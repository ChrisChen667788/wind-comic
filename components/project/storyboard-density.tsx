'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ScriptShot } from '@/types/agents';

const names = { grid:'小图总览', lines:'对白详览', review:'逐镜评审' };
export type BoardMode = keyof typeof names;

type ScriptLine = Pick<ScriptShot,'shotNumber'|'dialogue'|'action'|'emotion'|'characters'>;

export function hasBoardNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function storyboardScriptMap(shots: ScriptLine[]) {
  // Legacy scripts have only an array index. A numbered shot always wins.
  const map = new Map<number,ScriptLine>();
  shots.forEach((s,i) => { if (s && s.shotNumber == null) map.set(i+1,s); });
  for (const s of shots) if (s && hasBoardNumber(s.shotNumber)) map.set(s.shotNumber,s);
  return map;
}

export function BoardText({ mode, text, shot }: { mode:BoardMode; text:string; shot?:ScriptLine }) {
  if (mode === 'grid') return <p className="cinema-subhead text-[11px] line-clamp-2 opacity-85 leading-snug">
    {text.slice(0,60) || '——'}
  </p>;
  const dialogue = typeof shot?.dialogue === 'string' ? shot.dialogue : '';
  return <div className="my-2 space-y-2 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
    <p><span className="mr-2 text-xs text-[var(--cinema-amber)]">对白</span>{dialogue.trim() ? dialogue : shot ? '本镜无对白' : '未找到对应剧本'}</p>
    <p className="text-xs opacity-80">{text || '暂无画面描述'}</p>
    {mode === 'review' && <>
      {typeof shot?.action === 'string' && shot.action && <p>动作　{shot.action}</p>}
      {typeof shot?.emotion === 'string' && shot.emotion && <p>情绪　{shot.emotion}</p>}
    </>}
  </div>;
}

export function StoryboardDensity({ numbers: raw, children }: {
  numbers: Array<number | null | undefined>;
  children:(mode:BoardMode,current:number | undefined)=>ReactNode;
}) {
  const [mode,setMode] = useState<BoardMode>('grid');
  const numbers = raw.filter(hasBoardNumber);
  const [chosen,choose] = useState<number | undefined>(numbers[0]);
  const board = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const pin = useRef<{number:number; y:number} | null>(null);
  const current = chosen != null && numbers.includes(chosen) ? chosen : numbers[0];
  // New renders may add earlier shots, or restore a deleted shot. Retain
  // the visible selection across both updates instead of jumping back.
  useLayoutEffect(() => {
    if (chosen !== current) choose(current);
  }, [chosen, current]);
  const index = current === undefined ? -1 : numbers.indexOf(current);
  const card = (number:number) => board.current?.querySelector<HTMLElement>('[data-shot="' + number + '"]');

  // Anchor the same shot to the same viewport position, even when the number
  // of columns changes. If the chosen shot was scrolled away, pin a visible one.
  function change(next:BoardMode) {
    if (next === mode) return;
    const top = toolbar.current?.getBoundingClientRect().bottom ?? 0;
    const visible = (element?:HTMLElement|null) => {
      const r = element?.getBoundingClientRect();
      return hasBoardNumber(Number(element?.dataset.shot)) && r && r.bottom > top && r.top < window.innerHeight;
    };
    let target = current === undefined ? null : card(current);
    if (!visible(target)) {
      target = Array.from(board.current?.querySelectorAll<HTMLElement>('[data-shot]') ?? []).find(visible);
    }
    if (target) {
      const number = Number(target.dataset.shot);
      choose(number);
      pin.current = {number, y:target.getBoundingClientRect().top};
    }
    setMode(next);
  }

  useLayoutEffect(() => {
    const anchor = pin.current;
    pin.current = null;
    if (!anchor) return;
    const element = board.current?.querySelector<HTMLElement>('[data-shot="' + anchor.number + '"]');
    if (!element) return;
    const delta = element.getBoundingClientRect().top - anchor.y;
    if (Math.abs(delta) > 0.5) window.scrollBy({top:delta,behavior:'instant'});
  }, [mode]);

  function select(target:EventTarget) {
    const shot = (target as Element).closest<HTMLElement>('[data-shot]');
    const number = Number(shot?.dataset.shot);
    if (shot && board.current?.contains(shot) && numbers.includes(number)) choose(number);
  }
  function jump(n:number) {
    const number = numbers[n];
    const element = card(number);
    if (!element) return;
    choose(number);
    element.scrollIntoView({block:'start',behavior:'instant'});
  }
  if (!raw.length) return <p className="py-6 text-center text-sm opacity-70">还没有分镜，生成后可在这里核对画面和对白。</p>;
  return <>
    <div ref={toolbar} className="sticky top-16 z-20 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--cinema-border)] bg-[var(--cinema-surface)] p-2 text-xs">
      <div role="group" aria-label="分镜布局" className="flex flex-wrap gap-1">
        {(Object.keys(names) as BoardMode[]).map(m =>
          <button key={m} type="button" aria-pressed={m === mode} onClick={() => change(m)}
            className={'rounded px-2 py-2 ' + (m === mode ? 'bg-[var(--cinema-amber)] text-black' : 'hover:bg-white/10')}>{names[m]}</button>)}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" disabled={index<=0} className="rounded border px-2 py-1 disabled:opacity-40" onClick={()=>jump(index-1)}>上一镜</button>
        <span aria-live="polite">{current === undefined ? '暂无有效镜号' : `第 ${current} 镜`}</span>
        <button type="button" disabled={index===numbers.length-1} className="rounded border px-2 py-1 disabled:opacity-40" onClick={()=>jump(index+1)}>下一镜</button>
      </div>
    </div>
    <div ref={board} data-board-mode={mode} onClickCapture={e=>select(e.target)} onFocusCapture={e=>select(e.target)}
      className={'grid items-start gap-3 ' + (mode === 'grid' ? 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4' :
        mode === 'lines' ? 'grid-cols-1 lg:grid-cols-2' : 'mx-auto max-w-3xl grid-cols-1')}>
      {children(mode,current)}
    </div>
  </>;
}
