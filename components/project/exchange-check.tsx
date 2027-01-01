'use client';
import { useRef, useState } from 'react';
import {
  compareExchange,
  exchangeLimit,
  readJianying,
  readExchange,
  type Exchange,
} from '@/lib/exchange-check';

const originLabel = {
  local: '本机',
  asset: '项目引用',
  url: '外部引用',
  missing: '缺来源',
  text: '内嵌文字',
};
type Review = { report: ReturnType<typeof compareExchange>; names: Map<string, string> };
const pageSize = 15;
export function ExchangeCheck() {
  const [review, set] = useState<Review>(),
    [failure, fail] = useState(''),
    [busy, wait] = useState(false),
    [page, move] = useState(0),
    [reveal, toggle] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    ticket = useRef(0);
  function reset() {
    ++ticket.current;
    set(undefined);
    fail('');
    toggle(false);
    move(0);
    wait(false);
    if (input.current) input.current.value = '';
  }
  async function inspect(files: File[]) {
    reset();
    const current = ticket.current;
    if (!files.length) return;
    wait(true);
    try {
      const select = (pattern: RegExp) => files.filter((f) => pattern.test(f.name));
      const content = select(/^draft_content\.json$/i),
        meta = select(/^draft_meta_info\.json$/i),
        aaf = select(/\.aaf$/i);
      if (
        content.length !== meta.length ||
        content.length > 1 ||
        aaf.length > 1 ||
        files.length !== content.length + meta.length + aaf.length
      )
        throw new Error();
      if (files.some((f) => !f.size || f.size > exchangeLimit)) throw new Error();
      const draft: Exchange | undefined = content[0]
        ? readJianying(await content[0].text(), await meta[0].text())
        : undefined;
      const timeline = aaf[0] ? readExchange(new Uint8Array(await aaf[0].arrayBuffer())) : undefined;
      if (ticket.current === current)
        set({
          report: compareExchange(draft, timeline),
          names: new Map([...(draft?.localNames || []), ...(timeline?.localNames || [])]),
        });
    } catch {
      if (ticket.current === current)
        fail(
          '无法核对。请选择本项目导出的两份配套草稿 JSON 或一份实验 AAF，也可以同时选择这三份。每个文件限 8 MiB。旧版长片如有截断，请重新导出。',
        );
    } finally {
      if (ticket.current === current) wait(false);
    }
  }
  function download() {
    if (!review) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(review.report, null, 2) + '\n'], { type: 'application/json' }),
    );
    a.download = 'relink.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  const button = 'min-h-10 rounded-lg border border-white/20 px-3 text-xs disabled:opacity-40';
  const report = review?.report;
  return (
    <details
      className="mt-3 min-w-0 space-y-3 rounded-lg border border-white/10 p-3 text-xs leading-relaxed"
      onToggle={(e) => {
        if (!e.currentTarget.open) reset();
      }}
    >
      <summary className="cursor-pointer font-semibold">核对交换文件与重连路径</summary>
      <p>
        仅在此页读取 Wind Comic
        导出的文件，无需上传。文件中可能含有原片路径，请勿公开。收起面板会清空核对结果。
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <p>
          <b>剪映草稿</b> · 选中 draft_content.json 和
          draft_meta_info.json。按微秒排轨，依赖原片路径。剪映客户端导入未验证。
        </p>
        <p>
          <b>实验 AAF</b> · 选择一份 .aaf 文件。使用帧号与独立音轨，CFB 内含自定义 XML，不含完整 AAF
          对象。Avid 导入未验证。
        </p>
      </div>
      <label
        className={
          button + ' inline-flex cursor-pointer items-center focus-within:ring-2 focus-within:ring-cyan-300'
        }
      >
        {report ? '重新选择交换文件' : '选择交换文件'}
        <input
          type="file"
          ref={input}
          multiple
          accept=".json,.aaf"
          aria-label="核对交换文件"
          className="sr-only"
          onChange={(e) => void inspect(Array.from(e.target.files || []))}
        />
      </label>
      {busy && <p role="status">正在本机读取…</p>}
      {failure && (
        <p role="alert" className="text-amber-200">
          {failure}
        </p>
      )}
      {review && report && (
        <>
          <p role="status">
            已核对 {report.rows.length} 段 · {report.fps.jy ? '剪映 ' + report.fps.jy + ' fps ' : ''}
            {report.fps.aaf && report.fps.jy ? ' · ' : ''}
            {report.fps.aaf ? 'AAF ' + report.fps.aaf + ' fps' : ''}
          </p>
          {report.warnings.map((s) => (
            <p key={s} className="text-amber-200">
              {s}
            </p>
          ))}
          <p>
            {!report.fps.jy || !report.fps.aaf
              ? '只读到一种格式。可同时选择三份文件比对。'
              : '按同轨段序核对起点和时长。相同时间不代表素材相同。'}
            表内为建议相对路径。V1 画面，A1 配音，A2 配乐，T1 文字。重连前请先在剪辑软件里逐段确认素材。
          </p>
          {review.names.size > 0 && (
            <label className="flex min-h-10 items-center gap-2">
              <input type="checkbox" checked={reveal} onChange={(e) => toggle(e.target.checked)} />
              在本页显示本机文件名
            </label>
          )}
          <ol className="space-y-1.5">
            {report.rows.slice(page * pageSize, (page + 1) * pageSize).map((r) => (
              <li key={r.target} className="break-all rounded bg-black/20 p-2">
                <b>{r.target}</b> · {originLabel[r.origin]}
                {reveal && review.names.has(r.target) ? ' · ' + review.names.get(r.target) : ''}
                <div>
                  起点 {(r.startUs / 1e6).toFixed(3)} 秒 · 时长 {(r.lengthUs / 1e6).toFixed(3)} 秒
                </div>
              </li>
            ))}
          </ol>
          {report.rows.length > pageSize && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={button} disabled={!page} onClick={() => move(page - 1)}>
                上一页
              </button>
              <span>
                {page + 1} / {Math.ceil(report.rows.length / pageSize)}
              </span>
              <button
                type="button"
                className={button}
                disabled={(page + 1) * pageSize >= report.rows.length}
                onClick={() => move(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={download}>
              下载重连表
            </button>
            <button type="button" className={button} onClick={reset}>
              清空
            </button>
          </div>
          <p>重连表保留段序、时长、来源类别与建议路径，不含原名、地址或媒体。它不会移动文件或改写草稿。</p>
        </>
      )}
    </details>
  );
}
