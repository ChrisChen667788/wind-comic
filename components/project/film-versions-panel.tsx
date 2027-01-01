'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale } from '@/hooks/use-locale';
import type { FilmVersion } from '@/lib/film-version';
import { listSupportedLanguages } from '@/lib/language-detect';
import { localizeMessages, type LocalizeMessages } from './localize-messages';

const LANGS = listSupportedLanguages().filter((l) => l.code !== 'zh');
type Problem = keyof LocalizeMessages['errors'];
type Busy = 'loading' | 'generating' | 'rendering';
type ResponseData = { ok?: boolean; code?: string; version?: FilmVersion; versions?: FilmVersion[]; applied?: boolean };

function problem(code?: string, fallback: Problem = 'UNKNOWN'): Problem {
  return code && Object.hasOwn(localizeMessages.en.errors, code) ? code as Problem : fallback;
}

function languageName(code: string) {
  return LANGS.find((l) => l.code === code)?.nativeName ?? code;
}

// A successful request or a saved draft alone never means that dubbing succeeded.
function complete(version: FilmVersion) {
  return version.status === 'ready' && (version.voiceover ?? 0) > 0 && !version.failedShots?.length
    && /^(?:\/(?![\\/])|https?:\/\/)[^\s]+$/i.test(version.finalVideoUrl ?? '');
}

function statusOf(version: FilmVersion) {
  return version.status === 'ready' && !complete(version) ? 'failed' : version.status;
}

function VersionPreview({ version, t }: { version: FilmVersion; t: LocalizeMessages }) {
  const [playbackError, setPlaybackError] = useState(false);
  return (
    <div className="space-y-2">
      <video
        aria-label={t.play} src={version.finalVideoUrl} controls playsInline preload="metadata"
        className="block max-h-80 w-full rounded bg-black" onError={() => setPlaybackError(true)}
        onLoadedMetadata={() => setPlaybackError(false)}
      />
      {playbackError && <p role="alert" className="text-red-300">{t.playback}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <a className="cinema-btn" href={version.finalVideoUrl} download={`${version.language}-${version.id}.mp4`}>{t.download}</a>
        <span>{t.voices} · {version.voiceover}</span>
        {version.musicDropped && <span className="text-amber-300">{t.music}</span>}
      </div>
    </div>
  );
}

function Review({ version, t }: { version: FilmVersion; t: LocalizeMessages }) {
  return (
    <div className="max-h-64 overflow-auto rounded border border-white/10" tabIndex={0}>
      <table className="w-full table-fixed text-left text-xs">
        <thead className="sticky top-0 bg-[#201d19] text-white/75">
          <tr>
            <th scope="col" className="w-16 p-2">{t.shot}</th>
            <th scope="col" className="p-2">{t.source}</th>
            <th scope="col" className="p-2">{t.translation} · {languageName(version.language)}</th>
          </tr>
        </thead>
        <tbody>
          {version.lines.map((line) => (
            <tr key={line.shotNumber} className="border-t border-white/10 align-top whitespace-pre-wrap [overflow-wrap:anywhere]">
              <th scope="row" className="p-2 font-mono font-normal text-white/60">#{line.shotNumber}</th>
              <td className="p-2 text-white/75">{line.source}</td>
              <td lang={version.language} className="p-2">{line.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Remount when navigating to a different project, including while a request is pending.
export function FilmVersionsPanel({ projectId }: { projectId: string }) {
  return <Delivery key={projectId} url={`/api/projects/${encodeURIComponent(projectId)}/film-versions`} />;
}

function Delivery({ url }: { url: string }) {
  const { locale } = useLocale();
  const t = localizeMessages[locale];
  const [lang, setLang] = useState('en');
  const [versions, setVersions] = useState<FilmVersion[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewedId, setReviewedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy | null>('loading');
  const [error, setError] = useState<Problem | null>(null);
  const pending = useRef(false);
  const selected = versions.find((v) => v.id === selectedId) ?? versions[0];
  const checked = !!selected && reviewedId === selected.id;
  const canRender = selected && !selected.stale && selected.lines.some((line) => line.text.trim())
    && (selected.status === 'draft' || selected.status === 'failed');

  const clearAccess = useCallback(() => {
    setVersions([]);
    setReviewedId(null);
    setSelectedId(null);
    setError('FORBIDDEN');
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (pending.current) return;
    pending.current = true;
    setBusy('loading');
    setError(null);
    try {
      const res = await fetch(url, { cache: 'no-store', signal });
      if (signal?.aborted) return;
      if (res.status === 401 || res.status === 403) return clearAccess();
      const data: ResponseData = await res.json();
      if (signal?.aborted) return;
      if (!res.ok || !Array.isArray(data.versions)) {
        setError(problem(data.code, 'LOAD_FAILED'));
        return;
      }
      setVersions(data.versions);
    } catch {
      if (!signal?.aborted) setError('LOAD_FAILED');
    } finally {
      if (!signal?.aborted) {
        pending.current = false;
        setBusy(null);
      }
    }
  }, [url, clearAccess]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => { controller.abort(); pending.current = false; };
  }, [refresh]);

  // A job may already be in progress when the user reopens the distribution tab.
  useEffect(() => {
    if (busy || (error && error !== 'BUSY')) return;
    if (!versions.some((v) => v.status === 'rendering')) return;
    const timer = window.setTimeout(() => void refresh(), 5000);
    return () => window.clearTimeout(timer);
  }, [busy, error, versions, refresh]);

  async function submit(draft?: FilmVersion) {
    if (pending.current || (draft && (!canRender || !checked || selected.id !== draft.id))) return;
    pending.current = true;
    setBusy(draft ? 'rendering' : 'generating');
    setError(null);
    const body = draft
      ? { language: draft.language, apply: true, versionId: draft.id }
      : { language: lang, apply: false };
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (res.status === 401 || res.status === 403) return clearAccess();
      const data: ResponseData = await res.json();
      const version = data.version;
      const matches = version && version.id && version.language === body.language && (!draft || version.id === draft.id);
      if (!res.ok || !data.ok) {
        const code = problem(data.code ?? version?.error);
        if (draft && code === 'BUSY') {
          // A concurrent claim can return 409 without a version payload. Poll the
          // saved version and do not allow a second charge while it is running.
          setVersions((old) => old.map((v) => v.id === draft.id ? { ...v, status: 'rendering' } : v));
          setReviewedId(null);
        } else if (draft && matches && version.status !== 'ready') {
          setVersions((old) => old.map((v) => v.id === draft.id ? version : v));
        }
        setError(code);
        return;
      }
      if (!matches || (draft ? !data.applied || !complete(version) : version.status !== 'draft' || data.applied)) {
        setError(draft ? 'OUTPUT_MISSING' : 'INVALID_TRANSLATION');
        return;
      }
      setVersions((old) => draft
        ? old.map((v) => v.id === draft.id ? version : v)
        : [version, ...old.filter((v) => v.id !== version.id)]);
      setSelectedId(version.id);
      setReviewedId(null);
    } catch {
      setError('NETWORK');
    } finally {
      pending.current = false;
      setBusy(null);
    }
  }

  const selectedError = selected?.status === 'ready' && !complete(selected) ? 'OUTPUT_MISSING'
    : selected?.stale && selected.status !== 'ready' ? 'STALE_SOURCE'
    : selected?.status === 'failed' ? problem(selected.error, 'COMPOSE_FAILED')
    : selected?.status === 'draft' && !canRender ? 'NO_DIALOGUE' : null;
  const warning = error ?? (busy ? null : selectedError);
  const picked = LANGS.find((l) => l.code === lang);
  return (
    <section className="cinema-card min-w-0 space-y-3 p-4 text-xs text-white/90" aria-label={t.title}>
      <div>
        <h3 className="text-sm font-semibold">{t.title}</h3>
        <p className="mt-1 text-white/65">{t.about}</p>
        <p className="mt-1 text-amber-200/90">{t.charges}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex flex-wrap items-center gap-2">
          {t.target}
          <select className="cinema-input !w-auto !text-xs !py-1.5" value={lang}
            onChange={(e) => setLang(e.target.value)} disabled={!!busy}>
            {LANGS.map((l) => <option lang={l.code} key={l.code} value={l.code}>{l.nativeName}</option>)}
          </select>
        </label>
        <button type="button" className="cinema-btn" disabled={!!busy || error === 'FORBIDDEN'} onClick={() => void submit()}>{t.generate}</button>
        {picked && !picked.ttsReliable && <span className="text-amber-300">{t.unreliable}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2">
        <h4 className="font-medium">{t.history} · {versions.length}</h4>
        <button type="button" className="cinema-btn cinema-btn-ghost" disabled={!!busy} onClick={() => void refresh()}>{t.refresh}</button>
        <span role="status" className="text-amber-200">{busy ? t[busy] : selected && t[statusOf(selected)]}</span>
      </div>
      {warning && <p className="text-red-300" role="alert">{t.errors[warning]}</p>}
      {!selected && !busy && !error && <p className="text-white/65">{t.empty}</p>}
      {selected && (
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(10rem,14rem)_minmax(0,1fr)]">
          <div className="flex max-h-80 gap-1 overflow-auto lg:flex-col" role="group" aria-label={t.history}>
            {versions.map((v, index) => (
              <button type="button" key={v.id} aria-pressed={v.id === selected.id} disabled={!!busy}
                className="shrink-0 rounded border border-white/10 p-2 text-left hover:bg-white/5 aria-pressed:border-amber-300/60 aria-pressed:bg-amber-300/10"
                onClick={() => { setSelectedId(v.id); setReviewedId(null); setError(null); }}>
                <span className="block">V{versions.length - index} · {languageName(v.language)} · {t[statusOf(v)]}</span>
                <time className="mt-1 block text-[11px] text-white/60" dateTime={v.createdAt}>
                  {new Date(v.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
                </time>
              </button>
            ))}
          </div>
          <div className="min-w-0 space-y-3">
            <h4 className="break-words font-medium">
              {languageName(selected.language)} · <span lang={selected.language}>{selected.title}</span>
              {selected.stale && <span className="ml-2 text-amber-300">{t.older}</span>}
            </h4>
            {complete(selected) && <VersionPreview key={selected.id} version={selected} t={t} />}
            {!!selected.failedShots?.length && <p className="text-amber-300">{t.failedShots} · {selected.failedShots.join(', ')}</p>}
            <Review version={selected} t={t} />
            {canRender && (
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={checked} disabled={!!busy}
                    onChange={(e) => setReviewedId(e.target.checked ? selected.id : null)} />
                  {t.reviewed}
                </label>
                <button type="button" className="cinema-btn cinema-btn-primary" disabled={!checked || !!busy}
                  onClick={() => void submit(selected)}>{selected.status === 'failed' ? t.retry : t.render}</button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
