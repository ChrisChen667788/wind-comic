'use client';
import { useEffect, useState, useRef } from 'react';
import { brandLink, type BrandKit } from '@/lib/brand-kits';
import { angles, viewLabels, type Angle, type ViewReport } from '@/lib/product-views';
const btn = 'rounded-md border border-white/20 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-50';
const field =
  'block w-full min-w-0 rounded-md border border-white/20 bg-[var(--cinema-surface-2)] px-2 py-2 text-sm text-[var(--cinema-text)]';
type Props = { projectId: string; kit: BrandKit };
export function ProductViews({ projectId, kit }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-2 min-w-0 text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-2 font-medium">实拍角度与镜头 · {kit.product}</summary>
      {open && (kit.ready ? <Sheet projectId={projectId} kit={kit} /> : <p>先核对商标和字体凭据。</p>)}
    </details>
  );
}
function Sheet({ projectId, kit }: Props) {
  const url =
    '/api/projects/' + encodeURIComponent(projectId) + '/brand-kits/' + encodeURIComponent(kit.id) + '/views';
  const [state, show] = useState<ViewReport>(),
    [busy, setBusy] = useState(false),
    [tick, reload] = useState(0);
  const [angle, select] = useState<Angle>('front'),
    [pick, choose] = useState(''),
    [shot, setShot] = useState(0);
  const [notice, say] = useState(''),
    [proof, preview] = useState<{ url: string; digest: string; candidate: boolean }>();
  const [attest, check] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (proof) return () => URL.revokeObjectURL(proof.url);
  }, [proof]);
  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(url, { cache: 'no-store', signal: ac.signal });
        const data = await res.json();
        if (ac.signal.aborted) return;
        if (!res.ok || data.kitRevision !== kit.revision) {
          say(data.message || '商品已更新，请刷新品牌资产包。');
          return;
        }
        show(data);
      } catch {
        if (!ac.signal.aborted) say('读取实拍资料失败，请重试。');
      }
    })();
    return () => ac.abort();
  }, [url, tick, kit.revision]);
  const photo = state?.photos.find((p) => p.ref === pick);
  const board = state?.boards.find((b) => b.shot === shot);
  const view = state?.views[angle];
  function reset() {
    preview(undefined);
    check(false);
  }
  function refresh(msg = '') {
    show(undefined);
    reset();
    choose('');
    say(msg);
    reload((v) => v + 1);
  }
  async function act(action: 'inspect' | 'preview' | 'approve' | 'remove' | 'assign' | 'clear' | 'download') {
    if (!state || busy || active.current) return;
    const ac = new AbortController();
    active.current = ac;
    setBusy(true);
    say('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          kitId: kit.id,
          kitRevision: kit.revision,
          revision: state.revision,
          angle,
          board: board && { shot: board.shot, stamp: board.stamp },
          asset: photo && brandLink(photo),
          attest,
          digest: proof?.digest,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        refresh(err.message || '请重新核对。');
        return;
      }
      if (action === 'preview' || action === 'inspect' || action === 'download') {
        const digest = res.headers.get('X-Source-Digest');
        if (
          !digest ||
          res.headers.get('content-type') !== 'image/png' ||
          (action !== 'preview' && digest !== view?.digest)
        )
          throw new Error();
        const blob = await res.blob();
        if (ac.signal.aborted) return;
        const object = URL.createObjectURL(blob);
        if (action === 'download') {
          const a = document.createElement('a');
          a.href = object;
          a.download =
            'shot-' +
            shot +
            '-' +
            angle +
            '-' +
            kit.id.slice(0, 8) +
            '-v' +
            kit.revision +
            '-' +
            digest.slice(0, 8) +
            '.png';
          a.click();
          setTimeout(() => URL.revokeObjectURL(object), 30000);
          say('本镜参考已核对，已请求下载。');
        } else {
          check(false);
          preview({ url: object, digest, candidate: action === 'preview' });
        }
        return;
      }
      refresh(
        {
          approve: '已批准实拍，需为该角度重新选镜。',
          remove: '已撤下实拍并清除相关选用。',
          assign: '已为第 ' + shot + ' 镜选用' + viewLabels[angle] + '实拍。',
          clear: '已清除此镜选用。',
        }[action],
      );
    } catch {
      refresh('请求结果未确认，请核对最新记录。');
    } finally {
      active.current = null;
      setBusy(false);
    }
  }
  return (
    <div className="min-w-0 space-y-2 break-words rounded-xl border border-white/10 p-3 leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b>
          {kit.brand} · {kit.product} · 第 {kit.revision} 版
        </b>
        <button type="button" className={btn} disabled={busy} onClick={() => refresh()}>
          重新核对
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {state && (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-1.5">
            {angles.map((k) => (
              <button
                key={k}
                className={btn + ' text-left aria-pressed:border-teal-400 aria-pressed:bg-teal-600/20'}
                type="button"
                aria-pressed={angle === k}
                onClick={() => {
                  select(k);
                  reset();
                  choose('');
                  say('');
                }}
              >
                {viewLabels[k]} · {state.views[k]?.current ? '已批准' : state.views[k] ? '待核对' : '缺图'}
              </button>
            ))}
          </div>
          {!view?.current ? (
            <p>{viewLabels[angle]}缺少可用实拍，请补图。不会用其他角度代替。</p>
          ) : (
            <button className={btn} type="button" onClick={() => act('inspect')}>
              查看已批{viewLabels[angle]}图
            </button>
          )}
          {proof && (
            <figure className="space-y-1">
              <img
                className="mx-auto max-h-44 max-w-full rounded-md object-contain"
                src={proof.url}
                alt={viewLabels[angle] + (proof.candidate ? '候选实拍' : '已批实拍')}
              />
              <figcaption>
                {proof.candidate ? '待核对' : '已批准'} · {proof.digest.slice(0, 12)}
              </figcaption>
            </figure>
          )}
          {state.canApprove && (
            <details className="space-y-2 rounded-md border border-white/10 p-2">
              <summary className="cursor-pointer">核对或撤下{viewLabels[angle]}图</summary>
              <p>从设备添加「商品实拍」并登记商业授权。批准新图或撤下原图会清除使用该角度的镜头选择。</p>
              <label>
                实拍文件
                <select
                  className={field}
                  value={pick}
                  onChange={(e) => {
                    choose(e.target.value);
                    reset();
                    say('');
                  }}
                >
                  <option value="">选择本款实拍</option>
                  {state.photos.map((p) => (
                    <option key={p.ref} value={p.ref}>
                      {p.name} · {p.ref.slice(0, 6)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btn} disabled={!photo} onClick={() => act('preview')}>
                  预览候选
                </button>
                {view && (
                  <button type="button" className={btn} onClick={() => act('remove')}>
                    撤下{viewLabels[angle]}图
                  </button>
                )}
              </div>
              {proof?.candidate && (
                <>
                  <label className="block">
                    <input type="checkbox" checked={attest} onChange={(e) => check(e.target.checked)} />{' '}
                    我已核对这是本款商品的{viewLabels[angle]}实拍，未使用生成图。
                  </label>
                  <button
                    type="button"
                    className={btn}
                    disabled={
                      !attest ||
                      !photo ||
                      (proof.digest === view?.digest && view.current && view.asset.ref === photo.ref)
                    }
                    onClick={() => act('approve')}
                  >
                    批准{viewLabels[angle]}图
                  </button>
                </>
              )}
            </details>
          )}
          {state.boards.length ? (
            <>
              <label className="block">
                目标分镜
                <select
                  className={field}
                  value={shot}
                  onChange={(e) => {
                    setShot(Number(e.target.value));
                    say('');
                  }}
                >
                  <option value={0}>选择分镜</option>
                  {state.boards.map((b) => (
                    <option key={b.shot} value={b.shot}>
                      第 {b.shot} 镜 · {b.angle ? viewLabels[b.angle] : b.expired ? '需重新选图' : '未选'}
                    </option>
                  ))}
                </select>
              </label>
              {board && (
                <div className="flex flex-wrap gap-2">
                  {board.angle === angle ? (
                    <button type="button" className={btn} onClick={() => act('download')}>
                      下载本镜{viewLabels[angle]}参考
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={btn}
                      disabled={!view?.current || proof?.candidate}
                      onClick={() => act('assign')}
                    >
                      第 {shot} 镜{board.angle ? '改用' : '选用'}
                      {viewLabels[angle]}图
                    </button>
                  )}
                  {(board.angle || board.expired) && (
                    <button type="button" className={btn} onClick={() => act('clear')}>
                      清除此镜选用
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <p>有分镜后即可逐镜选用已批准的图片。</p>
          )}
          <p className="opacity-80">实拍由制片人核对。只保存选图并提供 PNG 参考，不会改写分镜或触发生成。</p>
        </fieldset>
      )}
    </div>
  );
}
