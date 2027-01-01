'use client';
import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogDescription,
  DialogHeader,
} from '@/components/ui/dialog';
import { imageRoles } from '@/lib/product-protection';
import { ProductProtection } from './product-protection';
import { ClientVersions } from './client-versions';
import { ProductViews } from './product-views';
import { ProductionSources } from './production-sources';
import { LayerBatch } from './layer-batch';
import { ProductFacts } from './product-facts';
import { AssetRightsDialog } from './asset-rights-dialog';
import {
  brandLink,
  brandIssues,
  checkBrandLink,
  type BrandKit,
  type BrandReport,
  type BrandSelection,
} from '@/lib/brand-kits';
import { stateLabels, useLabels, type RightsRow } from '@/lib/asset-rights';

export type BrandChoice = BrandSelection & { project: string; label: string };
const caption = (kit: BrandKit) => [kit.client, kit.brand, kit.product].join(' · ');
const field =
  'mt-1 block w-full min-w-0 rounded-md border border-white/20 bg-[var(--cinema-surface-2)] p-2 text-sm text-[var(--cinema-text)]';
const button = 'rounded-md border border-white/20 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-50';
const name = (row: RightsRow) => row.name + ' · ' + row.ref.slice(0, 6) + ' · ' + stateLabels[row.state];
type Props = {
  projectId: string;
  choice?: BrandChoice;
  choose: (option?: BrandChoice) => void;
  disabled?: boolean;
};
export function BrandKitPanel({ projectId, choice, choose, disabled }: Props) {
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/brand-kits';
  const [open, setOpen] = useState(false),
    [rights, setRights] = useState(false);
  const [target, setTarget] = useState('');
  const [epoch, reload] = useState(0);
  const [report, setReport] = useState<BrandReport>();
  const [busy, setBusy] = useState(false),
    [message, say] = useState('');
  useEffect(() => {
    if (!open || rights) return;
    let live = true;
    const controller = new AbortController();
    void fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const value = await res.json();
        if (!res.ok) throw new Error(value.message);
        if (live) setReport(value);
      })
      .catch(() => {
        if (live) say('读取品牌资料失败，请刷新重试。');
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [open, endpoint, epoch, rights]);
  function refresh(id = target, notice = '') {
    setReport(undefined);
    setTarget(id);
    say(notice);
    reload((i) => i + 1);
  }
  const current = report?.kits.find((k) => k.id === target);
  const selected = current?.id ?? '';
  const items = report?.rights.rows ?? [];
  const editable = report?.rights.editable;
  async function save(values: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    say('');
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        body: JSON.stringify(values),
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) {
        say(data.message || '保存未确认，请刷新。');
        return;
      }
      refresh(data.id, '已保存。确认预览后再选用。');
    } catch {
      say('保存未确认，请刷新核对。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        className="cinema-chip max-w-full truncate"
        onClick={() => {
          refresh(choice?.id ?? '');
          setOpen(true);
        }}
      >
        {choice ? '片尾 · ' + choice.label : '品牌资产包'}
      </button>
      {open && !rights && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!busy) setOpen(v);
          }}
        >
          <DialogContent className="grid grid-cols-1 max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-lg gap-2 overflow-y-auto p-4 text-sm text-[var(--cinema-text)]">
            <DialogHeader>
              <DialogTitle>品牌资产包</DialogTitle>
              <DialogDescription>
                片尾使用品牌名、商品名和主色。商标和字体凭据仅用于核对授权。
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy} onClick={() => refresh()}>
                刷新资料
              </button>
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => {
                  refresh();
                  setRights(true);
                }}
              >
                核对素材授权
              </button>
              {choice && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    choose();
                    setOpen(false);
                  }}
                >
                  取消选用
                </button>
              )}
            </div>
            {message && (
              <div role="status" className="break-words text-amber-300">
                {message}
              </div>
            )}
            {!report && !message && <div role="status">核对商业使用授权…</div>}
            {report && (
              <>
                {editable && (
                  <details className="min-w-0 text-xs">
                    <summary className="cursor-pointer">从设备添加项目图片</summary>
                    <form
                      className="mt-2 grid min-w-0 grid-cols-1 gap-2"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (busy) return;
                        const values = new FormData(e.currentTarget);
                        const file = values.get('image');
                        if (!(file instanceof File) || !file.size) return;
                        if (file.size > 24 * 1024 ** 2) {
                          say('单张图片最大 24 MiB。');
                          return;
                        }
                        setBusy(true);
                        say('');
                        try {
                          const res = await fetch(
                            '/api/projects/' +
                              encodeURIComponent(projectId) +
                              '/product-images?role=' +
                              values.get('role'),
                            { method: 'POST', headers: { 'Content-Type': file.type }, body: file },
                          );
                          const value = await res.json();
                          if (!res.ok) {
                            say(value.message || '添加图片失败。');
                            return;
                          }
                          refresh(target, value.message);
                        } catch {
                          say('添加结果未确认，请刷新核对。');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <p>
                        图片将保存到项目服务器并对项目成员可见。去掉文件名与元数据，保留图中可见内容。请先遮盖隐私信息，保存当前编辑后再添加。
                      </p>
                      <label>
                        图片用途
                        <select name="role" className={field}>
                          {Object.entries(imageRoles).map(([key, v]) => (
                            <option key={key} value={key}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        选择图片
                        <input
                          name="image"
                          className={field}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          required
                        />
                      </label>
                      <button className={button} type="submit" disabled={busy}>
                        保存到本项目
                      </button>
                    </form>
                  </details>
                )}
                <label className="min-w-0">
                  选择商品
                  <select
                    className={field}
                    disabled={busy}
                    value={selected}
                    onChange={(e) => {
                      setTarget(e.target.value);
                      say('');
                    }}
                  >
                    <option value="">{editable ? '新建品牌资产包' : '请选择已有记录'}</option>
                    {report.kits.map((k) => (
                      <option key={k.id} value={k.id}>
                        {caption(k)} · 第 {k.revision} 版{!k.ready ? ' · 待核对' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {editable || current ? (
                  <BrandEditor
                    key={selected}
                    kit={current}
                    rows={items}
                    editable={!!editable}
                    busy={busy}
                    save={save}
                    apply={(kit) => {
                      choose({
                        project: projectId,
                        id: kit.id,
                        revision: kit.revision,
                        label: caption(kit),
                      });
                      setOpen(false);
                    }}
                  />
                ) : (
                  <p>只读成员可查看已保存的品牌资料。</p>
                )}
                {editable && current && (
                  <ProductProtection
                    key={'protection-' + current.id + '-' + current.revision}
                    projectId={projectId}
                    kit={current}
                    assets={items}
                  />
                )}
                {editable && current && (
                  <ProductViews
                    key={'views-' + projectId + '-' + current.id + '-' + current.revision}
                    projectId={projectId}
                    kit={current}
                  />
                )}
                {editable && current && (
                  <ClientVersions
                    key={'versions-' + projectId + '-' + current.id + '-' + current.revision}
                    projectId={projectId}
                    kit={current}
                  />
                )}
                {editable && current && (
                  <LayerBatch
                    key={'layers-' + projectId + '-' + current.id + '-' + current.revision}
                    projectId={projectId}
                    kit={current}
                  />
                )}
                {editable && current && (
                  <ProductionSources
                    key={'sources-' + projectId + '-' + current.id + '-' + current.revision}
                    projectId={projectId}
                    kit={current}
                  />
                )}
                {current && (
                  <ProductFacts
                    key={'facts-' + current.id + '-' + current.revision}
                    projectId={projectId}
                    kit={current}
                    assets={items}
                  />
                )}
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
      {rights && <AssetRightsDialog projectId={projectId} close={() => setRights(false)} />}
    </>
  );
}
function BrandEditor({
  kit,
  rows,
  editable,
  busy,
  save,
  apply,
}: {
  kit?: BrandKit;
  rows: RightsRow[];
  editable: boolean;
  busy: boolean;
  save: (data: Record<string, unknown>) => void;
  apply: (k: BrandKit) => void;
}) {
  const find = (id: string) => rows.find((r) => r.ref === id);
  function initial(role: 'mark' | 'license') {
    if (!kit) return '';
    const link = kit[role],
      row = find(link.ref);
    return row?.fingerprint === link.fingerprint && row.revision === link.revision ? link.ref : '';
  }
  const [mark, setMark] = useState(() => initial('mark')),
    [license, setLicense] = useState(() => initial('license'));
  const [color, setColor] = useState(kit?.color ?? '#2D7469');
  const [dirty, setDirty] = useState(false);
  const first = find(mark),
    second = find(license);
  const valid = first && second && first.ref !== second.ref;
  function linkField(role: 'mark' | 'license', title: string, ref: string, set: (s: string) => void) {
    const saved = kit?.[role],
      original = saved && find(saved.ref),
      row = find(ref);
    return (
      <div className="min-w-0">
        <label>
          {title}
          <select
            className={field}
            value={ref}
            onChange={(e) => set(e.target.value)}
            disabled={!editable || busy}
          >
            <option value="">选择当前项目的素材</option>
            {rows.map((r) => (
              <option key={r.ref} value={r.ref}>
                {name(r)}
              </option>
            ))}
          </select>
        </label>
        {saved && checkBrandLink(saved, original) !== 'ok' && (
          <p className="mt-1 break-words text-xs text-amber-300">
            已存版本 · {brandIssues[checkBrandLink(saved, original)]} · {saved.ref.slice(0, 6)}
          </p>
        )}
        {row && (
          <p className="mt-1 break-words text-xs text-[var(--cinema-text-2)]">
            {row.scope ? useLabels[row.scope] : '请先登记商业用途'}
            {row.expires ? ' · 截止 ' + row.expires : row.scope ? ' · 未设截止日' : ''}
          </p>
        )}
      </div>
    );
  }
  return (
    <form
      className="grid min-w-0 gap-2"
      onChange={() => setDirty(true)}
      onSubmit={(e) => {
        e.preventDefault();
        if (!editable || !valid || busy) return;
        const fields = new FormData(e.currentTarget);
        save({
          ...Object.fromEntries(fields.entries()),
          ...(kit ? { client: kit.client, brand: kit.brand, product: kit.product } : {}),
          id: kit?.id,
          revision: kit?.revision ?? 0,
          color,
          mark: brandLink(first),
          license: brandLink(second),
        });
      }}
    >
      {kit && (
        <div className="rounded-lg bg-neutral-950 p-3 text-center" aria-label="已保存的片尾示意">
          <strong className="break-all text-lg text-white">{kit.brand}</strong>
          <div className="mx-auto my-2 h-1 w-12" style={{ backgroundColor: kit.color }} />
          <span className="break-all text-neutral-200">{kit.product}</span>
        </div>
      )}
      <div className={kit ? 'min-w-0' : 'grid min-w-0 gap-2 sm:grid-cols-2'}>
        {(
          [
            ['client', '客户'],
            ['brand', '品牌'],
            ['product', '适用商品'],
            ['font', '字体名称'],
          ] as const
        )
          .filter(([k]) => !kit || k === 'font')
          .map(([k, title]) => (
            <label className="min-w-0" key={k}>
              {title}
              <input
                name={k}
                className={field}
                maxLength={64}
                required
                defaultValue={kit?.[k] || ''}
                readOnly={!editable}
                disabled={busy}
              />
            </label>
          ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          主色
          <input
            type="color"
            value={/^#[a-f0-9]{6}$/i.test(color) ? color : '#000000'}
            disabled={!editable || busy}
            onChange={(e) => setColor(e.target.value.toUpperCase())}
          />
        </label>
        <input
          className={field + ' max-w-36'}
          aria-label="主色色号"
          required
          pattern="#[0-9a-fA-F]{6}"
          maxLength={7}
          value={color}
          onChange={(e) => setColor(e.target.value.toUpperCase())}
          readOnly={!editable}
          disabled={busy}
        />
      </div>
      {linkField('mark', '商标原件', mark, setMark)}
      {linkField('license', '字体授权凭据', license, setLicense)}
      {rows.length < 2 && <p>请先在项目中准备商标和字体授权凭据两份素材。</p>}
      {mark && mark === license && <p role="alert">商标和字体凭据需分别选择。</p>}
      <div className="flex flex-wrap gap-2">
        {editable && (
          <button className={button} disabled={busy || !valid || !dirty} type="submit">
            保存资产包
          </button>
        )}
        {editable && kit && (
          <button
            className={button + ' bg-teal-900 text-white'}
            type="button"
            disabled={busy || dirty || !kit.ready}
            onClick={() => apply(kit)}
          >
            选为本次片尾
          </button>
        )}
      </div>
      <p className="text-xs text-[var(--cinema-text-2)]">
        {!editable
          ? '只读模式'
          : dirty
            ? '请先保存，再核对片尾。刷新或切换商品会放弃未保存内容。'
            : kit && !kit.ready
              ? '两份素材均需有有效商业授权。原件或登记变动后请重新选择并保存。'
              : '选用不会发起生成。开始包装时再次核对授权。'}
      </p>
    </form>
  );
}
