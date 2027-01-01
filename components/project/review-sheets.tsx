'use client';

import { useState } from 'react';

export function ReviewSheets({ project }: { project: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function download() {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/projects/' + encodeURIComponent(project) + '/review-sheets', {
        cache: 'no-store',
      });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html') ||
          !response.headers.get('content-disposition')?.startsWith('attachment')) {
        setMessage(response.status === 413 ? '审片页过大，请分项目导出。' :
          response.status === 409 ? '导出期间剧本、分镜或授权已变更，请刷新后重新导出。' :
          response.status === 403 ? '当前没有导出权限，请刷新项目或联系制片人。' :
          response.status === 404 ? '暂无镜头可导出。' : '导出失败，请检查登录状态和项目权限。');
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'storyboard.html';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setMessage('打开下载的网页，可离线查看或打印为 A4 纵向 PDF。');
    } catch {
      setMessage('下载中断，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }
  return <div className="cinema-card-hi mb-3 flex flex-wrap items-center gap-3 p-3 text-xs">
    <button type="button" disabled={busy} onClick={download} className="rounded border px-3 py-2">
      {busy ? '正在整理镜头…' : '导出连续故事板'}
    </button>
    <span>供内部审片。仅嵌入已登记且可内部使用的本地分镜图，分享前请核对对白和画面。</span>
    <span role="status">{message}</span>
  </div>;
}
