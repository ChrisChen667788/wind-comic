'use client';
import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import {
  rightsUses,
  useLabels,
  stateLabels,
  type RightsReport,
  type RightsRow,
  type RightsUse,
} from '@/lib/asset-rights';

const kind: Record<string, string> = {
  library: '资产库',
  character: '角色',
  scene: '场景',
  prop: '道具',
  storyboard: '分镜',
  final_video: '成片',
  audio: '音频',
  video: '视频',
  music: '音乐',
  voice: '配音',
  cover: '封面',
};
const control = 'block mt-1 w-full min-w-0 rounded bg-zinc-800 px-2 py-2 text-sm text-white';
const button = 'rounded border border-white/20 px-3 py-2 disabled:opacity-40';
const label = (r: RightsRow) =>
  [r.shot ? '第 ' + r.shot + ' 镜' : '', kind[r.kind] || '附件', r.name, '文件 ' + r.slot]
    .filter(Boolean)
    .join(' · ');
const choices = rightsUses.map((value) => (
  <option key={value} value={value}>
    {useLabels[value]}
  </option>
));

function Edit({ row, busy, save }: { row: RightsRow; busy: boolean; save: (body: unknown) => void }) {
  const changed = row.state === 'changed';
  const [source, setSource] = useState(changed ? '' : row.source || '');
  const [scope, setScope] = useState<RightsUse>(changed ? 'internal' : row.scope || 'internal');
  const [expires, setExpires] = useState(changed ? '' : row.expires || '');
  return (
    <form
      className="min-w-0 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save({
          ref: row.ref,
          fingerprint: row.fingerprint,
          revision: row.revision,
          source: source.trim(),
          scope,
          expires,
        });
      }}
    >
      {changed && <p className="text-amber-300">原记录仅适用于替换前的素材，请重新登记。</p>}
      <label className="block">
        来源名称
        <input
          className={control}
          placeholder="例如，工作室自摄"
          maxLength={120}
          required
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block min-w-0">
          授权用途
          <select className={control} value={scope} onChange={(e) => setScope(e.target.value as RightsUse)}>
            {choices}
          </select>
        </label>
        <label className="block min-w-0">
          到期日
          <input
            className={control}
            type="date"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </label>
      </div>
      <p className="text-xs opacity-80">
        日期按 UTC 计算，含到期当天。留空表示长期有效。来源请勿填写链接、凭证或联系方式。
      </p>
      <button type="submit" className={button} disabled={busy || !source.trim()}>
        保存登记
      </button>
    </form>
  );
}

export function AssetRightsDialog({
  projectId,
  close,
  download,
}: {
  projectId: string;
  close: () => void;
  download?: (purpose: RightsUse) => void;
}) {
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/asset-rights';
  const [purpose, setPurpose] = useState<RightsUse>('public');
  const [report, setReport] = useState<RightsReport>();
  const [selected, setSelected] = useState('');
  const [filter, setFilter] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const [epoch, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    setReport(undefined);
    void (async () => {
      try {
        const res = await fetch(endpoint + '?purpose=' + purpose, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const body = await res.json();
        if (!res.ok || !Array.isArray(body.rows) || body.purpose !== purpose) throw Error();
        if (!controller.signal.aborted) setReport(body);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [endpoint, purpose, epoch]);
  async function save(body: unknown) {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setMessage((await response.json()).message || '请检查登记内容。');
        if (response.status === 409) {
          setReport(undefined);
          refresh((n) => n + 1);
        }
        return;
      }
      setMessage('已保存，已按导出用途重新核对。');
      setReport(undefined);
      refresh((n) => n + 1);
    } catch {
      setMessage('保存结果未确认，请刷新核对。');
    } finally {
      setBusy(false);
    }
  }
  const rows =
    report?.rows.filter(
      (r) =>
        (!pendingOnly || r.state !== 'ok') && label(r).toLowerCase().includes(filter.trim().toLowerCase()),
    ) || [];
  const row = rows.find((r) => r.ref === selected) ?? rows[0];
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto p-5 text-sm text-neutral-100">
        <DialogHeader>
          <DialogTitle>导出前核对素材授权</DialogTitle>
          <DialogDescription>
            逐项查看项目媒体和关联的资产库素材。登记只在本项目保存，交接包不含来源备注。
          </DialogDescription>
        </DialogHeader>
        <label className="block">
          本次用途
          <select
            className={control}
            value={purpose}
            disabled={busy}
            onChange={(e) => {
              setMessage('');
              setReport(undefined);
              setPurpose(e.target.value as RightsUse);
            }}
          >
            {choices}
          </select>
        </label>
        {failed ? (
          <p role="alert">
            未完成核对。
            <button className={button} onClick={() => refresh((n) => n + 1)}>
              重试
            </button>
          </p>
        ) : !report ? (
          <p>核对中…</p>
        ) : (
          <>
            <div className="flex flex-wrap justify-between gap-2">
              <p className={report.pending ? 'text-amber-200' : 'text-emerald-200'}>
                共 {report.rows.length} 项 · 待核 {report.pending} 项
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={pendingOnly}
                  onChange={(e) => setPendingOnly(e.target.checked)}
                />{' '}
                仅看待核
              </label>
            </div>
            {report.rows.length > 0 && (
              <div className="min-w-0">
                <input
                  type="search"
                  className={control}
                  aria-label="查找素材"
                  placeholder="按名称、镜号或类型查找"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                {row ? (
                  <select
                    className={control}
                    aria-label="关联素材"
                    value={row.ref}
                    onChange={(e) => {
                      setSelected(e.target.value);
                      setMessage('');
                    }}
                  >
                    {rows.map((r) => (
                      <option key={r.ref} value={r.ref}>
                        {stateLabels[r.state]} · {label(r)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p>没有符合条件的素材。</p>
                )}
              </div>
            )}
            {row && (
              <div className="min-w-0 space-y-2">
                <p className="break-words">
                  {label(row)} · {stateLabels[row.state]}
                </p>
                {report.editable ? (
                  <Edit key={row.ref + row.revision} row={row} busy={busy} save={save} />
                ) : (
                  <p>
                    只读 · {row.scope ? useLabels[row.scope] : '未登记'} {row.expires}
                  </p>
                )}
              </div>
            )}
            {download && (
              <div className="space-y-2 border-t border-white/10 pt-3">
                {report.pending > 0 && <p>请先补齐授权。内部审片可保留待核提示继续下载。</p>}
                <button
                  className={button}
                  disabled={busy || (purpose !== 'internal' && report.pending > 0)}
                  onClick={() => download(purpose)}
                >
                  {purpose === 'internal' ? '下载审片稿' : '继续导出'}
                </button>
              </div>
            )}
          </>
        )}
        <p role="status">{message}</p>
      </DialogContent>
    </Dialog>
  );
}
