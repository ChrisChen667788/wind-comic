'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

// Project-scoped voice selection. Only explicit audition and cloning may contact an engine.
import { useCallback, useEffect, useState, useRef } from 'react';
import {
  UserSound,
  CaretDown,
  CaretRight,
  Play,
  CircleNotch,
  FloppyDisk,
  UploadSimple,
} from '@phosphor-icons/react';
import { VoiceAuditions } from './VoiceAuditions';
import { VOICE_CATALOG } from '@/lib/character-studio';
import type { AssignmentSheet, VoiceChoices } from '@/lib/voice-assignment';
import { SUPPORTED_LANGUAGES, ttsReliable } from '@/lib/language-detect';

const own = (map: VoiceChoices, name: string) => Object.prototype.hasOwnProperty.call(map, name);
export function VoiceShelf({ projectId }: { projectId: string; characters: string[] }) {
  const uiText = useWorkbenchText();
  return <ProjectVoices key={projectId} projectId={projectId} />;
}

function ProjectVoices({ projectId }: { projectId: string }) {
  const [sheet, setSheet] = useState<AssignmentSheet | null>(null);
  const [base, setBase] = useState<VoiceChoices>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [conflict, setConflict] = useState(false);
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/voice-overrides';
  const [open, setOpen] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  const [auditionId, setAuditionId] = useState<string | null>(null);
  // v12.208:音色克隆 —— 上传音样 → MiniMax 克隆 → voiceId 进音色列表可绑定角色
  const [cloned, setCloned] = useState<Array<{ id: string; label: string }>>([]);
  const [cloneName, setCloneName] = useState('');
  const [cloning, setCloning] = useState(false);
  // v12.221 合规授权门:克隆他人声音须先勾选授权声明 + 选用途,否则禁止提交。
  const [consentChecked, setConsentChecked] = useState(false);
  const [clonePurpose, setClonePurpose] = useState('drama_production');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const doClone = useCallback(async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setSavedMsg('请先选择音样文件(WAV/MP3,≥10s、≤5MB)');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setSavedMsg('音样需 ≤5MB');
      return;
    }
    if (!consentChecked) {
      setSavedMsg('请先勾选授权声明:须确认已获被克隆人授权');
      return;
    }
    setCloning(true);
    setSavedMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (cloneName.trim()) fd.append('name', cloneName.trim());
      // v12.221:授权凭证随请求提交,后端落 consent_log 后才执行克隆。
      fd.append('consent_authorized', 'true');
      fd.append('consent_purpose', clonePurpose);
      fd.append('consent_owner_declaration', '我确认已获被克隆人授权,仅用于合法用途');
      const res = await fetch('/api/voice-clone', { method: 'POST', body: fd });
      const b = await res.json();
      if (!res.ok) throw new Error(b.error || '克隆失败');
      setCloned((arr) => [
        ...arr.filter((v) => v.id !== b.voiceId),
        { id: b.voiceId, label: `${cloneName.trim() || b.voiceId} [克隆]` },
      ]);
      setSavedMsg(`✓ 克隆成功:${b.voiceId} —— 已加入下拉,选给角色后保存即生效`);
      if (fileRef.current) fileRef.current.value = '';
      setCloneName('');
    } catch (e) {
      setSavedMsg(e instanceof Error ? e.message : '克隆失败');
    } finally {
      setCloning(false);
    }
  }, [cloneName, consentChecked, clonePurpose]);

  const dirty =
    Object.keys(base).length !== Object.keys(overrides).length ||
    Object.keys(overrides).some((key) => !own(base, key) || base[key] !== overrides[key]);
  const locked = loading || saving || conflict || !!error;
  useEffect(() => {
    if (!refresh) return;
    const controller = new AbortController();
    setLoading(true);
    setSavedMsg(null);
    setError('');
    (async () => {
      try {
        const res = await fetch(endpoint + '?plan=1', { signal: controller.signal, cache: 'no-store' });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok || !data.sheet?.revision || !Array.isArray(data.sheet.rows) || !data.overrides) {
          if ([401, 403, 404].includes(res.status)) {
            setSheet(null);
            setOverrides({});
            setBase({});
            setCloned([]);
          }
          setError(data.message || '未能读取分配表，请重新读取。');
          return;
        }
        setSheet(data.sheet);
        setBase(data.overrides);
        setOverrides(data.overrides);
        setConflict(false);
      } catch {
        if (!controller.signal.aborted) setError('未能读取分配表，当前选择尚未保存。');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [endpoint, refresh]);

  function reload() {
    if (!dirty || window.confirm('重新读取将放弃尚未保存的选择，继续吗？')) setRefresh((n) => n + 1);
  }

  const audition = useCallback(
    async (c: string, voiceId: string) => {
      if (!sheet?.spend) return;
      setAuditionId(c);
      setSavedMsg(null);
      try {
        const res = await fetch('/api/voice-sample', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voiceId }),
        });
        const b = await res.json();
        if (b.ok && b.audioUrl) {
          try {
            await new Audio(b.audioUrl).play();
          } catch {
            setSavedMsg('当前浏览器无法播放这段试听。');
          }
        } else setSavedMsg(b.message || '试听失败(需 TTS 引擎)');
      } catch (e) {
        setSavedMsg(e instanceof Error ? e.message : '试听失败');
      } finally {
        setAuditionId(null);
      }
    },
    [sheet],
  );

  const save = useCallback(async () => {
    if (!sheet?.edit || !dirty || locked) return;
    setSaving(true);
    setSavedMsg(null);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrides, revision: sheet.revision }),
      });
      const b = await res.json();
      if (!res.ok || !b.ok || !b.revision) {
        if ([401, 403, 404].includes(res.status)) {
          setSheet(null);
          setBase({});
          setOverrides({});
          setCloned([]);
          setError('项目访问权限已变化，请重新读取。');
          return;
        }
        if (res.status === 409) setConflict(true);
        setSavedMsg(b.message || '音色未保存，请重试。');
        return;
      }
      setSheet({ ...sheet, revision: b.revision });
      setBase(b.overrides);
      setOverrides(b.overrides);
      setSavedMsg('已保存，下次合成或重录时生效。现有录音未改动。');
    } catch {
      setSavedMsg('保存结果未确认。已保留选择，请核对后再试。');
    } finally {
      setSaving(false);
    }
  }, [endpoint, sheet, dirty, locked, overrides]);

  const rows = sheet?.rows || [];
  return (
    <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.02] p-3 mb-3 text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!open && (!refresh || (!dirty && !saving && !loading))) setRefresh((n) => n + 1);
          setOpen(!open);
        }}
        className="flex min-h-9 w-full items-center gap-2 text-left text-white/85"
      >
        {open ? <CaretDown /> : <CaretRight />}
        <UserSound /> 角色音色分配表 {sheet && ' · ' + rows.length + ' 组'}
        {dirty && <span className="text-amber-300">未保存</span>}
      </button>
      {open && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-white/65">
            <span>保存只影响后续合成和重录。全片统一音色优先。</span>
            <button
              type="button"
              className="min-h-9 text-cyan-200 underline"
              disabled={loading || saving}
              onClick={reload}
            >
              重新读取
            </button>
          </div>
          {loading && <p role="status">正在读取项目音色…</p>}
          {error && (
            <p role="alert" className="text-amber-200">
              {error}
            </p>
          )}
          {sheet && !rows.length && <p>主稿暂无对白镜头。添加台词后重新读取。</p>}
          {sheet && !sheet.edit && <p>当前为只读，只有制片人和编辑能调整分配。</p>}
          {rows.map(({ speaker: c, automatic, fixed, uses }) => {
            const overridden = own(overrides, c);
            const cur = overridden ? overrides[c] : automatic;
            const inCatalog = VOICE_CATALOG.some((v) => v.id === cur);
            const known = inCatalog || cloned.some((v) => v.id === cur);
            const languages = [...new Set(uses.map((u) => u.language))];
            const label = c || '未标注说话人';
            return (
              <section
                key={c}
                aria-label={label}
                className="min-w-0 space-y-2 rounded-lg border border-white/10 bg-black/15 p-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <strong className="break-all text-sm text-white">{label}</strong>
                  <span className="text-cyan-200">
                    {overridden ? '手动指定' : fixed ? '已定音' : c ? '自动建议' : '默认旁白'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={label + '的音色'}
                    value={cur}
                    disabled={!sheet?.edit || locked || !c}
                    onChange={(e) => {
                      setSavedMsg(null);
                      setOverrides({ ...overrides, [c]: e.target.value });
                    }}
                    className="min-h-10 min-w-0 flex-1 rounded border border-white/20 bg-[#1a1a24] px-2 text-white/90"
                  >
                    {!known && <option value={cur}>目录外音色（已保留）</option>}
                    {VOICE_CATALOG.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} · {v.tone}
                      </option>
                    ))}
                    {cloned.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                  {sheet?.spend && known && (
                    <button
                      type="button"
                      onClick={() => inCatalog ? setCompare(compare === c ? null : c) : audition(c, cur)}
                      disabled={locked || auditionId !== null}
                      className="inline-flex min-h-10 items-center gap-1 rounded border border-white/20 px-2"
                    >
                      {auditionId === c ? <CircleNotch className="animate-spin" /> : <Play />}{inCatalog ? (compare === c ? '收起试音' : '对比试音') : '试听'}
                    </button>
                  )}
                </div>
                {sheet?.spend && compare === c && inCatalog && uses.length > 0 && (
                  <VoiceAuditions key={JSON.stringify([c,cur,uses,refresh])} projectId={projectId} shots={uses.map(u=>u.shot)} initialVoice={cur}/>
                )}
                {!known && <p className="text-amber-200">目录中找不到原音色，请核对来源。不会自动替换。</p>}
                <details className="text-white/70">
                  <summary className="cursor-pointer py-1">
                    {uses.length} 镜 · {languages.map((l) => SUPPORTED_LANGUAGES[l].nativeName).join(' / ')}{' '}
                    · 查看场次
                  </summary>
                  <ul className="max-h-48 space-y-1 overflow-auto py-1">
                    {uses.map((u, i) => (
                      <li key={i}>
                        {u.scene ? '第 ' + u.scene + ' 场' : '未标场次'} · 第 {u.shot} 镜 ·{' '}
                        {SUPPORTED_LANGUAGES[u.language].nativeName}
                        {!ttsReliable(u.language) && ' · 需核对语种支持'}
                      </li>
                    ))}
                  </ul>
                </details>
                {overridden && sheet?.edit && (
                  <button
                    type="button"
                    disabled={locked}
                    className="min-h-8 text-cyan-200 underline"
                    onClick={() => {
                      const next = { ...overrides };
                      delete next[c];
                      setOverrides(next);
                      setSavedMsg(null);
                    }}
                  >
                    {fixed ? '恢复已定音色' : '恢复自动建议'}
                  </button>
                )}
              </section>
            );
          })}
          {sheet?.spend && <p className="text-white/60">音色目录不代表账号已开通。试听和克隆可能计费。</p>}
          {sheet?.edit && rows.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={save}
                disabled={locked || !dirty}
                className="inline-flex min-h-10 items-center gap-2 rounded bg-cyan-200 px-4 font-medium text-slate-900 disabled:opacity-50"
              >
                {saving ? <CircleNotch className="animate-spin" /> : <FloppyDisk />}
                {saving ? '保存中…' : '保存音色'}
              </button>
              <button
                type="button"
                disabled={loading || saving || !dirty}
                className="min-h-10 underline disabled:opacity-40"
                onClick={() => {
                  setOverrides(base);
                  setSavedMsg(null);
                }}
              >
                撤销改动
              </button>
            </div>
          )}
          {savedMsg && (
            <p role={conflict ? 'alert' : 'status'} className="break-words text-amber-100">
              {savedMsg}
            </p>
          )}
          {conflict && !savedMsg && <p role="alert">已有新的音色分配，请重新读取。</p>}
          {/* v12.208:音色克隆 —— 上传音样(≥10s 干净人声)克隆专属音色,voiceId 进上方下拉可绑定角色 */}
          {/* v12.221:合规授权门 —— 克隆他人声音属深度合成,须勾选授权声明 + 选用途才能提交 */}
          {sheet?.spend && !error && (
            <div className="mt-2 pt-2 border-t border-white/10 space-y-1.5">
              <div className="text-[10px] text-white/45">
                🎤 克隆专属音色(上传 ≥10s 干净人声,WAV/MP3 ≤5MB)
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <input
                  ref={fileRef}
                  type="file"
                  accept="audio/*"
                  className="text-[10px] text-white/60 max-w-[150px]"
                />
                <input
                  value={cloneName}
                  onChange={(e) => setCloneName(e.target.value)}
                  placeholder="音色名(如 老陈)"
                  className="bg-white/[0.04] border border-white/10 rounded px-1.5 py-1 text-[11px] text-white/80 outline-none w-[100px]"
                />
                <select
                  value={clonePurpose}
                  onChange={(e) => setClonePurpose(e.target.value)}
                  className="bg-white/[0.04] border border-white/10 rounded px-1.5 py-1 text-[10px] text-white/80 outline-none"
                  title="克隆用途(合规记录)"
                >
                  <option value="drama_production">用途:短剧配音</option>
                  <option value="ad_production">用途:广告配音</option>
                  <option value="personal_project">用途:个人项目</option>
                  <option value="other">用途:其他</option>
                </select>
              </div>
              <label className="flex items-start gap-1.5 text-[10px] text-white/55 cursor-pointer leading-snug">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 accent-amber-400"
                />
                <span>
                  我确认<b className="text-white/75">已获被克隆人授权</b>
                  ,仅用于合法用途,并已知悉深度合成合规要求(《深度合成管理规定》)。
                </span>
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={doClone}
                  disabled={cloning || !consentChecked}
                  className="cinema-btn !px-2 !py-1 !text-[10px] inline-flex items-center gap-1 disabled:opacity-40"
                  title={consentChecked ? '克隆音色' : '请先勾选授权声明'}
                >
                  {cloning ? (
                    <CircleNotch className="w-3 h-3 animate-spin" />
                  ) : (
                    <UploadSimple className="w-3 h-3" />
                  )}
                  {cloning ? '克隆中…(约10-30s)' : '克隆音色'}
                </button>
                {!consentChecked && (
                  <span className="text-[9px] text-amber-300/70">← 勾选授权后可克隆</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
