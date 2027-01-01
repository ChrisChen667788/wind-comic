'use client';
import { useState, useEffect, useRef } from 'react';
import { zipSync, strToU8 } from 'fflate';
import type { BrandKit } from '@/lib/brand-kits';
import { factKinds, factLine } from '@/lib/product-facts';
import { screens, defaultMask, inspectCaptions, type Aspect, type Preview } from '@/lib/subtitle-mask';
import {
  proposeLayers,
  layerRoles,
  type EditScope,
  type LayerChoice,
  type LayerSheet,
} from '@/lib/layer-batch';
import { paintTextLayer } from './notice-layout-panel';

const field = 'mt-1 block min-w-0 w-full rounded-md border border-white/20 bg-zinc-900 px-2 py-2 text-sm';
const btn = 'rounded-md border border-white/20 px-3 py-2 hover:bg-white/10 disabled:opacity-50';
type Result = NonNullable<ReturnType<typeof proposeLayers>>;
function paint(changes: Result) {
  return changes
    .map((item) => {
      const p: Preview = {
        aspect: item.aspect,
        style: 'clean',
        platform: 'none',
        fps: 24,
        mask: defaultMask('none'),
      };
      const t = inspectCaptions([], p, () => 0);
      const layer = paintTextLayer(
        {
          text: item.after,
          language: 'zh',
          size: item.kind === 'price' ? 46 : 34,
          bottom: item.kind === 'price',
          start: 0,
          duration: 120,
        },
        p,
        t,
        120,
      );
      if (typeof layer === 'string') throw new Error();
      const { canvas, layout } = layer;
      return { ...item, canvas, box: layout.box };
    })
    .map((l, i, all) => {
      if (
        all.some(
          (x, j) =>
            i !== j &&
            x.aspect === l.aspect &&
            x.box.top < l.box.bottom + 10 &&
            l.box.top < x.box.bottom + 10,
        )
      )
        throw new Error();
      return l;
    });
}
function Tile({ canvas }: { canvas: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    ref.current?.getContext('2d')?.drawImage(canvas, 0, 0);
  }, [canvas]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label="选定图层预览"
      width={canvas.width}
      height={canvas.height}
      className="mx-auto block max-h-40 max-w-full rounded bg-slate-600"
    />
  );
}
export function LayerBatch({ kit, projectId }: { kit: BrandKit; projectId: string }) {
  const url =
    '/api/projects/' +
    encodeURIComponent(projectId) +
    '/brand-kits/' +
    kit.id +
    '/facts?revision=' +
    kit.revision;
  const [open, expand] = useState(false),
    [tick, bump] = useState(0);
  const [source, pin] = useState<LayerSheet>(),
    [busy, wait] = useState(false),
    [note, say] = useState('');
  const [formats, select] = useState<Aspect[]>(['9:16', '1:1', '16:9']);
  const [choices, edit] = useState<LayerChoice[]>(layerRoles.map((kind) => ({ kind, from: '', to: '' })));
  const [preview, show] = useState<ReturnType<typeof paint>>(),
    [applied, apply] = useState(false);
  const job = useRef<AbortController | null>(null);
  const plan: EditScope = { formats, changes: choices.filter((c) => c.to) };
  const proposed = source && proposeLayers(kit, source, plan);
  const read = async (signal: AbortSignal) => {
    const res = await fetch(url, { cache: 'no-store', signal });
    const data: LayerSheet = await res.json();
    if (!res.ok || !data.editable || data.kitId !== kit.id || data.kitRevision !== kit.revision)
      throw new Error();
    return data;
  };
  function clear() {
    show(undefined);
    apply(false);
    say('');
  }
  function discardSelection() {
    clear();
    pin(undefined);
    edit(layerRoles.map((kind) => ({ kind, from: '', to: '' })));
  }
  function reset() {
    discardSelection();
    bump((i) => i + 1);
  }
  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    read(ac.signal)
      .then((s) => {
        if (!ac.signal.aborted) pin(s);
      })
      .catch(() => {
        if (!ac.signal.aborted) say('读取失败，请刷新授权条目。');
      });
    return () => {
      ac.abort();
      job.current?.abort();
      job.current = null;
    };
  }, [open, tick, url]);
  function change(index: number, patch: Partial<LayerChoice>) {
    clear();
    edit(choices.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }
  async function operation(mode: 'preview' | 'apply' | 'export') {
    if (!proposed || !source || job.current) return;
    const ac = new AbortController();
    job.current = ac;
    wait(true);
    say('');
    let verified = false;
    try {
      await document.fonts.ready;
      const fresh = await read(ac.signal);
      if (ac.signal.aborted) return;
      if (
        fresh.revision !== source.revision ||
        JSON.stringify(proposeLayers(kit, fresh, plan)) !== JSON.stringify(proposed)
      ) {
        reset();
        say('批准状态或版本有变，已取消本次替换。请重新选用。');
        return;
      }
      verified = true;
      if (mode === 'preview') {
        show(paint(proposed));
        return;
      }
      if (!preview) return;
      if (mode === 'apply') {
        apply(true);
        say('已生成本次替换图层，可撤回或下载。');
        return;
      }
      if (!applied) return;
      const files: Record<string, Uint8Array> = {};
      const layers = preview.map(({ canvas, after, kind, file, box, aspect, approvedAt }) => {
        const uri = canvas.toDataURL('image/png');
        if (!uri.startsWith('data:image/png;base64,')) throw new Error();
        files[file] = Uint8Array.from(atob(uri.split(',')[1]), (x) => x.charCodeAt(0));
        return {
          kind,
          file,
          box,
          aspect,
          approvedAt,
          text: after,
          width: canvas.width,
          height: canvas.height,
        };
      });
      const manifest = {
        format: 1,
        brand: kit.brand,
        product: kit.product,
        edition: kit.revision,
        modelCalls: 0,
        layers,
      };
      files['layers.json'] = strToU8(JSON.stringify(manifest, null, 2));
      const archive = zipSync(files, { level: 0 });
      const url = URL.createObjectURL(new Blob([new Uint8Array(archive)], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'layers-' + kit.id.slice(0, 8) + '-v' + kit.revision + '.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      say('已请求下载本次替换图层。原片和已批版本未变。');
    } catch {
      if (ac.signal.aborted) return;
      if (!verified) {
        // Do not keep displaying a previous price or refetch automatically after access changes.
        discardSelection();
        say('无法核对当前授权，已清空本次选择。请刷新授权条目后重新选择。');
      } else {
        clear();
        say('无法生成完整图层，请核对文字长度和排版后重试。');
      }
    } finally {
      if (job.current === ac) {
        job.current = null;
        wait(false);
      }
    }
  }
  return (
    <details
      className="mt-3 min-w-0 text-xs leading-relaxed"
      onToggle={(e) => {
        if (e.target === e.currentTarget) {
          expand(e.currentTarget.open);
          if (!e.currentTarget.open) {
            job.current?.abort();
            wait(false);
            reset();
          }
        }
      }}
    >
      <summary className="cursor-pointer py-2 font-medium">批量换价签与文案 · {kit.product}</summary>
      <div className="min-w-0 space-y-3 rounded-xl border border-white/15 p-3">
        <p>
          {kit.client} · {kit.brand} · 第 {kit.revision}{' '}
          版。先在商品事实表登记并批准价签或文案图层。同批条目和替换前后的适用范围须一致。留空原值表示新增图层。
        </p>
        <button type="button" disabled={busy || applied} className={btn} onClick={reset}>
          刷新授权条目
        </button>
        {source && (
          <fieldset disabled={busy || applied} className="min-w-0 space-y-2">
            {choices.map((c, i) => {
              const options = source.rows.filter((r) => r.kind === c.kind && r.status === 'approved');
              return (
                <div key={c.kind} className="min-w-0 space-y-1">
                  {(['from', 'to'] as const).map((k) => (
                    <label key={k} className="block">
                      {k === 'from' ? '原' : '新'}
                      {factKinds[c.kind]}
                      <select
                        className={field}
                        value={c[k]}
                        onChange={(e) => change(i, { [k]: e.target.value })}
                      >
                        <option value="">{k === 'from' ? '未指定' : '不改变'}</option>
                        {options.map((row) => (
                          <option key={row.id} value={row.id}>
                            {factLine(row)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              );
            })}
            <div className="flex flex-wrap gap-3">
              {(Object.keys(screens) as Aspect[]).map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={formats.includes(k)}
                    onChange={(e) => {
                      clear();
                      select(e.target.checked ? [...formats, k] : formats.filter((a) => a !== k));
                    }}
                  />{' '}
                  {k}
                </label>
              ))}
            </div>
            {proposed ? (
              <div className="space-y-1 [overflow-wrap:anywhere]">
                <p>将输出 {proposed.length} 张透明图层 · 模型调用 0 次</p>
                {proposed.map((p) => (
                  <p key={p.file}>
                    {p.aspect} · {factKinds[p.kind]} · {p.before || '新增'} → {p.after}
                  </p>
                ))}
              </div>
            ) : (
              <p>请选择画幅和适用范围相同的新条目，且内容与原值不同。</p>
            )}
            {!preview && (
              <button type="button" className={btn} disabled={!proposed} onClick={() => operation('preview')}>
                预览受影响图层
              </button>
            )}
          </fieldset>
        )}
        {preview && (
          <div className="grid grid-cols-2 gap-2">
            {preview.map((p) => (
              <div key={p.file} className="min-w-0">
                <Tile canvas={p.canvas} />
                <p>
                  {p.aspect} · {factKinds[p.kind]}
                </p>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {preview && !applied && (
            <button className={btn} type="button" disabled={busy} onClick={() => operation('apply')}>
              确认生成替换图层
            </button>
          )}
          {applied && (
            <>
              <button
                className={btn}
                type="button"
                disabled={busy}
                onClick={() => {
                  clear();
                  edit(choices.map((c) => ({ ...c, to: '' })));
                  say('已撤回替换，已下载文件不受影响。');
                }}
              >
                撤回替换
              </button>
              <button type="button" className={btn} disabled={busy} onClick={() => operation('export')}>
                下载图层包
              </button>
            </>
          )}
        </div>
        {note && <p role="status">{note}</p>}
        <p>只生成替换用的透明 PNG。原图、成片、审批记录和未选画幅保持不变。关闭面板会清空本次替换。</p>
      </div>
    </details>
  );
}
