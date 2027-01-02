'use client';
import { useEffect, useRef, useState } from 'react';
import { AddressTermsPanel } from './address-terms-panel';
import { listSupportedLanguages } from '@/lib/language-detect';
import { TranslationEditor } from './translation-editor';
import { lineNames, type History, type TranslationRevision } from '@/lib/language-editions';
const LANGS = listSupportedLanguages().filter((l) => l.code !== 'zh');
export function LocalizePanel({ projectId }: { projectId: string }) {
  return <Workspace key={projectId} projectId={projectId} />;
}
function Workspace({ projectId }: { projectId: string }) {
  const [termDraft, setTermDraft] = useState(false);
  const [termPending, setTermPending] = useState(false);
  const [lang, setLang] = useState('en');
  const [history, setHistory] = useState<History | null>(null);
  const [editing, edit] = useState('');
  const [selected, select] = useState('');
  const [task, setTask] = useState('');
  const [message, setMessage] = useState('');
  const [issue, fail] = useState('');
  const [onlyChanges, filter] = useState(false);
  const [confirm, setConfirm] = useState('');
  const serial = useRef(0);
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/localize';
  const [blocked, setBlocked] = useState(false);
  const [compare, setCompare] = useState(0);
  function loseAccess() {
    serial.current++;
    edit('');
    setConfirm('');
    setHistory(null);
    setBlocked(true);
    setTask('');
    setMessage('');
    fail('无法确认译稿访问权限。请重新打开项目。');
  }
  const rows = history?.editions.filter((e) => e.lang === lang) ?? [];
  const entry = rows.find((e) => e.id === selected) ?? rows[0];
  const changes = entry?.lines.filter((l) => l.issue) ?? [];
  const picked = LANGS.find((l) => l.code === lang);
  async function update(action: 'read' | 'generate' | 'finalize' | 'revise', change?: TranslationRevision) {
    const ticket = ++serial.current;
    setTask(action);
    fail('');
    setMessage('');
    setConfirm('');
    let saved = false;
    try {
      if (action !== 'read') {
        const res = await fetch(url, {
          method: action === 'generate' ? 'POST' : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            action === 'generate'
              ? { language: lang, apply: false }
              : { action, language: lang, revision: history?.revision, edition: entry?.id, change },
          ),
        });
        if (ticket !== serial.current) return;
        if ([401,403,404].includes(res.status)) return loseAccess();
        if (action === 'revise' && res.status === 409) setCompare(prev => prev + 1);
        const info = await res.json();
        if (!res.ok) throw new Error(info?.message || '译稿处理失败，请刷新核对。');
        saved = true;
        if (ticket !== serial.current) return;
        edit('');
        select(info.edition);
        filter(false);
        setMessage(action === 'finalize' ? '已定稿。后续选择该语种时使用此稿，尚未重配音。' : info.message);
      }
      const res = await fetch(url, { cache: 'no-store' });
      if (ticket !== serial.current) return;
      if ([401,403,404].includes(res.status)) return loseAccess();
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || '暂时无法读取译稿。');
      if (ticket === serial.current) setHistory(data);
    } catch (e) {
      if (ticket === serial.current) {
        fail(
          saved
            ? '操作已保存，请刷新记录，无需重新生成。'
            : e instanceof Error
              ? e.message
              : '请刷新核对译稿。',
        );
        if (saved) setHistory(null);
      }
    } finally {
      if (ticket === serial.current) setTask('');
    }
  }
  useEffect(() => {
    void update('read');
    return () => {
      serial.current++;
    };
  }, [projectId]);
  const button =
    'min-h-10 rounded-lg border border-white/15 bg-white/5 px-3 text-xs transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-45';
  const primary =
    'min-h-10 rounded-lg bg-cyan-200 px-3 text-xs font-semibold text-slate-950 hover:bg-cyan-100 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-45';
  if (blocked) return <p role="alert">{issue}</p>;
  const canApprove = entry && !entry.legacy && (!entry.active || entry.needsSync) && history?.masterAvailable && !changes.length;
  const shown = onlyChanges && changes.length ? changes : entry?.lines;
  return (
    <section className="cinema-card mb-4 min-w-0 p-4 text-xs text-white/80" aria-label="多语版本">
      <h3 className="mb-1 text-sm font-semibold text-white">出海多语版</h3>
      <p className="mb-3 text-white/65">各语种独立定稿，仅供制作。发行前请另行完成文化复审。查看和定稿不调用模型，生成新译稿可能计费。</p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="目标语言"
          className="cinema-input min-h-10 w-full rounded-lg border border-white/15 bg-zinc-900 px-2 text-xs sm:w-auto"
          value={lang}
          disabled={!!task || termPending || !!editing}
          onChange={(e) => {
            if (termDraft && !window.confirm('切换语种会放弃尚未保存的称谓，继续吗？')) return;
            setTermDraft(false);
            setLang(e.target.value);
            select('');
            filter(false);
            setConfirm('');
            setMessage('');
          }}
        >
          {LANGS.map((l) => (
            <option value={l.code} key={l.code}>
              {l.nativeName === l.enName ? l.nativeName : l.nativeName + ' · ' + l.enName} (
              {history?.editions.filter((e) => e.lang === l.code).length ?? 0})
            </option>
          ))}
        </select>
        <button className={button} disabled={!!task || !!editing} onClick={() => update('read')}>
          {task === 'read' ? '核对中…' : '刷新记录'}
        </button>
        <button
          className={button}
          disabled={!!task || !!editing || !history?.masterAvailable}
          onClick={() => setConfirm('generate')}
        >
          {task === 'generate' ? '翻译中…' : '生成新译稿'}
        </button>
      </div>
      {picked && !picked.ttsReliable && (
        <p className="mt-2 text-amber-300">该语种的合成语音可能不可用，请先核对字幕。</p>
      )}
      {history && !history.masterAvailable && (
        <p className="mt-2 text-amber-300">请先确认主稿和镜号。已保存的版本仍可查看。</p>
      )}
      <AddressTermsPanel
        key={lang}
        projectId={projectId}
        language={lang}
        lines={entry?.lines ?? []}
        onDirty={setTermDraft}
        onSaving={setTermPending}
      />
      {entry ? (
        <div className="mt-3 space-y-3">
          <label className="block text-white/70">
            版本记录
            <select
              className="cinema-input mt-1 block min-h-10 w-full min-w-0 max-w-full rounded-lg border border-white/15 bg-zinc-900 px-2 text-xs"
              aria-label="版本记录"
              disabled={!!task || !!editing}
              value={entry.id}
              onChange={(e) => {
                select(e.target.value);
                filter(false);
                setConfirm('');
                setMessage('');
              }}
            >
              {rows.map((r, i) => (
                <option key={r.id} value={r.id}>
                  第 {rows.length - i} 版 ·{' '}
                  {r.active ? '当前定稿' : r.finalized ? '历史定稿' : r.legacy ? '旧译稿' : '草稿'} ·{' '}
                  {new Date(r.created).toLocaleString('zh-CN', { hour12: false })}
                </option>
              ))}
            </select>
          </label>
          <p className="break-words text-white/65">
            {entry.legacy ? '旧版没有源稿快照，只可查阅。' : '源稿 ' + entry.source.slice(0, 8)}
            {entry.parent &&
              ' · 接续第 ' + (rows.length - rows.findIndex((r) => r.id === entry.parent)) + ' 版'}
            {entry.finalized &&
              ' · 首次定稿 ' + new Date(entry.finalized).toLocaleString('zh-CN', { hour12: false })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {entry.active ? '当前定稿' : entry.finalized ? '历史定稿' : '待核对'} · {entry.lines.length} 条
              · {changes.length} 条待复审
            </span>
            {!!changes.length && (
              <button
                disabled={!!editing}
                aria-pressed={onlyChanges}
                className={button}
                onClick={() => filter(!onlyChanges)}
              >
                {onlyChanges ? '显示全部' : '只看待复审'}
              </button>
            )}
            {canApprove && (
              <button className={primary} disabled={!!task || !!editing} onClick={() => setConfirm(entry.id)}>
                {entry.active ? '按当前镜序恢复工作稿' : '选为定稿'}
              </button>
            )}
          </div>
          <ol
            className={editing ? 'space-y-2' : 'max-h-[28rem] space-y-2 overflow-auto'}
            aria-label="原文与译文"
          >
            {shown
              ?.filter((l) => !editing || editing === l.key)
              .map((l) => (
                <li
                  key={l.key}
                  className="rounded-lg border border-white/10 bg-black/20 p-3 [overflow-wrap:anywhere]"
                >
                  <p className="mb-1 text-white/65">
                    {l.shot !== null &&
                      (l.movedTo != null
                        ? '原镜 ' + l.shot + ' → 现镜 ' + l.movedTo + ' · '
                        : '镜 ' + l.shot + ' · ')}
                    {lineNames[l.field]} {l.issue && <strong className="text-amber-300">{l.issue}</strong>}
                  </p>
                  {(!editing || l.issue) && (
                    <div className="grid gap-2 whitespace-pre-wrap sm:grid-cols-2">
                      <p>{l.source || '无原句记录'}</p>
                      <p lang={lang} className="text-white">
                        {l.target || '尚无译文'}
                      </p>
                    </div>
                  )}
                  {!editing && l.issue && l.current && !entry.legacy && (
                    <p className="mt-2 text-amber-200">当前原句 · {l.current}</p>
                  )}
                  {editing === l.key ? (
                    <TranslationEditor
                      key={JSON.stringify([entry.id,l.key,history?.draftScope])}
                      projectId={projectId}
                      scope={history?.draftScope}
                      edition={entry.id}
                      revision={history!.revision}
                      compare={compare}
                      onDenied={loseAccess}
                      line={l}
                      lines={entry.lines}
                      lang={lang}
                      busy={!!task}
                      onCancel={() => {
                        edit('');
                        fail('');
                      }}
                      onSave={(change) => update('revise', change)}
                    />
                  ) : (
                    !entry.legacy &&
                    l.source &&
                    l.current &&
                    l.issue !== '旧镜号需确认' && (
                      <button
                        type="button"
                        className={button + ' mt-2'}
                        disabled={!!task}
                        onClick={() => {
                          edit(l.key);
                          setConfirm('');
                          fail('');
                          setMessage('');
                        }}
                      >
                        编辑译句
                      </button>
                    )
                  )}
                </li>
              ))}
          </ol>
        </div>
      ) : history ? (
        <p className="mt-3 text-white/65">该语种还没有保存版本。</p>
      ) : null}
      {confirm && (
        <div className="mt-3 space-x-2 rounded-lg bg-white/5 p-3">
          <p className="mb-2">
            {confirm === 'generate'
              ? '将调用模型翻译整份剧本，可能计费。已有定稿会保留。'
              : entry?.active
                ? '将按当前镜序用定稿覆盖该语种的工作稿。请先另存未归档的修改。历史译稿、成片和配音保持原样。'
                : '将更新该语种的工作稿。旧定稿仍可查阅，成片和配音保持原样。'}
          </p>
          <button
            className={primary}
            disabled={!!task || !!editing}
            onClick={() => update(confirm === 'generate' ? 'generate' : 'finalize')}
          >
            {confirm === 'generate' ? '确认生成' : entry?.active ? '确认覆盖工作稿' : '确认定稿'}
          </button>
          <button className={button} onClick={() => setConfirm('')}>
            取消
          </button>
        </div>
      )}
      {issue && (
        <p role="alert" className="mt-2 text-red-300">
          {issue}
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-emerald-300">
          {message}
        </p>
      )}
    </section>
  );
}
