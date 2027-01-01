'use client';
import { useEffect, useState, useRef } from 'react';
import type { PointerEvent } from 'react';
import type { RightsRow } from '@/lib/asset-rights';
import { brandLink, type BrandKit } from '@/lib/brand-kits';
import {
  validProductBox,
  dragProductBox,
  type ProductLock,
  type ProductSource,
  type ProductBox,
} from '@/lib/product-protection';
type Preview = ProductSource & { image: string };
const btn = 'rounded-md border border-white/20 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-50';
const field = 'mt-1 w-full min-w-0 rounded border border-white/15 bg-[var(--cinema-surface-2)] px-2 py-2';
const coords = { left: '左距', top: '顶距', width: '宽度', height: '高度' };
type Props = { kit: BrandKit; projectId: string; assets: RightsRow[] };
export function ProductProtection(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="mt-3 min-w-0 border-t border-white/15 pt-3"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer break-all font-semibold">产品保护区 · {props.kit.product}</summary>
      {open && <ProtectionEditor {...props} />}
    </details>
  );
}
function ProtectionEditor({ kit, projectId, assets }: Props) {
  const endpoint =
    '/api/projects/' + encodeURIComponent(projectId) + '/brand-kits/' + kit.id + '/protection';
  const possible = assets.filter((a) => a.kind === 'prop' && a.state === 'ok');
  const [record, setRecord] = useState<ProductLock | null>();
  const [owner, canApprove] = useState(false),
    [selected, pick] = useState('');
  const [busy, lock] = useState(false),
    [message, say] = useState('');
  const [image, show] = useState<Preview>(),
    [box, resize] = useState<ProductBox>();
  const [color, paint] = useState(kit.color),
    [result, display] = useState('');
  const start = useRef<{ x: number; y: number } | null>(null);
  const blobUrls = useRef(new Set<string>());
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const pending = new AbortController();
    void fetch(endpoint, { signal: pending.signal, cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw Error(data.message);
        if (!pending.signal.aborted) {
          canApprove(data.canApprove);
          setRecord(data.record);
          pick(data.record?.asset.ref ?? '');
        }
      })
      .catch((e) => {
        if (!pending.signal.aborted) say(e instanceof Error ? e.message : '读取失败。');
      });
    const urls = blobUrls.current;
    return () => {
      active.current = false;
      pending.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, [endpoint]);
  function release(url?: string) {
    if (url) {
      URL.revokeObjectURL(url);
      blobUrls.current.delete(url);
    }
  }
  function invalidate() {
    release(result);
    display('');
    say('');
  }
  function reset() {
    invalidate();
    release(image?.image);
    show(undefined);
    resize(undefined);
  }
  const input = possible.find((a) => a.ref === selected);
  const valid = !!(image && box && validProductBox(box, image));
  const approved =
    valid &&
    record &&
    image &&
    record.kitRevision === kit.revision &&
    record.asset.ref === selected &&
    record.asset.revision === input?.revision &&
    record.asset.fingerprint === input?.fingerprint &&
    record.digest === image.digest &&
    JSON.stringify(record.box) === JSON.stringify(box);
  async function run(action: 'preview' | 'approve' | 'render', download = false) {
    if (!input || busy || record === undefined || !kit.ready) return;
    lock(true);
    invalidate();
    if (action === 'preview') reset();
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          kitId: kit.id,
          kitRevision: kit.revision,
          asset: brandLink(input),
          digest: image?.digest,
          width: image?.width,
          height: image?.height,
          box,
          revision: record?.revision ?? 0,
          color,
        }),
      });
      if (!res.ok) throw Error((await res.json()).message || '请刷新。');
      if (action === 'approve') {
        const data = await res.json();
        setRecord(data.record);
        say('已批准原件与保护区。');
        return;
      }
      const blob = await res.blob();
      if (!active.current) return;
      const digest = res.headers.get('X-Source-Digest') || '';
      if (blob.type !== 'image/png' || !digest) throw Error('未取得有效图片。');
      if (action === 'preview') {
        const width = Number(res.headers.get('X-Image-Width')),
          height = Number(res.headers.get('X-Image-Height'));
        const url = URL.createObjectURL(blob);
        blobUrls.current.add(url);
        show({
          image: url,
          width,
          height,
          digest,
          asset: brandLink(input),
          kitId: kit.id,
          kitRevision: kit.revision,
        });
        if (record?.asset.ref === selected && record.digest === digest) resize(record.box);
        else say('拖动框选包装和标签。框外将全部替换为所选颜色。');
      } else {
        const count = Number(res.headers.get('X-Verified-Pixels'));
        if (!box || count !== box.width * box.height || digest !== image?.digest)
          throw Error('保护区未通过校验。');
        const url = URL.createObjectURL(blob);
        blobUrls.current.add(url);
        display(url);
        say('已核对 ' + count.toLocaleString('zh-CN') + ' 个像素，保护区内无变化。');
        if (download) {
          const a = document.createElement('a');
          a.download =
            'product-' +
            kit.id.slice(0, 8) +
            '-v' +
            kit.revision +
            '-r' +
            record?.revision +
            '-' +
            color.slice(1) +
            '.png';
          a.href = url;
          a.click();
        }
      }
    } catch (e) {
      reset();
      say(e instanceof Error ? e.message : '请重试。');
    } finally {
      lock(false);
    }
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!image || !start.current || busy || !owner) return;
    invalidate();
    resize(dragProductBox(start.current, point(e), image));
  }
  return (
    <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 text-xs">
      <p>选择已登记商业用途的本地道具图。按像素保留框内原件，框外换成纯色。输出为 PNG，不调用生成模型。</p>
      {!kit.ready && <p>请先核对商品授权。</p>}
      {record && (
        <p>
          保护区第 {record.revision} 版 · 绑定商品第 {record.kitRevision} 版 · 原件{' '}
          {record.digest.slice(0, 10)}
        </p>
      )}
      <label>
        包装原件
        <select
          disabled={busy || record === undefined}
          className={field}
          value={input ? selected : ''}
          onChange={(e) => {
            reset();
            pick(e.target.value);
          }}
        >
          <option value="">选择道具图</option>
          {possible.map((r) => (
            <option value={r.ref} key={r.ref}>
              {r.name} · {r.ref.slice(0, 6)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className={btn}
        disabled={!kit.ready || busy || !input}
        onClick={() => run('preview')}
      >
        核对原件
      </button>
      {image && (
        <>
          <p>
            {image.width} × {image.height} 像素 · {image.digest.slice(0, 10)} ·{' '}
            {approved ? '与批准版本一致' : '尚未批准'}
          </p>
          <div
            className="relative select-none overflow-hidden rounded bg-neutral-900"
            style={{ touchAction: owner ? 'none' : 'auto', cursor: owner ? 'crosshair' : 'default' }}
            onPointerDown={(e) => {
              if (!owner || busy || !e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = point(e);
              drag(e);
            }}
            onPointerMove={(e) => {
              if (e.isPrimary) drag(e);
            }}
            onPointerUp={(e) => {
              if (e.isPrimary) {
                drag(e);
                start.current = null;
              }
            }}
            onPointerCancel={() => (start.current = null)}
          >
            <img
              src={image.image}
              alt="包装原件与保护区"
              draggable={false}
              className="block h-auto w-full pointer-events-none"
            />
            {box && valid && (
              <span
                className="pointer-events-none absolute border-2 border-emerald-300"
                style={{
                  left: (100 * box.left) / image.width + '%',
                  top: (100 * box.top) / image.height + '%',
                  width: (100 * box.width) / image.width + '%',
                  height: (100 * box.height) / image.height + '%',
                  boxShadow: '0 0 0 2000px #0007',
                }}
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(Object.keys(coords) as (keyof ProductBox)[]).map((k) => (
              <label key={k}>
                {coords[k]}
                <input
                  type="number"
                  min={k === 'width' || k === 'height' ? 1 : 0}
                  step="1"
                  disabled={busy || !owner}
                  value={box?.[k] ?? ''}
                  className={field}
                  onChange={(e) => {
                    invalidate();
                    resize({
                      ...(box ?? { left: 0, top: 0, width: 0, height: 0 }),
                      [k]: Number(e.target.value),
                    });
                  }}
                />
              </label>
            ))}
          </div>
          {box && !valid && <p role="alert">请选择图片范围内的矩形，至少保留一个背景像素。</p>}
          {owner && (
            <button
              type="button"
              className={btn}
              disabled={busy || !valid || !!approved}
              onClick={() => run('approve')}
            >
              批准这一区域
            </button>
          )}
          {approved && (
            <>
              <label className="flex items-center gap-2">
                候选背景色
                <input
                  type="color"
                  value={color}
                  disabled={busy}
                  onChange={(e) => {
                    invalidate();
                    paint(e.target.value);
                  }}
                />
                {color.toUpperCase()}
              </label>
              <div className="flex flex-wrap gap-2">
                <button className={btn} type="button" disabled={busy} onClick={() => run('render')}>
                  预览换色结果
                </button>
                {result && (
                  <button type="button" className={btn} disabled={busy} onClick={() => run('render', true)}>
                    复核并下载 PNG
                  </button>
                )}
              </div>
            </>
          )}
          {result && <img src={result} alt="换背景候选" className="block w-full rounded" />}
        </>
      )}
      <p role="status" className="break-words text-amber-200">
        {busy ? '正在核对…' : message}
      </p>
    </div>
  );
}
