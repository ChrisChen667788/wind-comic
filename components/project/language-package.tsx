'use client';
import { useRef, useState } from 'react';
import {
  buildDelivery,
  formats,
  materials,
  kinds,
  type Delivery,
  type Sources,
  type Kind,
} from '@/lib/language-package';
import { listSupportedLanguages } from '@/lib/language-detect';
const languages = listSupportedLanguages();
const button =
  'min-h-10 rounded-lg border border-white/25 px-3 text-sm hover:bg-white/10 disabled:text-white/55';
export function LanguagePackage({ projectId }: { projectId: string }) {
  const [view, show] = useState<Delivery | null>(null);
  const [files, choose] = useState<Sources>({});
  const [notice, say] = useState('');
  const [error, fail] = useState('');
  const [busy, pending] = useState(false);
  const gate = useRef(false);
  const generation = useRef(0);
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/language-package';
  const read = async (): Promise<Delivery> => {
    const response = await fetch(url, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) {
      if ([401, 403].includes(response.status)) {
        show(null);
        choose({});
      }
      throw new Error(data.message || '暂时无法核对交付范围。');
    }
    return data;
  };
  const select = (lang: string, k: Kind, file?: File) => {
    say('');
    fail('');
    choose((cur) => ({ ...cur, [lang]: { ...cur[lang], [k]: file } }));
  };
  async function handle(download: boolean) {
    if (gate.current) return;
    gate.current = true;
    pending(true);
    fail('');
    say('');
    try {
      if (!download) {
        const data = await read();
        if (view?.revision !== data.revision) {
          if (
            view &&
            Object.values(files).some((row) => Object.values(row).some(Boolean)) &&
            !window.confirm('当前稿件或复审记录有变化，重新读取会清空文件选择。继续吗？')
          ) {
            say('已保留本地选择，请重新核对后再导出。');
            return;
          }
          choose({});
          generation.current++;
        }
        show(data);
      } else if (view) {
        if (
          !window.confirm(
            '请确认文件语种、授权和内嵌信息。选中的本机文件会原样交付，缺项会列在清单中。继续吗？',
          )
        )
          return;
        const zip = await buildDelivery(view, files, read, (n) => say('本机打包中 · ' + n + '%'));
        const href = URL.createObjectURL(zip);
        const a = document.createElement('a');
        a.href = href;
        a.download = 'languages.zip';
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(href), 60000);
        say('已生成交付包。请先检查 manifest.json 里的缺项和暂缓语种。');
      }
    } catch (e) {
      say('');
      fail(e instanceof Error ? e.message : '导出失败，请重新核对。');
    } finally {
      gate.current = false;
      pending(false);
    }
  }
  return (
    <section
      className="cinema-card min-w-0 break-words p-4 text-xs leading-relaxed text-white/85"
      aria-label="多语交付包"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-sm text-white">多语交付包</h3>
        <button className={button} disabled={busy} onClick={() => handle(false)}>
          {view ? '刷新交付清单' : '读取交付清单'}
        </button>
      </div>
      <p className="my-2 text-white/65">
        制片人按已复审语种选择本机文件。文件留在浏览器内，单包最多 512 MiB。字幕按定稿对白顺序从 1
        编号。媒体只核对文件头，语种和授权需人工确认。
      </p>
      {view && (
        <fieldset key={generation.current} disabled={busy} className="min-w-0 space-y-3">
          {!view.editions.length && <p>尚无制作定稿。</p>}
          {view.editions.map((e) => {
            const chosen = files[e.lang];
            const missing = kinds.filter((k) => !chosen?.[k]).map((k) => materials[k]);
            if (!e.terms.length) missing.push('称谓表');
            return (
              <article key={e.lang} className="space-y-2 rounded-xl border border-white/15 p-3">
                <h4 className="font-semibold text-sm">
                  {languages.find((l) => l.code === e.lang)?.nativeName ?? e.lang} · {e.lang}
                </h4>
                {e.review !== 'approved' ? (
                  <p className="text-amber-200">
                    {e.review === 'pending' ? '待全稿复审' : '译稿有变'}，仅在清单中标记暂缓。
                  </p>
                ) : (
                  <>
                    <p>
                      已复审 · {e.dialogue.length} 句对白 · {e.terms.length} 条称谓
                    </p>
                    <div className="grid min-w-0 gap-3 md:grid-cols-3">
                      {kinds.map((k) => (
                        <div key={k} className="min-w-0 space-y-1">
                          <label className="block cursor-pointer rounded-md border border-white/20 px-2 py-3 text-cyan-100 hover:bg-white/10 focus-within:ring-2 focus-within:ring-cyan-200">
                            选择{materials[k]} · {formats[k]}
                            <input
                              type="file"
                              accept={formats[k]}
                              aria-label={e.lang + ' ' + materials[k]}
                              className="sr-only"
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                if (file) select(e.lang, k, file);
                                event.target.value = '';
                              }}
                            />
                          </label>
                          {chosen?.[k] && (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="break-all">{chosen[k]?.name}</span>
                              <button className={button} onClick={() => select(e.lang, k)}>
                                移除{materials[k]}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    <p className={missing.length ? 'text-amber-200' : 'text-emerald-200'}>
                      {missing.length ? '缺少' + missing.join('、') : '四项均已对应'}
                    </p>
                  </>
                )}
              </article>
            );
          })}
          <button
            className={button + ' text-cyan-200'}
            disabled={!view.editions.some((e) => e.review === 'approved')}
            onClick={() => handle(true)}
          >
            下载多语交付包
          </button>
        </fieldset>
      )}
      {notice && (
        <p role="status" className="mt-2 text-cyan-200">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-amber-200">
          {error}
        </p>
      )}
    </section>
  );
}
