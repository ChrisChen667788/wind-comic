import { checkMediaReachable } from './media-reachable';
import { safeFetch } from './ssrf-guard';

// 显式运维检查，不在制作链路中主动探测外站。不输出地址，不触发清理。
export async function probeMediaLink(raw: string): Promise<'ok' | 'missing' | 'unknown' | 'restricted' | 'retry'> {
  if (!/^https?:\/\//i.test(raw)) return checkMediaReachable(raw);
  let url: URL;
  try { url = new URL(raw); } catch { return 'unknown'; }
  if (url.username || url.password || url.protocol !== 'https:') return 'unknown';
  try {
    const res = await safeFetch(url.href, { method: 'HEAD', signal: AbortSignal.timeout(5000) }, { maxRedirects: 0 });
    if (res.ok) return 'ok';
    if ([404, 410].includes(res.status)) return 'missing';
    if ([401, 403].includes(res.status)) return 'restricted';
    if (res.status === 408 || res.status === 429 || res.status >= 500) return 'retry';
    return 'unknown';
  } catch { return 'unknown'; }
}
