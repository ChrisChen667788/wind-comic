'use client';

import { OfflinePanel } from './offline-panel';
import { WorkspacePortability } from './workspace-portability';
import { useWorkbenchText } from '@/hooks/use-workbench-text';

/**
 * v4.1.2 — Agent 编排可视化编辑器.
 *
 * 增删步骤、选 agent 类型、勾依赖、实时校验 + 执行分层预览、保存、dry-run 执行.
 * 走 v4.1 / v4.1.1 API. 纯逻辑 import 自 client-safe 的 agent-workflow-core.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { executionGraph, type StudioMode } from '@/lib/workflow-replay';
import { ReplayPanel, type StudioRecord, type ReplayRequest } from './replay-panel';
import { nanoid } from 'nanoid';
import {
  STEP_CATALOG, validateWorkflow, topoSort, defaultWorkflow,
  type WorkflowGraph, type WorkflowNode, type StepKind,
} from '@/lib/agent-workflow-core';
import { ArrowLeft, Plus, Trash as Trash2, FloppyDisk as Save, Play, TreeStructure as Workflow, CircleNotch as Loader2, CheckCircle as CheckCircle2, XCircle, Warning as AlertTriangle } from '@phosphor-icons/react';

const KINDS = Object.keys(STEP_CATALOG) as StepKind[];

function authHeaders(): Record<string, string> {
  const t = typeof window !== 'undefined' ? localStorage.getItem('qfmj-token') : null;
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export default function WorkflowStudioPage() {
  const uiText = useWorkbenchText();
  const [graph, setGraph] = useState<WorkflowGraph>(() => defaultWorkflow('我的工作流'));
  const [prior, setPrior] = useState<{graph: WorkflowGraph; idea: string} | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [ideaInput, setIdeaInput] = useState('一个都市悬疑短剧');
  const [msg, setMsg] = useState<string | null>(null);
  const [interrupted, setInterrupted] = useState<{ graph: WorkflowGraph; mode: StudioMode; idea: string; attempt: string } | null>(null);
  const [record, setRecord] = useState<StudioRecord | null>(null);
  const [runSteps, setRunSteps] = useState<Array<{ nodeId: string; kind: string; status: string; ms: number; reused?: boolean; error?: string }> | null>(null);
  const [savedList, setSavedList] = useState<Array<{ id: string; name: string }>>([]);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch('/api/workflows', { headers: authHeaders() });
      if (res.ok) { const b = await res.json(); setSavedList((b.workflows || []).map((w: any) => ({ id: w.id, name: w.name }))); }
    } catch { /* ignore */ }
  }, []);
  useEffect(() => { loadList(); }, [loadList]);

  const validation = useMemo(() => validateWorkflow(graph), [graph]);
  const plan = useMemo(() => topoSort(graph), [graph]);

  // ── 编辑操作 ──
  const setName = (name: string) => setGraph((g) => ({ ...g, name }));
  const addNode = (kind: StepKind) => setGraph((g) => ({
    ...g,
    nodes: [...g.nodes, { id: kind + '_' + nanoid(4), kind, label: STEP_CATALOG[kind].label, dependsOn: [] }],
  }));
  const removeNode = (id: string) => setGraph((g) => ({
    ...g,
    nodes: g.nodes.filter((n) => n.id !== id).map((n) => ({ ...n, dependsOn: n.dependsOn.filter((d) => d !== id) })),
  }));
  const updateNode = (id: string, patch: Partial<WorkflowNode>) => setGraph((g) => ({
    ...g, nodes: g.nodes.map((n) => n.id === id ? { ...n, ...patch } : n),
  }));
  const toggleDep = (id: string, dep: string) => setGraph((g) => ({
    ...g,
    nodes: g.nodes.map((n) => n.id !== id ? n : {
      ...n,
      dependsOn: n.dependsOn.includes(dep) ? n.dependsOn.filter((d) => d !== dep) : [...n.dependsOn, dep],
    }),
  }));

  const loadWorkflow = async (id: string) => {
    setRecord(null); setRunSteps(null); setMsg(null);
    if (loadingGraph || interrupted || running || saving) return;
    setLoadingGraph(true);
    try {
      const res = await fetch(`/api/workflows/${encodeURIComponent(id)}`, { headers: authHeaders() });
      if (res.ok) { const b = await res.json(); setGraph(b.workflow.graph); setPrior(null); }
    } finally { setLoadingGraph(false); }
  };

  const save = async () => {
    setSaving(true); setMsg(null);
    try {
      const res = await fetch('/api/workflows', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(graph),
      });
      const b = await res.json();
      if (!res.ok) throw new Error(b?.error || (b?.errors || []).join('; ') || `HTTP ${res.status}`);
      setMsg('已保存'); loadList();
    } catch (e) { setMsg('保存失败: ' + (e instanceof Error ? e.message : '')); }
    finally { setSaving(false); }
  };

  const recover = async () => {
    if (!interrupted || running) return;
    setRunning(true);
    const { graph: last, mode, idea, attempt } = interrupted;
    try {
      const res = await fetch(`/api/workflows/${encodeURIComponent(last.id)}/execute/stream`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ mode, input: { idea }, recover: attempt }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || '查询失败');
      if (result.pending) return setMsg('上次运行仍在处理中，请稍后再查询。');
      if (!result.checkpoint || !Array.isArray(result.steps)) throw new Error('记录不完整');
      setRecord({ ...result.checkpoint, graph: last, mode, idea });
      setRunSteps(result.steps);
      setInterrupted(null);
      setMsg(`已取回上次结果，可用 ${result.checkpoint.available.length} 步。本次查询未运行任何步骤。`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '连接中断，请稍后查询');
    } finally { setRunning(false); }
  };

  const run = async (mode: 'dry-run' | 'real', retry?: ReplayRequest) => {
    if (interrupted || running) return;
    const attempt = nanoid(24);
    const supported = executionGraph(graph, mode);
    if (retry && !supported) return;
    if (mode === 'real' && !retry && !window.confirm('将从头执行整条工作流，可能产生费用。确认继续？')) return;
    setRunning(true); setMsg(null);
    // v4.1.5: 初始化每步为 pending, SSE 边跑边亮
    setRunSteps(graph.nodes.map((n) => ({ nodeId: n.id, kind: n.kind, status: 'pending', ms: 0 })));
    const tag = mode === 'real' ? '真实运行' : 'dry-run';
    try {
      // 先存再跑 (stream 读持久化的)
      const saved = await fetch('/api/workflows', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(graph) });
      if (!saved.ok) throw new Error('工作流未保存，已停止执行');
      const { parseSSEChunk } = await import('@/lib/sse');
      if (supported) setInterrupted({ graph, mode, idea: ideaInput, attempt });
      const res = await fetch(`/api/workflows/${encodeURIComponent(graph.id)}/execute/stream`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ mode, input: { idea: ideaInput }, onFailure: supported ? 'continue' : 'abort', expectedGraph: supported ? undefined : graph, studio: supported ? { graph, attempt, ...retry } : undefined }),
      });
      if (!res.ok || !res.body) {
        if ([400, 401, 403, 404, 409].includes(res.status)) setInterrupted(null);
        const b = await res.json().catch(() => ({}));
        throw new Error(b?.error || `HTTP ${res.status}`);
      }
      setRecord(null);
      const setStatus = (nodeId: string, status: string) =>
        setRunSteps((prev) => (prev || []).map((s) => s.nodeId === nodeId ? { ...s, status } : s));
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finished = false;
      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSSEChunk(buffer);
        buffer = parsed.rest;
        for (const ev of parsed.events) {
          if (ev.event === 'step-start') setStatus(ev.data.nodeId, 'running');
          else if (ev.event === 'step-done') setStatus(ev.data.nodeId, 'done');
          else if (ev.event === 'step-error') setStatus(ev.data.nodeId, 'failed');
          else if (ev.event === 'done') {
            setInterrupted(null);
            const checkpoint = ev.data?.checkpoint;
            if (checkpoint) setRecord({ ...checkpoint, graph, idea: ideaInput, mode });
            if (Array.isArray(ev.data?.result?.steps)) setRunSteps(ev.data.result.steps);
            setMsg(!retry && ev.data?.result?.steps?.some((s: {status: string}) => s.status === 'skipped')
              ? `${tag} 有步骤未执行，请核对运行结果` : ev.data?.result?.ok ? `${tag} 执行完成 ✓` : `${tag} 完成 (有失败步骤)`);
            if (!checkpoint) setMsg(prev => prev + ' · 当前流程或结果不支持局部复用');
            finished = true;
          } else if (ev.event === 'error') {
            throw new Error(ev.data?.error || '执行失败');
          }
        }
      }
      if (!finished) throw new Error('连接中断，执行结果待核对，请勿重复提交');
    } catch (e) { setMsg('未收到完整结果， ' + (e instanceof Error ? e.message : '')); }
    finally { setRunning(false); }
  };

  return (
    <div className="cinema-page min-h-screen bg-[var(--cinema-bg,#0a0a0f)] text-white p-3 sm:p-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap gap-3 items-center justify-between mb-5">
        <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-white/60 hover:text-white text-sm"><ArrowLeft className="w-4 h-4" /> {uiText("返回")}</Link>
        <h1 className="inline-flex items-center gap-2 text-lg font-semibold"><Workflow className="w-5 h-5 text-indigo-400" /> {uiText("Agent 编排工作室")}</h1>
        <div className="flex gap-2">
          <button onClick={save} disabled={loadingGraph || saving || !!interrupted || running || !validation.valid} className="cinema-btn !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1.5 disabled:opacity-40">
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} {uiText("保存")}
          </button>
          <button onClick={() => run('dry-run')} disabled={loadingGraph || saving || !!interrupted || running || !validation.valid} className="cinema-btn !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1.5 disabled:opacity-40">
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} dry-run
          </button>
          <button onClick={() => run('real')} disabled={loadingGraph || saving || !!interrupted || running || !validation.valid} title={uiText("真跑 orchestrator (需配置 LLM key)")} className="cinema-btn cinema-btn-primary !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1.5 disabled:opacity-40">
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} {uiText("真实运行")}
          </button>
        </div>
      </div>

      <OfflinePanel disabled={loadingGraph || saving || running || !!interrupted} />
      <WorkspacePortability graph={graph} disabled={loadingGraph || saving || running || !!interrupted} apply={copy => {
        if (loadingGraph || saving || running || interrupted) return;
        if (prior && !window.confirm(uiText("此前的未保存副本将被替换，确定继续？"))) return;
        setPrior({graph, idea: ideaInput});
        setGraph(copy); setIdeaInput(''); setRunSteps(null); setRecord(null); setMsg(null);
      }} />
      {prior && <button type="button" className="mb-3 min-h-11 text-sm underline" disabled={loadingGraph || saving || running || !!interrupted} onClick={() => {
        if (!window.confirm(uiText("将离开当前副本，未保存的改动会丢失。确定返回？"))) return;
        setGraph(prior.graph); setIdeaInput(prior.idea); setPrior(null);
        setRunSteps(null); setRecord(null); setMsg(null);
      }}>{uiText("返回打开副本前的工作流")}</button>}
      {msg && <div className="mb-3 text-sm text-amber-300">{msg}</div>}

      {interrupted && !running && <div className="mb-4 p-4 border border-amber-400/40 rounded-lg text-sm space-y-3">
        <p>{uiText("上次请求可能已执行。请在本页查询，结果在同一台服务器最多保留 15 分钟。不会自动重试。")}</p>
        <button className="cinema-btn cinema-btn-primary mr-4" onClick={recover}>{uiText("查询上次结果")}</button>
        <button className="underline" onClick={() => {
          if (!window.confirm('关闭后将无法在本页找回上次结果。已发出的调用仍可能计费，确定关闭？')) return;
          setInterrupted(null); setRecord(null); setRunSteps(null); setMsg(null);
        }}>{uiText("放弃恢复")}</button>
      </div>}
      {record && !interrupted && !running && <ReplayPanel key={record.id} record={record} graph={graph} idea={ideaInput} run={run} />}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 左: 编辑 */}
        <fieldset disabled={loadingGraph || running || !!interrupted} className="min-w-0 lg:col-span-2 space-y-3">
          <div className="flex items-center gap-2">
            <input value={graph.name} onChange={(e) => setName(e.target.value)} className="cinema-input min-w-0 flex-1 !text-sm" placeholder={uiText("工作流名称")} />
            {savedList.length > 0 && (
              <select onChange={(e) => e.target.value && loadWorkflow(e.target.value)} className="cinema-input max-w-[45%] !text-xs" defaultValue="">
                <option value="">{uiText("载入已存…")}</option>
                {savedList.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            )}
          </div>

          {/* 创意输入 (real 运行 / director 步用) */}
          <input value={ideaInput} onChange={(e) => setIdeaInput(e.target.value)} className="cinema-input w-full !text-sm" placeholder={uiText("创意 idea (真实运行时喂给 AI 导演)")} />

          {/* 调色板 */}
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map((k) => (
              <button key={k} onClick={() => addNode(k)} title={STEP_CATALOG[k].description}
                className="px-2 py-1 rounded-md text-[11px] border border-white/15 bg-white/5 hover:bg-white/10 inline-flex items-center gap-1">
                <Plus className="w-3 h-3" /> {STEP_CATALOG[k].label}
              </button>
            ))}
          </div>

          {/* 节点列表 */}
          <div className="space-y-2">
            {graph.nodes.map((n) => (
              <div key={n.id} className="rounded-lg border border-white/10 bg-white/5 p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono text-white/40">{n.id}</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">{STEP_CATALOG[n.kind]?.label || n.kind}</span>
                  </div>
                  <button onClick={() => removeNode(n.id)} className="text-rose-400/70 hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
                <input value={n.label} onChange={(e) => updateNode(n.id, { label: e.target.value })} className="cinema-input w-full !text-xs mb-2" placeholder={uiText("步骤标签")} />
                <div className="text-[10px] text-white/40 mb-1">{uiText("依赖 (勾选先决步骤):")}</div>
                <div className="flex flex-wrap gap-1.5">
                  {graph.nodes.filter((o) => o.id !== n.id).map((o) => (
                    <label key={o.id} className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer ${n.dependsOn.includes(o.id) ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' : 'border-white/15 text-white/50'}`}>
                      <input type="checkbox" className="hidden" checked={n.dependsOn.includes(o.id)} onChange={() => toggleDep(n.id, o.id)} />
                      {o.label}
                    </label>
                  ))}
                  {graph.nodes.length <= 1 && <span className="text-[10px] text-white/30">{uiText("无其他步骤")}</span>}
                </div>
              </div>
            ))}
            {graph.nodes.length === 0 && <div className="text-center text-white/40 text-sm py-8">{uiText("点上方调色板添加步骤")}</div>}
          </div>
        </fieldset>

        {/* 右: 校验 + 执行计划 + 结果 */}
        <div className="space-y-3">
          <div className="rounded-lg border border-white/10 bg-white/5 p-3">
            <div className="cinema-eyebrow mb-2 flex items-center gap-1.5">
              {validation.valid ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />} {uiText("校验")}
            </div>
            {validation.valid ? <div className="text-[11px] text-emerald-400">{uiText("通过 ✓")}</div> : (
              <ul className="text-[11px] text-rose-300 space-y-0.5 list-disc list-inside">{validation.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            )}
          </div>

          <div className="rounded-lg border border-white/10 bg-white/5 p-3">
            <div className="cinema-eyebrow mb-2">{uiText("执行计划 (层内并行)")}</div>
            {plan.ok ? (
              <div className="space-y-1.5">
                {plan.levels.map((lvl, i) => (
                  <div key={i} className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] text-white/40 w-10">{uiText("第")}{i + 1}{uiText("层")}</span>
                    {lvl.map((id) => <span key={id} className="px-1.5 py-0.5 rounded text-[10px] bg-white/10">{graph.nodes.find((n) => n.id === id)?.label || id}</span>)}
                  </div>
                ))}
              </div>
            ) : <div className="text-[11px] text-rose-300">{plan.error}</div>}
          </div>

          {runSteps && (
            <div className="rounded-lg border border-white/10 bg-white/5 p-3">
              <div className="cinema-eyebrow mb-2">{uiText("运行结果")}</div>
              <div className="space-y-1">
                {runSteps.map((s) => (
                  <div key={s.nodeId} className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5">
                      {s.status === 'done' ? <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        : s.status === 'failed' ? <XCircle className="w-3 h-3 text-rose-400" />
                        : s.status === 'running' ? <Loader2 className="w-3 h-3 text-indigo-400 animate-spin" />
                        : s.status === 'skipped' ? <AlertTriangle className="w-3 h-3 text-amber-400/60" />
                        : <span className="w-3 h-3 inline-block rounded-full border border-white/20" />}
                      {graph.nodes.find((n) => n.id === s.nodeId)?.label || s.nodeId}
                    </span>
                    <span className="text-white/40 tabular-nums">{s.reused ? '复用' : s.status === 'failed' ? '失败' : s.status === 'skipped' ? (record?.available.includes(s.nodeId) ? '保留' : '未执行') : s.ms ? `${s.ms}ms` : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
