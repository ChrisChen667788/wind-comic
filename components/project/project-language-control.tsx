'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

/**
 * 项目页顶部信息栏里的「剧本语言」一项(issue #2):看、改项目记着的剧本语言。
 *
 * 改语言只影响以后:下次生成剧本、出文案时按新语言来;已有的剧本和成片不会被翻译,续跑和重新配音仍按
 * 台词本身的语言念(要出别的语言的版本,用「交付 → 出海多语版」)。这一点保存后写在控件下面,免得以为改完成片就变了。
 *
 * 这一版之前建的项目没记语言:按主稿台词给一个建议,用户点「采用」才保存,不自动写入 ——
 * 用户可以用中文写创意、手动选日文出片,按创意文字补会补错。
 */
import { useEffect, useState } from 'react';
import { listSupportedLanguages, languageDisplayName, isSupportedLanguage, type TargetLanguage } from '@/lib/language-detect';

interface Suggestion {
  language: TargetLanguage;
  confident: boolean;
}

interface Props {
  projectId: string;
  /** 项目详情接口返回的 language(没记是 null) */
  language: string | null | undefined;
  /** 当前用户能不能改(项目详情接口的 canEdit)。只读协作者只看,不显示「修改」和「采用」 */
  canEdit: boolean;
  /** 保存成功后通知页面更新自己的 project 状态 */
  onSaved?: (language: TargetLanguage) => void;
}

export function ProjectLanguageControl({ projectId, language, canEdit, onSaved }: Props) {
  const uiText = useWorkbenchText();
  const current = isSupportedLanguage(language) ? language : null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TargetLanguage>(current ?? 'zh');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);

  // 没记语言、又能改时才去要建议;记着的话不打扰
  useEffect(() => {
    if (current || !canEdit) { setSuggestion(null); return; }
    let alive = true;
    fetch(`/api/projects/${encodeURIComponent(projectId)}/language`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d?.suggestion || !isSupportedLanguage(d.suggestion.language)) return;
        setSuggestion({ language: d.suggestion.language, confident: d.suggestion.confident !== false });
      })
      .catch(() => { /* 建议拿不到不影响查看和修改 */ });
    return () => { alive = false; };
  }, [projectId, current, canEdit]);

  const save = async (lang: TargetLanguage) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/language`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: lang }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.ok) {
        setError(typeof d?.message === 'string' ? d.message : uiText("没保存成,请稍后再试"));
        return;
      }
      setEditing(false);
      setSuggestion(null);
      setSavedNote(true);
      onSaved?.(lang);
    } catch {
      setError(uiText("没保存成,请检查网络后再试"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-testid="project-language" className="col-span-2 lg:col-span-1">
      <dt className="cinema-eyebrow !text-[9px] opacity-50">{uiText("剧本语言")}</dt>
      <dd className="mt-0.5">
        {editing ? (
          <div className="flex items-center gap-1.5">
            <select
              aria-label={uiText("剧本语言")}
              value={draft}
              disabled={saving}
              onChange={(e) => setDraft(e.target.value as TargetLanguage)}
              className="bg-black/40 border border-white/10 rounded px-2 py-1 text-[12px] text-white focus:outline-none focus:border-[var(--cinema-amber)]"
            >
              {listSupportedLanguages().map((l) => (
                <option key={l.code} value={l.code}>{l.nativeName}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={saving || draft === current}
              onClick={() => save(draft)}
              className="cinema-mono text-[10px] px-2 py-1 rounded bg-[var(--cinema-amber)] text-black whitespace-nowrap disabled:opacity-40"
            >
              {saving ? uiText("保存中…") : uiText("保存")}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => { setEditing(false); setError(null); setDraft(current ?? 'zh'); }}
              className="cinema-mono text-[10px] whitespace-nowrap opacity-60 hover:opacity-100"
            >
              {uiText("取消")}
            </button>
          </div>
        ) : (
          <div className="flex items-baseline gap-2">
            <span className="cinema-mono text-base" data-testid="project-language-value">
              {current ? languageDisplayName(current) : uiText("未记录")}
            </span>
            {canEdit && (
              <button
                type="button"
                onClick={() => { setEditing(true); setSavedNote(false); setDraft(current ?? suggestion?.language ?? 'zh'); }}
                className="cinema-mono text-[10px] opacity-50 hover:opacity-100 underline underline-offset-2"
              >
                {uiText("修改")}
              </button>
            )}
          </div>
        )}

        {!current && !editing && suggestion && (
          <div className="mt-1 text-[11px] text-[var(--cinema-text-3)] lg:max-w-[180px] leading-snug" data-testid="project-language-suggestion">
            {uiText("按台词看像是")} {languageDisplayName(suggestion.language)}
            {!suggestion.confident && uiText("(西 / 法 / 德 / 葡文也会被认成英文,请确认)")}
            <button
              type="button"
              disabled={saving}
              onClick={() => save(suggestion.language)}
              className="ml-1.5 cinema-mono text-[10px] text-[var(--cinema-amber)] hover:underline disabled:opacity-40"
            >
              {uiText("采用")}
            </button>
          </div>
        )}

        {savedNote && (
          <div className="mt-1 text-[11px] text-[var(--cinema-text-3)] lg:max-w-[180px] leading-snug" data-testid="project-language-note">
            {uiText("下次生成剧本、出文案时按这个语言。已有的剧本和成片不会被翻译,配音仍按台词本身的语言念;要出别的语言的版本,用「交付 → 出海多语版」。")}
          </div>
        )}

        {error && (
          <div className="mt-1 text-[11px] text-red-400 lg:max-w-[180px] leading-snug" role="alert">{error}</div>
        )}
      </dd>
    </div>
  );
}
