'use client';
import { useEffect, useState } from 'react';
import { getToken } from '@/lib/auth';
import { polishDraftKey } from '@/lib/polish-draft';
import { useActiveGenerationStore } from '@/lib/store';

export function forgetProjectSession(account: string, project: string) {
  // Only erase this account's session copies. Shared machines may contain another user's drafts.
  try {
    sessionStorage.removeItem(polishDraftKey(account, project));
    const prefix = 'wind.stage.camera.v1.' + JSON.stringify([account, project]).slice(0, -1) + ',';
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch {
    /* storage may be disabled */
  }
  const jobs = useActiveGenerationStore.getState();
  if (jobs.current?.projectId === project) jobs.finish();
}

export function useProjectAccess(project: string, account?: string) {
  const key = JSON.stringify([project, account]);
  const [blocked, deny] = useState('');
  useEffect(() => {
    if (!account || !project) return;
    let stopped = false;
    const controller = new AbortController();
    let pending = false;
    async function verify() {
      if (stopped || pending || !account) return;
      const token = getToken();
      if (!token) return;
      pending = true;
      try {
        const res = await fetch('/api/projects/' + encodeURIComponent(project) + '/offboarding', {
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + token },
          signal: controller.signal,
        });
        if (stopped || token !== getToken() || res.status !== 403) return;
        const data = await res.json();
        if (stopped || token !== getToken() || data.account !== account || data.seat !== null) return;
        stopped = true;
        forgetProjectSession(account, project);
        deny(key);
      } catch {
        /* A network interruption must never erase a draft. */
      } finally {
        pending = false;
      }
    }
    const check = () => {
      void verify();
    };
    check();
    const timer = setInterval(check, 15000);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('online', check);
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('online', check);
    };
  }, [project, account, key]);
  return blocked === key;
}
