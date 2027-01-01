'use client';
import { useRef, useState } from 'react';
import { cultureKinds, type ReviewPage, type Category } from '@/lib/culture-review';
import { lineNames } from '@/lib/language-editions';
import { listSupportedLanguages } from '@/lib/language-detect';

const field = 'min-h-10 w-full min-w-0 rounded-lg border border-white/20 bg-zinc-900 p-2 text-sm text-white';
const button = 'min-h-10 rounded-lg border border-white/20 px-3 hover:bg-white/10 disabled:opacity-45';
const primary = 'min-h-10 rounded-lg border border-cyan-200/50 bg-cyan-200/10 px-3 font-semibold text-cyan-100 hover:bg-cyan-200/20 disabled:border-white/20 disabled:text-white/65';
const languages = listSupportedLanguages();
type Change = Record<string, unknown>;
type Entry = ReviewPage['entries'][number];
export function CultureReview({ projectId }: { projectId: string }) {
  const [data, show] = useState<ReviewPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [selected, select] = useState('');
  const gate = useRef(false);
  const entry = data?.entries.find((x) => x.id === selected) ?? data?.entries[0];
  async function refresh(change?: Change) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    fail('');
    try {
      const response = await fetch(
        '/api/projects/' + encodeURIComponent(projectId) + '/culture-review',
        change
          ? {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ...change, revision: data?.revision, edition: entry?.id }),
            }
          : { cache: 'no-store' },
      );
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) show(null);
        throw new Error(result?.message || '请重新读取复审队列。');
      }
      show(result);
      return true;
    } catch (e) {
      fail(e instanceof Error ? e.message : '复审失败，请刷新。');
      return false;
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="cinema-card min-w-0 break-words p-4 text-xs leading-relaxed text-white/85"
      aria-label="文化复审"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">文化复审</h3>
        <button className={button} disabled={busy} onClick={() => refresh()}>
          {busy ? '核对中…' : data ? '刷新复审队列' : '打开复审队列'}
        </button>
      </div>
      <p className="my-2 text-white/65">
        按语种检查制作定稿。逐项通过后，由制片人确认全稿。换稿、更新称谓表或调整成员后请刷新，仅在项目内指派。
      </p>
      {error && (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      )}
      {data &&
        (!entry ? (
          <p role="status">{data.owner ? '请先在多语版中选择制作定稿。' : '目前没有指派给你的有效复审。'}</p>
        ) : (
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <select
              className={field}
              aria-label="复审语种"
              value={entry.id}
              onChange={(e) => select(e.target.value)}
            >
              {data.entries.map((x) => (
                <option key={x.id} value={x.id}>
                  {languages.find((l) => l.code === x.lang)?.nativeName ?? x.lang} · {x.items.length} 条
                </option>
              ))}
            </select>
            {entry.outdated ? (
              <p className="text-amber-200">源稿或工作译稿已变，暂停复审。请先回到多语版核对并重新定稿。</p>
            ) : (
              <ReviewForm key={entry.id} page={data} entry={entry} save={refresh} valid={!error} />
            )}
          </fieldset>
        ))}
    </section>
  );
}
function ReviewForm({
  page,
  entry,
  save,
  valid,
}: {
  page: ReviewPage;
  entry: Entry;
  save: (body: Change) => Promise<boolean | undefined>;
  valid: boolean;
}) {
  const [key, choose] = useState(entry.lines[0]?.key ?? '');
  const [category, pick] = useState<Category>('idiom');
  const [person, assign] = useState('owner');
  const [question, ask] = useState('');
  const line = entry.lines.find((l) => l.key === key);
  const name = (seat: string) => page.people.find((x) => x.seat === seat)?.name;
  const waiting = entry.items.filter((x) => x.verdict !== 'pass' || (page.owner && !name(x.assignee))).length;
  const repeat = entry.items.some((x) => x.key === key && x.category === category);
  return (
    <>
      <p role="status" className={entry.ready && valid ? 'text-emerald-200' : 'text-amber-200'}>
        {!valid
          ? '状态待刷新'
          : entry.ready
            ? '本次核对已通过全稿复审'
            : page.owner
              ? '尚未通过全稿复审'
              : '我的复审'}{' '}
        · {waiting} 项待处理
      </p>
      {page.owner && (
        <div className="space-y-2 rounded-xl bg-white/5 p-3">
          <select
            aria-label="复审原句"
            className={field}
            value={key}
            onChange={(e) => choose(e.target.value)}
          >
            {entry.lines.map((l) => (
              <option key={l.key} value={l.key}>
                {l.shot === null ? '全片' : '镜 ' + l.shot} · {lineNames[l.field]} · {l.source.slice(0, 32)}
              </option>
            ))}
          </select>
          {line && (
            <div className="whitespace-pre-wrap">
              <p>{line.source}</p>
              <p className="text-cyan-200" lang={entry.lang}>
                {line.target}
              </p>
            </div>
          )}
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <select
              className={field}
              aria-label="复审类别"
              value={category}
              onChange={(e) => pick(e.target.value as Category)}
            >
              {Object.entries(cultureKinds).map(([id, v]) => (
                <option key={id} value={id}>
                  {v}
                </option>
              ))}
            </select>
            <select
              className={field}
              aria-label="指派给"
              value={person}
              onChange={(e) => assign(e.target.value)}
            >
              {page.people.map((p, i) => (
                <option value={p.seat} key={p.seat}>
                  {p.name}
                  {i ? ' · ' + i : ''}
                </option>
              ))}
            </select>
          </div>
          <textarea
            className={field}
            aria-label="复审问题"
            placeholder="例如，英制换算是否符合当地用法？"
            value={question}
            maxLength={280}
            onChange={(e) => ask(e.target.value)}
          />
          <button
            className={button}
            disabled={!question.trim() || !name(person) || !line}
            onClick={async () => {
              if (repeat && !window.confirm('重新指派会清空这条结论和全稿确认。继续吗？')) return;
              if (await save({ action: 'assign', key, category, assignee: person, question })) ask('');
            }}
          >
            {repeat ? '重新指派' : '指派复审'}
          </button>
        </div>
      )}
      {entry.items.map((x) => {
        const l = entry.lines.find((l) => l.key === x.key);
        const who = name(x.assignee);
        const self = x.assignee === page.self;
        return (
          <article
            key={JSON.stringify([x.key, x.category, x.assignee, x.question, x.comment, x.verdict])}
            className="space-y-2 border-t border-white/15 pt-3"
          >
            <h4 className="font-semibold text-white">
              {cultureKinds[x.category]} · {self ? '我' : (who ?? '成员已离开，请重新指派')} ·{' '}
              {x.verdict === 'open' ? '待复审' : x.verdict === 'change' ? '需修改' : '已通过'}
            </h4>
            {l && (
              <p className="whitespace-pre-wrap">
                {l.shot === null ? '全片' : '镜 ' + l.shot} · {lineNames[l.field]} · {l.source}
                <br />
                <span className="text-cyan-200" lang={entry.lang}>
                  {l.target}
                </span>
              </p>
            )}
            <p>{x.question}</p>
            {x.comment && <p className="text-white/70">{x.comment}</p>}
            {self && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const comment = new FormData(form).get('comment');
                  const verdict = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value;
                  if (await save({ action: 'resolve', key: x.key, category: x.category, comment, verdict }))
                    form.reset();
                }}
              >
                <textarea
                  required
                  className={field}
                  name="comment"
                  aria-label="复审意见"
                  maxLength={280}
                  placeholder="填写结论依据"
                />
                <div className="mt-1 flex flex-wrap gap-2">
                  <button className={button} value="change">
                    需修改
                  </button>
                  <button className={button} value="pass">
                    通过此项
                  </button>
                </div>
              </form>
            )}
          </article>
        );
      })}
      {page.owner && (
        <button
          className={primary}
          disabled={!valid || !!waiting || !entry.items.length || entry.ready}
          onClick={() => {
            if (window.confirm('已核对整份译稿，包括未标注句。确认本版通过文化复审吗？'))
              void save({ action: 'approve' });
          }}
        >
          确认全稿复审
        </button>
      )}
    </>
  );
}
