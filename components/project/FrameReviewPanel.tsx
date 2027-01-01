'use client';
import { useState, type ComponentType } from 'react';
import { getToken } from '@/lib/auth';
import type { FrameReview } from '@/lib/frame-review';
import type { FrameNote, FrameRegion, PinnedFrame } from '@/lib/frame-note';

const button = 'rounded border border-white/20 px-2 py-1.5 hover:bg-white/10 disabled:opacity-50';
const stateNames = { open: '未退回', returned: '待修改', submitted: '待复审', accepted: '复审通过' };
export function FrameReviewPanel({
  projectId,
  note,
  Snapshot,
}: {
  projectId: string;
  note: FrameNote;
  Snapshot: ComponentType<{ frame: PinnedFrame; area: FrameRegion }>;
}) {
  const [review, setReview] = useState<FrameReview>();
  const [person, setPerson] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function update(action?: 'return' | 'submit' | 'approve') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const token = getToken();
      const response = await fetch(
        '/api/projects/' +
          encodeURIComponent(projectId) +
          '/frame-reviews' +
          (action ? '' : '?note=' + encodeURIComponent(note.id)),
        {
          method: action ? 'PATCH' : 'GET',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          body: action
            ? JSON.stringify({ note: note.id, revision: review?.revision, action, assignee: person, reason })
            : undefined,
        },
      );
      const body = await response.json();
      if (!response.ok) throw Error(body.message || '无法读取复审记录。');
      setReview(body);
      if (action) {
        setPerson('');
        setReason('');
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '复审操作失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <div className={review?.candidate ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : ''}>
        <div>
          {review?.candidate && <h4>原批注画面</h4>}
          <Snapshot frame={note.frame} area={note.area} />
        </div>
        {review?.candidate && (
          <div>
            <h4>{review.state === 'accepted' ? '已确认的新画面' : '提交复审的画面'}</h4>
            <Snapshot frame={review.candidate} area={note.area} />
          </div>
        )}
      </div>
      {review?.candidate?.version === note.frame.version && (
        <p className="text-xs text-white/65">视频内容已更新，素材版本号未变。</p>
      )}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && !review) void update();
        }}
      >
        <summary className="cursor-pointer py-2 text-amber-200">
          退回与复审{review ? ' · ' + stateNames[review.state] : ''}
        </summary>
        <fieldset disabled={busy} className="min-w-0 space-y-2">
          {review?.reason && (
            <p className="break-words">
              处理人 {review.assignee} · 退回原因 {review.reason}
            </p>
          )}
          {review?.mayReturn && (
            <details open={review.state === 'open'} className="space-y-2">
              <summary className="cursor-pointer text-white/75">
                {review.state === 'open' ? '指定处理人与退回原因' : '要重新退回？修改原因和处理人'}
              </summary>
              <select
                className="w-full rounded bg-neutral-800 p-2"
                aria-label="指定处理人"
                value={person}
                onChange={(e) => setPerson(e.target.value)}
              >
                <option value="">请选择处理人</option>
                {review.choices.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
              <textarea
                className="w-full rounded border border-white/20 bg-black/40 p-2"
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-label="退回原因"
                placeholder="说明还需修改的地方"
              />
              <button
                className={button}
                type="button"
                disabled={!person || !reason.trim()}
                onClick={() => update('return')}
              >
                {review.state === 'open' ? '指派并退回' : '重新指派并退回'}
              </button>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            {review?.maySubmit && (
              <button type="button" className={button} onClick={() => update('submit')}>
                提交原镜头的新画面
              </button>
            )}
            {review?.mayApprove && (
              <button type="button" className={button} onClick={() => update('approve')}>
                确认画面已修复
              </button>
            )}
            <button type="button" className={button} onClick={() => update()}>
              刷新复审状态
            </button>
          </div>
          <p role="status" className="text-amber-300">
            {busy ? '正在核对…' : message}
          </p>
        </fieldset>
      </details>
    </div>
  );
}
