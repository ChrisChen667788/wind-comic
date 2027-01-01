'use client';

import { useWorkbenchLocale, useWorkbenchText } from '@/hooks/use-workbench-text';
import { workbenchFormatter } from '@/lib/workbench-formats';

/**
 * 阶段二十九 v12.35.0(九宫格 3/3)— 候选帧九宫格工作台 modal。
 *
 * 一镜先出 N(4/6/9)个**构图各异**候选 → SSE 逐格实时填网格 → 点选最优 →
 * 选中帧「上位」为该镜分镜图(后续视频生成首帧 seed)。把 AI 随机性从「碰运气」变「一眼挑」。
 *
 * 后端:POST /api/projects/[id]/candidates(SSE)+ /candidates/pick(JSON),均需登录(Bearer)。
 */

import { useRef, useState } from 'react';
import { CandidateReview } from './CandidateReview';
import { X, CircleNotch as Loader2, SquaresFour as Grid, Check, ImageBroken as ImageOff, Sparkle as Sparkles } from '@phosphor-icons/react';
import { useFocusTrap } from '@/hooks/use-focus-trap';
import { PROJECT_ASPECTS, normalizeVideoAspect } from '@/lib/video-aspect';
import { getToken } from '@/lib/auth';
import { gridDimensions, type CandidateCount } from '@/lib/candidate-grid';

export interface CandidateGridModalProps {
  projectId: string;
  shotNumber: number;
  basePrompt: string;
  defaultAspectRatio?: string;
  onPick: (imageUrl: string) => void;
  onCancel: () => void;
}

interface Batch {
  revision?: string;
  setId:string;
  settings:{aspectRatio:string; count:number; estimatedUnitCny:number; referenceCount:number; styleReference:boolean};
}
interface Cell { id: string; index: number; variantLabel: string; imageUrl?: string; error?: string }

export function CandidateGridModal({ projectId, shotNumber, basePrompt, defaultAspectRatio, onPick, onCancel }: CandidateGridModalProps) {
  const uiFormat = workbenchFormatter(useWorkbenchLocale());
  const uiText = useWorkbenchText();
  const [count, setCount] = useState<CandidateCount>(9);
  // v12.468:默认取项目画幅(修前没有调用方传它,9:16 项目也默认 16:9);只给引擎出得了的三种
  const [aspectRatio, setAspectRatio] = useState<string>(normalizeVideoAspect(defaultAspectRatio));
  const [cells, setCells] = useState<Cell[]>([]);
  const [conflict,setConflict] = useState('');
  const [batch,setBatch] = useState<Batch | null>(null);
  const [selection,select] = useState('');
  const [receipt,setReceipt] = useState('');
  const tileRefs = useRef(new Map<string,HTMLButtonElement>());
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useFocusTrap<HTMLDivElement>(true, () => { if (!busy && !picking) onCancel(); });

  const authHeaders = (): Record<string, string> => {
    const t = getToken();
    return t ? { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` } : { 'Content-Type': 'application/json' };
  };

  const displayAspect = batch?.settings.aspectRatio ?? aspectRatio;
  const { cols:effectiveCols, rows } = gridDimensions(batch?.settings.count ?? count);
  const tileHeight = `clamp(72px, calc((92dvh - 400px) / ${rows}), 220px)`;

  const handleGenerate = async () => {
    if (busy || picking || receipt) return;
    const trimmed = (basePrompt || '').trim();
    if (trimmed.length < 5) { setError(uiText("该镜基础 prompt 太短(<5 字),先在分镜里补全描述")); return; }
    setBatch(null); setConflict(''); select('');
    setBusy(true); setError(null); setCells([]); setStatus(`生成 ${count} 个候选…`);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/candidates`, {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({ shotNumber, basePrompt: trimmed, count, aspectRatio }),
      });
      if (!res.ok) {
        setError(res.status === 402 ? '预算不足，本次未生成。' : `请求失败 (${res.status})`); return;
      }
      const reader = res.body?.getReader();
      if (!reader) { setError(uiText("无法读取响应流")); return; }
      const decoder = new TextDecoder();
      let buf = '';
      let terminated = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value);
        const lines = buf.split('\n'); buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(line.slice(6));
            if (evt.type === 'status') setStatus(evt.data?.message || '处理中…');
            else if (evt.type === 'candidate' && evt.data?.candidate) {
              const c = evt.data.candidate as Cell;
              setCells((prev) => {
                const next = prev.filter((x) => x.id !== c.id);
                next.push(c); next.sort((a, b) => a.index - b.index); return next;
              });
            } else if (evt.type === 'complete') {
              const {setId,settings,candidates} = evt.data;
              if (typeof setId === 'string' && settings && candidates?.length) {
                setBatch({setId,settings,revision:evt.data.revision});
                setStatus('');
                select(candidates[0].id);
                terminated = true;
              }
            } else if (evt.type === 'error') {
              setError(evt.data?.message || uiText("生成失败"));
              terminated = true;
            }
          } catch { /* skip malformed */ }
        }
      }
      if (!terminated) setError('未收到已保存的候选批次，暂不能采用。请先核对任务记录，避免重复付费。');
    } catch {
      setError('连接已中断，请先核对生成记录，避免重复付费。');
    } finally { setBusy(false); setStatus(''); }
  };

  const handlePick = async (undo = false) => {
    if (busy || picking || !batch || (undo ? !receipt : !selection || receipt)) return;
    setPicking(selection); setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/candidates/pick`, {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify(undo ? {shotNumber,undoReceipt:receipt} : {shotNumber,pickedId:selection,setId:batch.setId,revision:batch.revision}),
      });
      const body = await res.json();
      if (!res.ok || (undo ? !body.undone : !body.imageUrl || !body.receipt)) {
        if (res.status===409) { setConflict(selection); setReceipt(''); }
        setError(body?.error || '操作未确认，请刷新核对分镜。'); return;
      }
      setReceipt(undo ? '' : body.receipt);
      onPick(body.imageUrl || '');
      setStatus(undo ? '已撤回，恢复原分镜。' : '已采用。关闭窗口前可撤回本次选择。');
    } catch {
      setError('未收到采纳结果，请刷新核对分镜。');
    } finally { setPicking(null); }
  };
  const compare = (key:string, index:number) => {
    const jump = key==='ArrowLeft' ? -1 : key==='ArrowRight' ? 1 :
      key==='ArrowUp' ? -effectiveCols : key==='ArrowDown' ? effectiveCols : 0;
    if (!jump) return;
    for (let i = index+jump; i>=0 && i<cells.length; i+=jump) {
      if (cells[i].imageUrl) {
        select(cells[i].id); setStatus('');
        tileRefs.current.get(cells[i].id)?.focus();
        break;
      }
    }
  };
  const selected = cells.find(c=>c.id===selection);
  const ready = cells.filter((c) => c.imageUrl).length;

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150 outline-none"
      role="dialog" aria-modal="true" aria-label={uiFormat('candidateGrid', { shot: shotNumber })} tabIndex={-1}
    >
      <div className="w-full max-w-3xl max-h-[92vh] rounded-2xl bg-[var(--cinema-surface)] border border-[var(--cinema-border-hi)] shadow-2xl flex flex-col overflow-hidden">
        {/* header */}
        <div className="px-5 py-3 border-b border-[var(--cinema-border)] bg-[var(--cinema-surface-2)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Grid className="w-4 h-4 text-[var(--cinema-amber)]" />
            <h3 className="text-sm font-semibold text-[var(--cinema-text)]">{uiText("九宫格候选帧 · Shot")} {shotNumber}</h3>
          </div>
          <button onClick={onCancel} disabled={busy || !!picking} className="p-1.5 rounded hover:bg-white/10 text-white/60 hover:text-white disabled:opacity-40"><X className="w-4 h-4" /></button>
        </div>

        {/* controls */}
        <div className="px-5 py-3 border-b border-[var(--cinema-border)] flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="cinema-mono text-[11px] opacity-60">{uiText("候选数:")}</span>
            {([4, 6, 9] as const).map((c) => (
              <button key={c} onClick={() => setCount(c)} disabled={busy || !!picking || !!receipt}
                className={`cinema-mono text-[10px] px-2 py-0.5 rounded border ${count === c ? 'bg-[var(--cinema-amber)]/20 border-[var(--cinema-amber)] text-[var(--cinema-amber)]' : 'border-[var(--cinema-border)] opacity-60 hover:opacity-100'} disabled:opacity-30`}>{c}</button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="cinema-mono text-[11px] opacity-60">{uiText("画幅:")}</span>
            {PROJECT_ASPECTS.map((a) => (
              <button key={a} onClick={() => setAspectRatio(a)} disabled={busy || !!picking || !!receipt}
                className={`cinema-mono text-[10px] px-2 py-0.5 rounded border ${aspectRatio === a ? 'bg-[var(--cinema-amber)]/20 border-[var(--cinema-amber)] text-[var(--cinema-amber)]' : 'border-[var(--cinema-border)] opacity-60 hover:opacity-100'} disabled:opacity-30`}>{a}</button>
            ))}
          </div>
          <button onClick={handleGenerate} disabled={busy || !!picking || !!receipt}
            className="cinema-btn cinema-btn-primary !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1.5 disabled:opacity-40 ml-auto">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {busy ? uiText("生成中…") : cells.length > 0 ? uiText("重出一批") : uiText("生成候选")}
          </button>
        </div>

        {/* grid body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
          {!busy && (!cells.length || conflict) && (
            <CandidateReview key={JSON.stringify([projectId,shotNumber,batch?.setId])} projectId={projectId} shotNumber={shotNumber}
              setId={batch?.setId} draft={conflict} onPick={url=>{setError(null);onPick(url);}} />
          )}
          {conflict ? null : cells.length === 0 && !busy ? (
            <div className="text-center py-12 cinema-mono text-[12px] opacity-50">
              点「生成候选」一次出 {count} 个候选构图，比较后再选择首帧。
            </div>
          ) : (
            <div className="grid gap-1.5 sm:gap-2.5" style={{ gridTemplateColumns: `repeat(${effectiveCols}, minmax(0, 1fr))` }}>
              {cells.map((c,i) => (
                <button key={c.id} type="button"
                  ref={el=>{ if (el) tileRefs.current.set(c.id,el); else tileRefs.current.delete(c.id); }}
                  disabled={!c.imageUrl || busy || !!picking || !!receipt}
                  aria-label={c.variantLabel} aria-pressed={selection===c.id}
                  onClick={()=>{select(c.id); setStatus('');}}
                  onKeyDown={e=>{
                    if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
                      e.preventDefault(); compare(e.key,i);
                    }
                  }}
                  style={{height:tileHeight}}
                  className={`relative min-w-0 overflow-hidden rounded-lg border bg-black/40 ${selection===c.id ? 'border-[var(--cinema-amber)] ring-1 ring-[var(--cinema-amber)]' : 'border-[var(--cinema-border)]'}`}>
                  {c.imageUrl ? (
                    <img loading="lazy" decoding="async" src={c.imageUrl} alt="" className="w-full h-full object-contain bg-black" />
                  ) : <ImageOff className="mx-auto h-5 w-5" aria-label="候选生成失败" />}
                  <span className="absolute inset-x-0 bottom-0 truncate bg-black/70 p-1 text-[10px]">{c.variantLabel}</span>
                  {selection===c.id && <Check className="absolute right-1 top-1 h-5 w-5 rounded-full bg-[var(--cinema-amber)] p-0.5 text-black" />}
                </button>
              ))}
            </div>
          )}
          {batch && <p className="mt-3 text-xs leading-relaxed opacity-80">
            本批 {displayAspect} · 参考图 {batch.settings.referenceCount} 张 · {batch.settings.styleReference?'使用风格参考':'未用风格参考'} ·
            每张预估 ¥{batch.settings.estimatedUnitCny.toFixed(2)}，按请求 {batch.settings.count} 张预估 ¥{(batch.settings.count * batch.settings.estimatedUnitCny).toFixed(2)}。实际费用以供应商账单为准。
          </p>}
          {error && <p role="alert" className="mt-3 text-xs text-[var(--cinema-red)]">{error}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cinema-border)] px-4 py-3 text-xs">
          <span role="status" className="min-w-0 flex-1 basis-40 break-words">
            {conflict ? '请在上方核对本批候选' : busy || receipt || status ? status : batch ? `${ready} 张可选 · 方向键比较 · ${selected?.variantLabel || ''}` : '先比较，再采用'}
          </span>
          {batch && !conflict && <button type="button" onClick={()=>handlePick(!!receipt)} disabled={busy || !!picking || !selected?.imageUrl}
            className="cinema-btn cinema-btn-primary !px-3 !py-1.5 disabled:opacity-40">
            {picking ? '处理中…' : receipt ? '撤回采用' : '采用选中帧'}
          </button>}
          <button onClick={onCancel} disabled={busy || !!picking} className="cinema-btn !px-3 !py-1.5 !text-[11px] disabled:opacity-40">{uiText("关闭")}</button>
        </div>
      </div>
    </div>
  );
}
