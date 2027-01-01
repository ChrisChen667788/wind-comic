'use client';
import { useState } from 'react';
import { getToken } from '@/lib/auth';
interface Impact {
  revision: string;
  invitations: number;
  publicLink: number;
  screenings: number;
}
export function OffboardMember({
  projectId,
  member,
  name,
  onDone,
}: {
  projectId: string;
  member: string;
  name: string;
  onDone: () => void;
}) {
  const [impact, show] = useState<Impact>();
  const [busy, wait] = useState(false);
  const [message, notify] = useState('');
  const [consent, allow] = useState(false);
  async function act(apply = false) {
    if (busy || (apply && (!consent || !impact))) return;
    wait(true);
    notify('');
    allow(false);
    try {
      const token = getToken();
      const res = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/offboarding', {
        method: apply ? 'PATCH' : 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(apply ? { member, revision: impact?.revision, revokeLinks: true } : { member }),
      });
      const data = await res.json();
      if (!res.ok) {
        show(undefined);
        notify(data.message || '未确认，请刷新成员列表。');
        return;
      }
      if (apply && data.removed) {
        show(undefined);
        onDone();
        return;
      }
      if (!apply && data.revision) {
        show(data);
        return;
      }
      throw Error();
    } catch {
      show(undefined);
      notify('未确认，请重新读取成员列表。');
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="text-xs underline underline-offset-4"
        disabled={busy}
        onClick={() => act()}
      >
        离组预览
      </button>
      {message && (
        <p role="alert" className="basis-full text-xs text-amber-300">
          {message}
        </p>
      )}
      {impact && (
        <fieldset
          disabled={busy}
          className="min-w-0 basis-full space-y-2 rounded-lg border border-amber-200/25 p-3 text-xs leading-5"
        >
          <p className="break-words">将移除 {name} 的本项目权限。已有评论、审批和任务记录保留。</p>
          <p className="text-amber-200">
            本项目所有人共用的链接都会失效。协作邀请 {impact.invitations} 条，整片分享 {impact.publicLink}{' '}
            条，已发审片 {impact.screenings} 条。
          </p>
          <p>其他已加入成员保留权限。已加载的预览、下载的文件及已发给模型的任务无法收回。</p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={consent}
              onChange={(e) => allow(e.target.checked)}
            />
            确认移除并收回上述全部链接
          </label>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!consent}
              className="text-red-300 disabled:opacity-40"
              onClick={() => act(true)}
            >
              确认离组
            </button>
            <button
              type="button"
              onClick={() => {
                show(undefined);
                allow(false);
              }}
            >
              取消
            </button>
          </div>
        </fieldset>
      )}
    </>
  );
}
