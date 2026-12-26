'use client';

/**
 * components/assets/stage-model-generator (v13.36) — 用 Tripo 生成模型。
 *
 * 点「生成」先查库:库里有合适的就摆出来让用户直接用,明确点了「都不合适」才花钱。
 * 按钮上写的积分与服务端记账同一份价目(lib/stage-model-generate)。
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CircleNotch, MagicWand } from '@phosphor-icons/react';
import { creditsToCny, GENERATE_IMAGE_MAX_MB, GENERATE_PROMPT_MAX, generationCredits, isDualMode, studioEstimate, type DesktopMode, type GenerateJob, type GeneratorInfo } from '@/lib/stage-model-generate';
import { GRADE_HINT, MODEL_CATEGORIES, MODEL_GRADES, type ModelCategory, type ModelGrade, type StageModel } from '@/lib/stage-models';

const field = 'bg-transparent border border-[var(--cinema-border)] rounded px-1.5 py-1 text-[11px]';
const POLL_MS = 3000;

export function StageModelGenerator({ open, seed, category: tab, request, renderMatch, onDone, onClose }: {
  /** 收起时只剩正在做的任务 —— 付过钱的东西不能因为面板关着就看不见 */
  open: boolean;
  /** 打开时带过来的描述(搜索框里的字) */
  seed: string;
  category: ModelCategory;
  /** 带上登录凭证的 fetch 选项 */
  request: (init?: RequestInit) => RequestInit;
  /** 库里已有的怎么画(与素材库同一种卡片) */
  renderMatch: (m: StageModel) => ReactNode;
  onDone: (m: StageModel, job: GenerateJob) => void;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<GeneratorInfo | null>(null);
  const [infoError, setInfoError] = useState('');
  const [jobs, setJobs] = useState<GenerateJob[]>([]);
  const [prompt, setPrompt] = useState('');
  const [category, setCategory] = useState(tab);
  const [grade, setGrade] = useState<ModelGrade>('white');
  const [image, setImage] = useState<File | null>(null);
  const [matches, setMatches] = useState<StageModel[] | null>(null);
  const [mode, setMode] = useState<DesktopMode | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = useRef(onDone);
  done.current = onDone;
  const req = useRef(request);
  req.current = request;

  useEffect(() => { if (open) { setPrompt((p) => seed || p); setCategory(tab); setMatches(null); setError(''); } }, [open, seed, tab]);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch('/api/stage-models/generate', req.current());
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) setInfoError(b.error || b.message || `HTTP ${r.status}`);
        else { setInfo(b); setJobs(b.jobs ?? []); }
      } catch (e) { if (live) setInfoError(e instanceof Error ? e.message : String(e)); }
    })();
    return () => { live = false; };
  }, []);

  // 有没做完的任务就一直问进度;页面重开时从接口里领回来的也在这里接着等
  const poll = useCallback(async (job: GenerateJob) => {
    try {
      const r = await fetch(`/api/stage-models/generate/${job.id}`, req.current());
      const b = await r.json().catch(() => ({}));
      if (!r.ok || !b.job) return;   // 这次没问到,下一轮再问
      const next = b.job as GenerateJob;
      setJobs((list) => (next.status === 'done' ? list.filter((j) => j.id !== next.id) : list.map((j) => (j.id === next.id ? next : j))));
      if (next.status === 'done' && next.model) done.current(next.model, next);
    } catch { /* 断网:下一轮再问 */ }
  }, []);
  const waiting = jobs.filter((j) => j.status !== 'failed' && j.status !== 'done');
  const key = waiting.map((j) => j.id).join();
  const latest = useRef(waiting);
  latest.current = waiting;
  useEffect(() => {
    if (!key) return;
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await Promise.all(latest.current.map(poll));     // 等上一轮回来再排下一轮:入库那次要下载,可能好几秒
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => { stop = true; clearTimeout(timer); };
  }, [key, poll]);

  const credits = generationCredits(grade, !!image);
  const webCredits = studioEstimate(grade, !!image);
  const desktop = info?.desktop;
  const webEnabled = desktop?.studio && desktop.studioLimits && desktop.studioLimits.per_job >= webCredits;
  const apiEnabled = desktop?.api && desktop.apiLimits && desktop.apiLimits.per_job >= credits;
  const unavailable = !!desktop && (!mode ? !info?.nativeApi : mode === 'api' ? !apiEnabled : !webEnabled || (isDualMode(mode) && !apiEnabled));
  const price = mode === 'studio' ? `网页预计 ${webCredits} 分`
    : mode === 'api' ? `本机开发者 ${credits} 分`
    : mode === 'quality' || mode === 'expiring' ? `开发者 ${credits} 分或网页预计 ${webCredits} 分`
    : mode ? `开发者 ${credits} 分，余额不足时改用网页预计 ${webCredits} 分`
    : info?.mock ? '演示模式,不花钱' : `${credits} 积分,约 ¥${creditsToCny(credits, info?.cnyPerCredit).toFixed(2)}`;
  // 改了任何一项,上次查到的「库里已有」就不作数了
  const edit = (f: () => void) => { f(); setMatches(null); setError(''); };

  async function submit(confirmed: boolean) {
    setBusy(true); setError('');
    try {
      const form = new FormData();
      form.set('prompt', prompt); form.set('category', category); form.set('grade', grade);
      if (mode) {
        form.set('desktop', mode);
        if (mode !== 'api') form.set('studioCap', String(webCredits));
        if (mode !== 'studio') form.set('apiCap', String(credits));
      }
      if (image) form.set('image', image);
      if (confirmed) form.set('confirmed', '1');
      const r = await fetch('/api/stage-models/generate', req.current({ method: 'POST', body: form }));
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || b.message || `HTTP ${r.status}`);
      if (b.matches) { setMatches(b.matches); return; }
      setMatches(null);
      const job = b.job as GenerateJob;
      setJobs((list) => [...list.filter((j) => j.id !== job.id), job]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  /** 关掉一条失败提示;留着原文件的那种要问一句,清掉就下载不到了 */
  async function dismiss(j: GenerateJob) {
    if (j.fileUrl && !confirm('原文件还没下载的话,清掉就拿不回来了。确定不要了?')) return;
    const r = await fetch(`/api/stage-models/generate/${j.id}`, req.current({ method: 'DELETE' })).catch(() => null);
    if (j.fileUrl && !r?.ok) { setError('没清掉,稍后再试'); return; }
    setJobs((list) => list.filter((x) => x.id !== j.id));
  }

  if (!open && !jobs.length) return null;
  return (
    <div data-model-generator={open ? 'open' : 'jobs'} className="space-y-2 rounded-md border border-[var(--cinema-amber)]/50 p-2 text-[11px]">
      {open && infoError && <p role="alert" className="text-[var(--cinema-amber)]">读不到生成服务的状态:{infoError}</p>}
      {open && desktop && !desktop.studio && <p>本机 Studio 未就绪，请核对授权和预算，暂不调用网页积分。</p>}
      {open && info && !info.available && !desktop && (
        <p>还没接入 Tripo。部署的人在 <code>.env.local</code> 里配 <code>TRIPO_API_KEY</code> 后就能用;现在可以上传 GLB,或用自带的白模。</p>
      )}
      {open && info?.available && (
        <form onSubmit={(e) => { e.preventDefault(); void submit(false); }}>
          {/* 提交期间锁住:查库的结果要和屏幕上选的对得上,不然按精模查到的列表会盖在白模的选择上 */}
          <fieldset disabled={busy} className="min-w-0 space-y-1.5">
          {desktop && (
            <div className="space-y-1">
              <label>建模渠道{' '}
                <select aria-label="建模渠道" value={mode} onChange={(e) => edit(() => setMode(e.target.value as DesktopMode | ''))} className={field}>
                  <option value="">{info?.nativeApi ? '仅服务端 API' : '请选择本机积分渠道'}</option>
                  {info?.nativeApi && <option value="fallback" disabled={!webEnabled}>服务端 API → 网页积分</option>}
                  <option value="api" disabled={!apiEnabled}>仅本机 CLI</option>
                  <option value="auto" disabled={!webEnabled || !apiEnabled}>本机 CLI → 网页积分</option>
                  <option value="expiring" disabled={!webEnabled || !apiEnabled}>临期网页积分优先</option>
                  <option value="quality" disabled={!webEnabled || !apiEnabled}>按同类资产验收记录选择</option>
                  <option value="studio" disabled={!webEnabled}>仅网页积分</option>
                </select>
              </label>
              {desktop.studioLimits && <p>网页限额 · 单次 {desktop.studioLimits.per_job} 分 / 单日 {desktop.studioLimits.per_day} 分 / Wind Comic 项目 {desktop.studioLimits.per_project} 分</p>}
              {desktop.apiLimits && <p>本机 CLI 限额 · 单次 {desktop.apiLimits.per_job} 分 / 单日 {desktop.apiLimits.per_day} 分 / Wind Comic 项目 {desktop.apiLimits.per_project} 分</p>}
              {mode && <p>{mode === 'api' ? '仅使用本机开发者积分。' : '本次允许使用个人 Studio 积分。网页报价与开发者单独核算。'}原件自动归档至本机模型库。{unavailable && '当前档位超过单次限额或未授权。'}</p>}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <input aria-label="要什么样的模型" value={prompt} maxLength={GENERATE_PROMPT_MAX} placeholder="要什么,例如:复古红丝绒沙发"
              onChange={(e) => edit(() => setPrompt(e.target.value))} className={`${field} min-w-48 flex-1`} />
            <select aria-label="生成的分类" value={category} onChange={(e) => edit(() => setCategory(e.target.value as ModelCategory))} className={field}>
              {(Object.keys(MODEL_CATEGORIES) as ModelCategory[]).map((c) => <option key={c} value={c}>{MODEL_CATEGORIES[c]}</option>)}
            </select>
            <select aria-label="生成的精细度" value={grade} title={GRADE_HINT[grade]} onChange={(e) => edit(() => setGrade(e.target.value as ModelGrade))} className={field}>
              {(Object.keys(MODEL_GRADES) as ModelGrade[]).map((g) => <option key={g} value={g}>{MODEL_GRADES[g]} · {mode === 'studio' ? studioEstimate(g, !!image) : generationCredits(g, !!image)} 积分</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1" title={`给一张干净的单件图效果更好(PNG / JPG / WebP,≤ ${GENERATE_IMAGE_MAX_MB}MB)，以所选渠道报价为准`}>
              参考图(可选)
              <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="参考图" className="max-w-44 text-[10px]"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  edit(() => setImage(f));
                  if (f && f.size > GENERATE_IMAGE_MAX_MB * 1024 * 1024) { e.target.value = ''; setImage(null); setError(`图片超过 ${GENERATE_IMAGE_MAX_MB}MB`); }
                }} />
            </label>
            <button type="submit" disabled={busy || unavailable || prompt.trim().length < 2} className="ml-auto flex items-center gap-1 rounded border border-[var(--cinema-amber)] px-2.5 py-1 disabled:opacity-50">
              {busy ? <CircleNotch size={12} className="animate-spin" /> : <MagicWand size={12} />} 生成({price})
            </button>
            <button type="button" onClick={onClose} className="opacity-60 hover:opacity-100">收起</button>
          </div>
          </fieldset>
        </form>
      )}
      {error && <p role="alert" className="text-[var(--cinema-amber)]">{error}</p>}
      {open && matches && (
        <section aria-label="库里已有的" data-generate-matches>
          <p className="mb-1">库里已经有这些,直接用不花钱:</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{matches.map(renderMatch)}</div>
          <button type="button" disabled={busy || unavailable} onClick={() => submit(true)} className="mt-2 rounded border border-[var(--cinema-border)] px-2.5 py-1 hover:border-[var(--cinema-amber)] disabled:opacity-50">
            都不合适,生成新的({price})
          </button>
        </section>
      )}
      {jobs.map((j) => (
        <div key={j.id} data-generate-job={j.status} role={j.status === 'failed' ? 'alert' : 'status'} className="flex flex-wrap items-center gap-2">
          {j.channel && <span>{j.channel === 'studio' ? '网页积分' : j.channel === 'api' ? '开发者积分' : '本机路由'}</span>}
          {j.status === 'failed' ? <span className="text-[var(--cinema-amber)]">「{j.prompt.slice(0, 20)}」{j.error}</span> : (
            <span className="flex items-center gap-1"><CircleNotch size={12} className="animate-spin" />「{j.prompt.slice(0, 20)}」{j.status === 'saving' ? '正在下载入库' : `生成中 ${j.progress}%`},通常 1–3 分钟,可以先去做别的</span>
          )}
          {j.status !== 'failed' && j.error && <span className="opacity-70">{j.error}</span>}
          {j.fileUrl && <a href={j.fileUrl} download="tripo-model.glb" className="underline">下载原文件</a>}
          {j.status === 'failed' && <button type="button" onClick={() => dismiss(j)} className="opacity-60 hover:opacity-100">{j.fileUrl ? '不要了' : '知道了'}</button>}
        </div>
      ))}
    </div>
  );
}
