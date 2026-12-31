'use client';

import { useEffect, useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import { maxFrameBytes, trialInputs, trialLimit, validatePlan, type CastMember, type RoleBinding, type RolePlan } from '@/lib/omni-cast';

const endpoint = '/api/tools/kling-elements';
const blank = (): RoleBinding => ({ id: '', name: '', elementId: '', action: '' });
function headers() {
  const h = new Headers();
  const token = getToken();
  if (token) h.set('Authorization', 'Bearer ' + token);
  return h;
}

export function OmniCast({ zh, onClose, onPending }: {
  zh: boolean; onClose: () => void; onPending: (value: boolean) => void;
}) {
  const t = (cn: string, en: string) => zh ? cn : en;
  const [cast, setCast] = useState<CastMember[] | null>(null);
  const [roles, setRoles] = useState<RoleBinding[]>([blank()]);
  const [mode, setMode] = useState<RolePlan['mode']>('elements');
  const [scene, setScene] = useState('');
  const [aspect, setAspect] = useState('9:16');
  const [frame, setFrame] = useState('');
  const [badFrame, setBadFrame] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState('');
  const [message, setMessage] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const fileVersion = useRef(0);
  const plan = { mode, scene, roles: mode === 'elements' ? roles : [] };
  const issue = validatePlan(plan, zh);
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const c of cast ?? []) {
    if (seen.has(c.name)) duplicates.add(c.name);
    seen.add(c.name);
  }

  useEffect(() => {
    const abort = new AbortController();
    fetch(endpoint, { cache: 'no-store', headers: headers(), signal: abort.signal })
      .then(async res => {
        const data = res.ok ? await res.json() : null;
        if (!abort.signal.aborted) setCast(Array.isArray(data?.characters) ? data.characters : []);
      }).catch(() => { if (!abort.signal.aborted) setCast([]); });
    return () => abort.abort();
  }, []);

  function chooseFrame(file?: File) {
    const version = ++fileVersion.current;
    setFrame('');
    setBadFrame(false);
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > maxFrameBytes) {
      setBadFrame(true);
      return;
    }
    const reader = new FileReader();
    const fail = () => { if (version === fileVersion.current) setBadFrame(true); };
    reader.onerror = fail;
    reader.onload = () => {
      if (version !== fileVersion.current) return;
      const img = new Image();
      img.onerror = fail;
      img.onload = () => {
        if (version !== fileVersion.current) return;
        const w = img.naturalWidth, h = img.naturalHeight;
        if (Math.min(w, h) < 300 || w * h > 32_000_000 || w / h < 0.4 || w / h > 2.5) return fail();
        setFrame(img.src);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  function edit(index: number, patch: Partial<RoleBinding>) {
    setRoles(rows => rows.map((r, i) => i === index ? { ...r, ...patch } : r));
  }

  async function submit() {
    if (lock.current || issue || !frame || uncertain) return;
    const n = plan.roles.length;
    if (!window.confirm(t(
      '向可灵发送首帧、镜头描述和 ' + n + ' 个主体，生成一条可能收费的 5 秒视频。已确认素材授权并提交？',
      'Send your frame, prompt and ' + n + ' elements to Kling for one 5-second video? Confirm usage rights and possible charges.',
    ))) return;
    lock.current = true;
    onPending(true);
    setPending(true);
    setResult('');
    setMessage('');
    try {
      const h = headers();
      h.set('Content-Type', 'application/json');
      h.set('X-Confirm-Kling-Trial', mode);
      const res = await fetch(endpoint, { method: 'POST', headers: h, cache: 'no-store', body: JSON.stringify({ frame, aspect, plan }) });
      const data = await res.json();
      if (res.status === 409 && data.error === 'stale') {
        setMessage(t('角色已变更。请重新打开并核对角色库。没有发起试拍。', 'The cast changed. Reopen and check your library. No trial was sent.'));
        return;
      }
      if (res.status >= 400 && res.status < 500 && ['input', 'size', 'configuration', 'frame', 'confirmation'].includes(data.error)) {
        setMessage(t('请检查输入和本机配置。没有发起试拍。', 'Check your inputs and local setup. No trial was sent.'));
        return;
      }
      if (!res.ok || typeof data.videoUrl !== 'string' || !/^(?:https:\/\/|\/(?!\/))/.test(data.videoUrl)) throw Error();
      setResult(data.videoUrl);
    } catch {
      setUncertain(true);
    } finally {
      lock.current = false;
      setPending(false);
      onPending(false);
    }
  }

  const input = 'cinema-input block w-full min-w-0 mt-1 text-sm';
  return <div className="mt-3 space-y-3 rounded-xl bg-white/5 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">{t('使用自己的首帧', 'Use your first frame')}</h4>
      <button type="button" disabled={pending} onClick={onClose}>{t('清空并返回', 'Clear and return')}</button>
    </div>
    <fieldset disabled={pending || uncertain} className="min-w-0 space-y-3" onChange={() => { setMessage(''); setResult(''); }}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-[1fr_2fr]">
        <div className="min-w-0">
          <label>{t('选择首帧', 'First frame')}
            <input className="mt-2 block w-full min-w-0 text-xs" type="file" accept="image/png,image/jpeg" onChange={e => chooseFrame(e.target.files?.[0])} />
          </label>
          <p className="mt-1 text-xs opacity-80">PNG / JPEG · ≤ 6 MiB · ≤ 32MP<br/>300px+ · 2:5 – 5:2</p>
          {badFrame && <p role="alert">{t('无法读取或尺寸不符，请更换首帧。', 'Invalid image or size. Choose another frame.')}</p>}
          {frame && <img alt={t('首帧预览', 'First frame preview')} src={frame} className="mt-2 max-h-40 w-full rounded-lg object-contain" />}
        </div>
        <div className="min-w-0">
          <label>{t('镜头描述', 'Shot description')}
            <textarea className={input} rows={3} maxLength={2000} value={scene} onChange={e => setScene(e.target.value)}/>
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <label>{t('画幅', 'Aspect ratio')} <select className="cinema-input" value={aspect} onChange={e => setAspect(e.target.value)}>
              {['9:16', '16:9', '1:1'].map(a => <option key={a}>{a}</option>)}
            </select></label>
            <span>720p · 5s</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-4">
        {(['elements', 'frame'] as const).map(key => <label key={key}>
          <input type="radio" checked={mode === key} onChange={() => setMode(key)}/> {key === 'elements' ? t('首帧与注册主体', 'Frame and elements') : t('仅首帧', 'First frame only')}
        </label>)}
      </div>
      {mode === 'elements' ? <>
        <p className="text-xs leading-5 opacity-80">{t('选本人角色并核对可灵已注册的主体 ID。试拍最多 3 人。普通参考图、任务号或密钥不能替代主体 ID。请在可灵核对归属。', 'Match your characters with registered Kling element IDs. Up to three roles. Do not enter image URLs, job IDs or keys. Check ownership at the provider.')}</p>
        {cast?.length === 0 && <p role="status">{t('未读到本人角色。请检查角色库与登录状态，或主动改为仅首帧。', 'No characters available. Check your library and login, or select first frame only.')}</p>}
        {roles.map((r, i) => <div key={i} className="grid min-w-0 gap-2 rounded-lg border border-white/10 p-2 sm:grid-cols-2">
          <label className="min-w-0">{t('角色 ', 'Character ')}{i + 1}
            <select aria-label={t('角色 ', 'Character ') + (i + 1)} className={input} value={r.id} onChange={e => {
              const next = cast?.find(c => c.id === e.target.value);
              edit(i, { ...blank(), ...next });
            }}>
              <option value="">{t('选择角色', 'Select character')}</option>
              {cast?.map(c => <option key={c.id} value={c.id}>{c.name}{duplicates.has(c.name) ? ' · ' + c.id.slice(-6) : ''}</option>)}
            </select>
          </label>
          <label className="min-w-0">{t('主体 ID ', 'Element ID ')}{i + 1}
            <input autoComplete="off" className={input} maxLength={128} value={r.elementId} onChange={e => edit(i, { elementId: e.target.value.trim() })} />
          </label>
          <label className="min-w-0 sm:col-span-2">{t('位置和动作 ', 'Position and action ')}{i + 1}
            <input className={input} value={r.action} maxLength={300} onChange={e => edit(i, { action: e.target.value })}/>
          </label>
          {roles.length > 1 && <button type="button" className="justify-self-start text-xs" onClick={() => { setRoles(roles.filter((_, j) => i !== j)); setResult(''); }}>{t('移除角色 ', 'Remove role ')}{i + 1}</button>}
        </div>)}
        {roles.length < trialLimit && <button type="button" className="cinema-btn" onClick={() => { setRoles([...roles, blank()]); setResult(''); }}>{t('添加角色', 'Add role')}</button>}
      </> : <p>{t('保留当前首帧。角色和主体 ID 不会发送，切回可继续编辑。', 'Your frame stays selected. Characters and element IDs are omitted. Switch back to edit them.')}</p>}
      {issue ? <p role="status" className="text-amber-200">{issue}</p> : <div className="break-words rounded-lg bg-black/20 p-3 text-xs leading-5">
        <strong>{t('发送预览', 'Request preview')} · {aspect} · {plan.roles.length} {t('个主体', 'elements')}</strong>
        {plan.roles.map((r, i) => <div key={r.id}>@actor_{i+1} → {r.name} · …{r.elementId.slice(-4)}</div>)}
        <p className="mt-1 whitespace-pre-wrap">{trialInputs(plan).prompt}</p>
      </div>}
      <button type="button" className="cinema-btn" disabled={!!issue || !frame} onClick={submit}>
        {pending ? t('试拍中…', 'Working…') : t('确认试拍（可能收费）', 'Confirm trial (possible charges)')}
      </button>
    </fieldset>
    {message && <p role="alert">{message}</p>}
    {uncertain && <div role="alert" className="space-y-2">
      <p>{t('结果未确认。请先核对上游任务和账单。没有自动改为仅首帧或重新提交。', 'Result unconfirmed. Check provider tasks and billing. No fallback or retry was sent.')}</p>
      <button type="button" className="cinema-btn" onClick={() => setUncertain(false)}>{t('已核对，返回编辑', 'Checked, return to editing')}</button>
    </div>}
    {result && <video src={result} className="max-h-96 w-full" controls playsInline preload="none" />}
  </div>;
}
