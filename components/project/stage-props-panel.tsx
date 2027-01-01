'use client';

import { useWorkbenchLocale, useWorkbenchText } from '@/hooks/use-workbench-text';
import { workbenchFormatter } from '@/lib/workbench-formats';

/**
 * components/project/stage-props-panel (v13.35) — 导演台上的道具与场景模型。
 *
 * 上面列出已经摆上台的,下面展开素材库挑新的。角色模型不单独摆:它替换某个人物的人偶,
 * 站位、朝向都跟着那个人走。
 */

import { useState } from 'react';
import { StagePartPicker } from './stage-part-picker';
import { StageGradePicker } from './stage-grade-picker';
import { X } from '@phosphor-icons/react';
import { AddModelButton, StageModelLibrary } from '@/components/assets/stage-model-library';
import { placeModel, toModelRef, type StageModel } from '@/lib/stage-models';
import { isPromptEn, propSizeM, STAGE_MAX_PROPS, STAGE_PROP_EN_MAX, type StageProp } from '@/lib/stage-props';
import type { StageActor } from '@/lib/stage-blocking';

const num = 'bg-transparent border border-[var(--cinema-border)] rounded px-1 py-0.5 text-[11px] w-14';

/**
 * 能正常打字的数字框。直接把数值绑给 value,打「0.5」的第一个字符「0」就因为不合法被弹回原值,
 * 清空也清不掉 —— 编辑期间先留着原样的文字,合法的才往外送,离开时恢复成实际生效的值。
 */
function NumberField({ value, allow, onValue, ...rest }: { value: number; allow: (v: number) => boolean; onValue: (v: number) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'>) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input {...rest} type="number" className={num} value={draft ?? value} onBlur={() => setDraft(null)}
      onChange={(e) => {
        setDraft(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value.trim() !== '' && allow(v)) onValue(v);
      }} />
  );
}

export function StagePropsPanel({ props, propLocked, actors, shotText, onChange, onStandIn, onFocus }: {
  props: StageProp[];
  propLocked?: (p: StageProp) => boolean;
  actors: StageActor[];
  shotText?: string;
  onChange: (next: StageProp[]) => void;
  onStandIn: (actorId: string, m: StageModel | null) => void;
  onFocus?: (id: string | null) => void;
}) {
  const uiFormat = workbenchFormatter(useWorkbenchLocale());
  const uiText = useWorkbenchText();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const full = props.length >= STAGE_MAX_PROPS;
  const patch = (id: string, p: Partial<StageProp>) => onChange(props.map((q) => (q.id === id ? { ...q, ...p } : q)));
  const who = actors.find((a) => a.id === target) ?? actors[0];
  const dressed = actors.filter((a) => a.standIn);

  function pick(m: StageModel) {
    if (m.category === 'character') { if (who) onStandIn(who.id, m); return; }
    if (full) return;
    onChange([...props, placeModel(m, props)]);
  }

  return (
    <div className="space-y-1" data-stage-props>
      {dressed.map((a) => (
        <div key={a.id} className="flex items-center gap-1 text-[11px]" data-stand-in={a.id}>
          <span className="truncate">{a.name || a.id} {uiText("的模型:")}{a.standIn!.name}</span>
          {a.posePreset && <span className="opacity-60" title={uiText("模型是静止的,摆不出坐、跪这些姿态")}>{uiText("(设了姿态,仍用人偶)")}</span>}
          <button type="button" onClick={() => onStandIn(a.id, null)} aria-label={uiFormat('restoreMannequin', { name: a.name || a.id })} className="ml-auto p-0.5 rounded border border-[var(--cinema-border)] opacity-70 hover:opacity-100"><X size={11} /></button>
        </div>
      ))}
      {props.map((p) => {
        const s = propSizeM(p);
        const locked = propLocked?.(p);
        return (
          <div key={p.id} className="flex flex-wrap items-center gap-1 text-[11px]" data-prop-row={p.id} onFocus={() => onFocus?.(p.id)} onBlur={() => onFocus?.(null)}>
            <span className="w-16 truncate" title={uiFormat('propSize', { name: p.name, width: s.w.toFixed(2), height: s.h.toFixed(2), depth: s.d.toFixed(2) })}>{p.name}</span>
            {p.category === 'prop' ? (
              <input aria-label={uiFormat('propEnglishName', { name: p.name })} value={p.en ?? ''} maxLength={STAGE_PROP_EN_MAX} placeholder={uiText("英文名,不填不进提示词")}
                aria-invalid={!!p.en && !isPromptEn(p.en)}
                title={p.en && !isPromptEn(p.en) ? uiText("只能用英文:它会进提示词,中文会被视频模型当成画面文字画出来") : uiText("进提示词的名字,例如 red wooden chair")}
                onChange={(e) => patch(p.id, { en: e.target.value || undefined })}
                className={`min-w-0 flex-1 bg-transparent border rounded px-1 py-0.5 text-[11px] ${p.en && !isPromptEn(p.en) ? 'border-red-500' : 'border-[var(--cinema-border)]'}`} />
            ) : <span className="flex-1 truncate opacity-60" title={uiText("环境是什么以剧本的场景描述为准;白模只决定空间关系")}>{uiText("场景 · 只用于 3D 预览和草图")}</span>}
            <label className="flex items-center gap-0.5" title={uiText("朝向(度),180 = 正面朝机位")}>{uiText("转")}
              <NumberField disabled={locked} step={15} aria-label={uiFormat('propDirection', { name: p.name })} value={p.yawDeg} allow={Number.isFinite} onValue={(v) => patch(p.id, { yawDeg: ((v % 360) + 360) % 360 })} />
            </label>
            <label className="flex items-center gap-0.5" title={uiText("在实际尺寸上放大或缩小")}>×
              <NumberField disabled={locked} min={0.1} max={20} step={0.1} aria-label={uiFormat('propScale', { name: p.name })} value={p.scale ?? 1} allow={(v) => v >= 0.05 && v <= 20} onValue={(v) => patch(p.id, { scale: v })} />
            </label>
            {p.category === 'prop' && (
              <label className="flex items-center gap-0.5" title={uiText("离地高度(米)")}>{uiText("高")}
                <NumberField disabled={locked} min={0} max={20} step={0.1} aria-label={uiFormat('propElevation', { name: p.name })} value={p.yM ?? 0} allow={(v) => v >= 0 && v <= 20} onValue={(v) => patch(p.id, { yM: v })} />
              </label>
            )}
            <button type="button" disabled={locked} onClick={() => onChange(props.filter((q) => q.id !== p.id))} aria-label={uiFormat('removeProp', { name: p.name })}
              className="p-0.5 rounded border border-[var(--cinema-border)] opacity-70 hover:opacity-100"><X size={11} /></button>
            {!p.modelId.startsWith('builtin:') && <StagePartPicker key={p.url} model={p} onChange={hiddenNodes => patch(p.id, {hiddenNodes})} />}
          </div>
        );
      })}
      <StageGradePicker props={props} propLocked={propLocked} actors={actors} onChange={onChange} onStandIn={onStandIn} />
      <AddModelButton open={open} onClick={() => setOpen((o) => !o)} title={uiText("家具、房间、街巷等白模,或你自己上传的模型")} />
      {open && (
        <div className="max-h-80 overflow-y-auto rounded-md border border-[var(--cinema-border)] p-2">
          {actors.length > 1 && (
            <label className="mb-1.5 flex items-center gap-1 text-[11px]">{uiText("角色模型给")}
              <select aria-label={uiText("角色模型给谁")} value={who?.id ?? ''} onChange={(e) => setTarget(e.target.value)} className="bg-transparent border border-[var(--cinema-border)] rounded px-1 py-0.5">
                {actors.map((a) => <option key={a.id} value={a.id}>{a.name || a.id}</option>)}
              </select>
            </label>
          )}
          <StageModelLibrary mode="pick" shotText={shotText} onPick={pick} busyHint={full ? `一镜最多 ${STAGE_MAX_PROPS} 件,先移走几件` : undefined} />
        </div>
      )}
    </div>
  );
}

/** 给弹窗用:把素材库里的角色模型挂到人物上 / 摘下来 */
export const standInPatch = (m: StageModel | null): Partial<StageActor> => ({ standIn: m ? toModelRef(m) : undefined });
