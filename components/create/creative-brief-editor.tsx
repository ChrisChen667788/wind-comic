'use client';

import { useWorkbenchLocale, useWorkbenchText } from '@/hooks/use-workbench-text';
import { studioLabels } from '@/lib/studio-labels';

import { useId, useState } from 'react';
import {
  briefCommon,
  briefFieldMax,
  briefKinds,
  briefText,
  validBriefTime,
  type BriefFields,
  type BriefKind,
  type CreativeBrief,
} from '@/lib/creative-brief';

interface Draft {
  kind: BriefKind | '';
  common: BriefFields;
  byKind: Partial<Record<BriefKind, BriefFields>>;
}
const blank: Draft = { kind: '', common: {}, byKind: {} };

export function CreativeBriefEditor({ onChange }: { onChange: (active: CreativeBrief | undefined) => void }) {
  const uiText = useWorkbenchText();
  const studioText = studioLabels(useWorkbenchLocale());
  const kindLabel = (name: (typeof briefKinds)[BriefKind]['label']) =>
    name === '漫剧' ? uiText(name) : studioText(name);
  const [draft, setDraft] = useState<Draft>(blank);
  const [resetting, setResetting] = useState(false);
  const id = useId();
  const { kind, common, byKind } = draft;
  const selected = (d: Draft): CreativeBrief | undefined =>
    d.kind ? { kind: d.kind, fields: { ...d.common, ...d.byKind[d.kind] } } : undefined;
  const active = selected(draft);
  const activeLabel = active && kindLabel(briefKinds[active.kind].label);
  const update = (next: Draft) => {
    setResetting(false);
    setDraft(next);
    onChange(selected(next));
  };
  const invalid = !!active && !validBriefTime(common.seconds || '');
  const inputClass =
    'mt-1 w-full min-w-0 rounded-md border border-[var(--cinema-border)] bg-[var(--cinema-surface-2)] px-3 py-2 text-sm focus-visible:outline-[var(--cinema-amber)]';
  return (
    <details className="cinema-card min-w-0 p-3 text-sm">
      <summary className="cursor-pointer font-medium break-words">
        {uiText("创作简报")}{' '}
        <span className={active ? 'text-[var(--cinema-amber)]' : 'opacity-70'}>
          {' '}
          · {activeLabel ?? uiText("选填")}
        </span>
        {active && common.seconds && !invalid && ' · ' + studioText('约 {0} 秒', common.seconds)}
        {invalid && ' ' + uiText("· 请检查时长")}
      </summary>
      <div className="mt-3 space-y-3">
        <label className="block">
          {uiText("制作类型")}
          <select
            className={inputClass}
            value={kind}
            onChange={(e) => update({ ...draft, kind: e.target.value as Draft['kind'] })}
          >
            <option value="">{uiText("不附简报")}</option>
            {Object.entries(briefKinds).map(([key, def]) => (
              <option key={key} value={key}>
                {kindLabel(def.label)}
              </option>
            ))}
          </select>
        </label>
        {active && (
          <>
            <p className="text-xs opacity-75">
              {uiText("切换类型会保留公共信息。只提交当前类型的专属内容。成片目标时长只用于规划，不改变单镜时长。")}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {briefCommon.map(([key, label, hint]) => {
                const props = {
                  className: inputClass,
                  placeholder: studioText(hint),
                  maxLength: briefFieldMax(key),
                  value: common[key] || '',
                  onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                    update({ ...draft, common: { ...common, [key]: e.target.value } }),
                };
                return (
                  <label className={'block min-w-0 ' + (key === 'keep' ? 'sm:col-span-2' : '')} key={key}>
                    {studioText(label)}
                    {key === 'keep' ? (
                      <textarea rows={2} {...props} />
                    ) : (
                      <input
                        {...props}
                        inputMode={key === 'seconds' ? 'numeric' : 'text'}
                        aria-invalid={key === 'seconds' && invalid}
                        aria-describedby={key === 'seconds' && invalid ? id : undefined}
                      />
                    )}
                  </label>
                );
              })}
              {invalid && (
                <p role="alert" id={id} className="self-end text-amber-300">
                  {uiText("请填 1 至 99999 的整数秒数，或留空。")}
                </p>
              )}
            </div>
            <fieldset className="space-y-3 border-t border-[var(--cinema-border)]">
              <legend className="pr-3 text-xs text-[var(--cinema-amber)]">
                {studioText('{0}专属', activeLabel)}
              </legend>
              {briefKinds[active.kind].fields.map(([key, label, hint]) => (
                <label className="block" key={key}>
                  {studioText(label)}
                  <textarea
                    className={inputClass}
                    rows={2}
                    maxLength={briefFieldMax(key)}
                    placeholder={studioText(hint)}
                    value={active.fields[key] || ''}
                    onChange={(e) =>
                      update({
                        ...draft,
                        byKind: {
                          ...byKind,
                          [active.kind]: { ...byKind[active.kind], [key]: e.target.value },
                        },
                      })
                    }
                  />
                </label>
              ))}
            </fieldset>
            <details>
              <summary className="cursor-pointer underline underline-offset-4">{uiText("核对本次提交")}</summary>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{briefText(active)}</p>
              <p className="mt-2 text-xs opacity-75">
                {uiText("比稿和正式创作使用以上简报。试拍只带类型、必留信息和专属要求。简报不会改写输入框中的剧本。")}
              </p>
            </details>
          </>
        )}
        <p className="text-xs opacity-75">
          {uiText("草稿只在本页暂存，刷新会丢失。正式请求可能交给外部引擎，请勿填写密钥或个人隐私。")}
        </p>
        {draft !== blank &&
          (resetting ? (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span>{uiText("清空所有类型的简报？")}</span>
              <button type="button" onClick={() => setResetting(false)}>
                {uiText("取消")}
              </button>
              <button type="button" className="text-amber-300" onClick={() => update(blank)}>
                {uiText("确认清空")}
              </button>
            </div>
          ) : (
            <button type="button" className="text-xs underline" onClick={() => setResetting(true)}>
              {uiText("清空全部简报")}
            </button>
          ))}
      </div>
    </details>
  );
}
