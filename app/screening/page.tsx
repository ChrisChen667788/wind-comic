'use client';
import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useEffect, useRef, useState } from 'react';
import type { Screening } from '@/lib/screening';
import { ScreeningView } from '@/components/project/ScreeningView';
export default function ScreeningPage() {
  const uiText = useWorkbenchText();
  const secret = useRef('');
  const [data, setData] = useState<Screening>();
  const [message, setMessage] = useState('正在核对审片邀请…');
  useEffect(() => {
    let stopped = false;
    secret.current ||= location.hash.slice(1);
    history.replaceState(history.state, '', location.pathname);
    let timer: ReturnType<typeof setTimeout>;
    const close = () => {
      setData(undefined);
      setMessage('邀请已到期或不可用，请联系制片人。');
    };
    const open = async () => {
      try {
        const res = await fetch('/api/screening', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: secret.current }),
          cache: 'no-store',
          credentials: 'omit',
        });
        if (!res.ok) throw Error();
        const next: Screening = await res.json();
        if (stopped) return;
        const left = Date.parse(next.expires) - Date.now();
        if (!(left > 0)) return close();
        setData(next);
        timer = setTimeout(close, left);
      } catch {
        if (!stopped) close();
      }
    };
    void open();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  return (
    <main className="min-h-screen bg-neutral-950 px-4 py-10 text-white">
      <div className="mx-auto max-w-2xl space-y-5">
        <h1 className="text-xs tracking-widest text-amber-300">{uiText("WIND COMIC · 邀请审片")}</h1>
        {data ? <ScreeningView screening={data} /> : <p role="status">{message}</p>}
      </div>
    </main>
  );
}
