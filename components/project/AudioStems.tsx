'use client';
import { useEffect, useRef, useState } from 'react';
import { speechLabels, stemNames, type StemLanguage, type StemOffer } from '@/lib/audio-stems';
import { rightsUses, useLabels, type RightsUse } from '@/lib/asset-rights';
import { AssetRightsDialog } from './asset-rights-dialog';

export function AudioStems({ projectId }: { projectId: string }) {
  return <StemPanel key={projectId} projectId={projectId} />;
}
function StemPanel({ projectId }: { projectId: string }) {
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/audio-stems';
  const [offer, show] = useState<StemOffer>(),
    [purpose, choose] = useState<RightsUse>('internal');
  const [selected, pick] = useState<string[]>([]),
    [language, speak] = useState<StemLanguage>('und');
  const [rights, showRights] = useState(false),
    [busy, lock] = useState(false),
    [message, say] = useState('');
  const [at, position] = useState('0');
  const [file, chooseFile] = useState<File>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function upload() {
    if (!offer || busy || !file) return;
    if (file.size > 20 * 1024 * 1024) {
      say('请选择 20 MB 以内的环境声。');
      return;
    }
    const form = new FormData();
    form.set('file', file, 'sound');
    form.set('purpose', purpose);
    form.set('revision', offer.revision);
    form.set('shot', at);
    const job = new AbortController();
    active.current = job;
    lock(true);
    say('');
    try {
      const response = await fetch(endpoint + '/ambience', {
        method: 'POST',
        body: form,
        signal: job.signal,
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || '环境声导入失败。');
      chooseFile(undefined);
      position('0');
      await run(false);
    } catch (e) {
      if (!job.signal.aborted) say(e instanceof Error ? e.message : '请重新选择音频。');
    } finally {
      lock(false);
    }
  }
  async function run(pack: boolean) {
    if (busy || (pack && !offer)) return;
    const job = new AbortController();
    active.current = job;
    say('');
    lock(true);
    if (!pack) {
      show(undefined);
      pick([]);
    }
    try {
      const response = await fetch(endpoint + '?purpose=' + purpose, {
        signal: job.signal,
        ...(pack
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ revision: offer!.revision, purpose, selected, language }),
            }
          : { method: 'GET' }),
      });
      if (!response.ok) {
        if ([409, 403, 401].includes(response.status)) show(undefined);
        throw Error((await response.json().catch(() => null))?.message || '生成失败，请重试。');
      }
      if (!pack) {
        const next: StemOffer = await response.json();
        show(next);
        chooseFile(undefined);
        position('0');
        speak(next.language);
        const ready = next.sources.filter((s) => !s.issue);
        // Alternative recordings at the same position need an explicit choice.
        pick(
          ready
            .filter(
              (s) =>
                !ready.some((other) => other.ref !== s.ref && other.kind === s.kind && other.shot === s.shot),
            )
            .map((s) => s.ref),
        );
        return;
      }
      const archive = await response.blob();
      if (job.signal.aborted) return;
      if (archive.type !== 'application/zip') throw Error('未收到交接包。');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(archive);
      a.download = 'wind-comic-audio.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      if (!response.headers.has('X-Stem-Count') || !response.headers.has('X-Stem-Gaps')) {
        say('已下载分轨包，请在 manifest.json 中查看轨道数量与缺项。');
        return;
      }
      const count = Number(response.headers.get('X-Stem-Count')),
        gaps = Number(response.headers.get('X-Stem-Gaps'));
      say(
        '包内有 ' +
          count +
          ' 条 WAV。' +
          (gaps ? '有 ' + gaps + ' 条缺项或未选记录，请核对 manifest.json。' : '所有选中音轨均已生成。'),
      );
    } catch (e) {
      if (!job.signal.aborted) say(e instanceof Error ? e.message : '请重试。');
    } finally {
      lock(false);
    }
  }
  const btn =
    'rounded-md border border-white/15 px-3 py-2 text-xs hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-teal-300 disabled:opacity-40';
  const field = 'block w-full mt-1 rounded bg-neutral-900 p-2';
  return (
    <section
      aria-label="分轨交接"
      className="rounded-xl border border-white/10 p-4 min-w-0 space-y-3 text-sm text-white/85"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-medium">分轨交接</h3>
        <button type="button" className={btn} disabled={busy} onClick={() => run(false)}>
          {offer ? '重新核对' : '核对分轨'}
        </button>
        {offer && (
          <button type="button" className={btn} disabled={busy} onClick={() => showRights(true)}>
            素材授权
          </button>
        )}
      </div>
      <p className="text-xs text-white/70">
        制片人可导出对白、环境声和配乐。所有 WAV 从同一零点开始，按剧本镜序对齐。字幕保留单独的修订。
      </p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>
          交付用途
          <select
            className={field}
            value={purpose}
            disabled={busy}
            onChange={(e) => {
              choose(e.target.value as RightsUse);
              show(undefined);
              pick([]);
              say('请按新用途重新核对。');
            }}
          >
            {rightsUses.map((use) => (
              <option key={use} value={use}>
                {useLabels[use]}
              </option>
            ))}
          </select>
        </label>
        {offer && (
          <label>
            对白语言
            <select
              className={field}
              disabled={busy}
              value={language}
              onChange={(e) => {
                speak(e.target.value as StemLanguage);
                say('');
              }}
            >
              {Object.entries(speechLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {offer && (
        <>
          <div className="text-xs space-y-1">
            <p>字幕 · {offer.captions ? speechLabels[offer.language] : '未提供'}　音频 · 48 kHz 双声道</p>
            <p>同类素材同时勾选会叠加。导出使用原录音，不套用试听包络。</p>
            {!!offer.withheld && (
              <p className="text-amber-200">交接检查已隐去 {offer.withheld} 个可能敏感的字段，请检查字幕。</p>
            )}
            {offer.gaps.length > 0 && (
              <p className="text-amber-200">
                {offer.gaps.slice(0, 4).join('，')}
                {offer.gaps.length > 4 ? ' 等' : ''}
              </p>
            )}
          </div>
          <details className="rounded-md border border-white/10 p-2 text-xs">
            <summary className="cursor-pointer">添加环境声</summary>
            <p className="py-2">本地 WAV 或 MP3，最多 20 MB。导入后请在素材授权中登记用途。</p>
            <label>
              起始位置
              <select disabled={busy} className={field} value={at} onChange={(e) => position(e.target.value)}>
                <option value="0">全片起点</option>
                {offer.shots.map((n) => (
                  <option key={n} value={n}>
                    镜 {n} 开始
                  </option>
                ))}
              </select>
            </label>
            <input
              aria-label="选择环境声文件"
              className="block w-full my-2"
              type="file"
              disabled={busy}
              accept=".mp3,.wav"
              onChange={(e) => chooseFile(e.target.files?.[0])}
            />
            <button type="button" className={btn} disabled={busy || !file} onClick={upload}>
              导入环境声
            </button>
          </details>
          <div className="max-h-72 overflow-auto divide-y divide-white/10">
            {!offer.sources.length && <p>还没有绑定对白、环境声或配乐。</p>}
            {offer.sources.map((s) => (
              <label key={s.ref} className="flex items-start gap-2 py-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selected.includes(s.ref)}
                  disabled={busy || !!s.issue}
                  onChange={(e) => {
                    say('');
                    pick(e.target.checked ? [...selected, s.ref] : selected.filter((x) => x !== s.ref));
                  }}
                />
                <span className="min-w-0 break-all">
                  {stemNames[s.kind]}{s.name.startsWith(stemNames[s.kind]) ? '' : ' · ' + s.name}
                  {s.shot != null ? ' · 镜 ' + s.shot : ''}
                  <small className={'block ' + (s.issue ? 'text-amber-200' : 'text-white/65')}>
                    {(s.issue === '未登记' ? '授权未登记' : s.issue) ||
                      '起点 ' +
                        ((s.startMs || 0) / 1000).toFixed(3) +
                        ' s' +
                        (s.entryMs ? ' · 文件内留白 ' + s.entryMs + ' ms' : '')}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <button type="button" className={btn} disabled={busy || !selected.length} onClick={() => run(true)}>
            下载分轨包 · 已选 {selected.length} 项
          </button>
        </>
      )}
      {busy && <p role="status">正在核对并处理音轨…</p>}
      {message && <p role="status">{message}</p>}
      {rights && (
        <AssetRightsDialog
          projectId={projectId}
          close={() => {
            showRights(false);
            run(false);
          }}
        />
      )}
    </section>
  );
}
