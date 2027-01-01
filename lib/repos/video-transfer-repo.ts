import { createHash, randomUUID } from 'node:crypto';
import { getDbDriver } from '../db-driver';
import { readBodyCapped, MAX_REMOTE_BYTES } from '../asset-storage';
import { safeFetch } from '../ssrf-guard';
import { storagePut } from '../storage';
import { readVideoCost } from '../video-cost-evidence';
import { videoSteps, type VideoTransfer } from '../video-transfer';

type Progress = Pick<VideoTransfer, 'step' | 'at' | 'version'> & { source: string };
type Row = {
  id: string;
  shot_number: number;
  media_urls: string;
  video_transfer: string;
  persistent_url: string | null;
  version: number;
};
const digest = (url: string) => createHash('sha256').update(url).digest('hex');
const columns = 'a.id,a.shot_number,a.media_urls,a.video_transfer,a.persistent_url,a.version';
const now = () => new Date().toISOString();

export function videoTransferStart(url: string) {
  return JSON.stringify({ source: digest(url), step: 'waiting', at: now(), version: randomUUID() });
}
function inspect(row: Row) {
  try {
    const urls = JSON.parse(row.media_urls),
      progress: Progress = JSON.parse(row.video_transfer);
    const url = Array.isArray(urls) ? urls[0] : undefined;
    if (
      typeof url !== 'string' ||
      !/^https?:\/\//.test(url) ||
      digest(url) !== progress.source ||
      !Object.hasOwn(videoSteps, progress.step) ||
      typeof progress.version !== 'string' ||
      !Number.isFinite(Date.parse(progress.at)) ||
      !!row.persistent_url !== (progress.step === 'saved')
    )
      return null;
    const retry =
      progress.step.endsWith('_failed') ||
      (progress.step !== 'saved' && Date.now() - Date.parse(progress.at) > 5 * 60_000);
    return { url, progress, retry };
  } catch {
    return null;
  }
}

export async function videoTransfers(project: string, owner: boolean): Promise<VideoTransfer[]> {
  return (await videoTransferPage(project, owner, 1)).transfers;
}

export async function videoTransferPage(project: string, owner: boolean, page: number) {
  const db = getDbDriver();
  const pageSize = 200;
  const rows = await db.query<Row>(
    `SELECT ${columns} FROM project_assets a WHERE a.project_id=? AND a.type='video' AND a.video_transfer IS NOT NULL ORDER BY a.shot_number,a.id LIMIT ? OFFSET ?`,
    [project, pageSize + 1, (page - 1) * pageSize],
  );
  const moreTransfers = rows.length > pageSize;
  const visible = rows.slice(0, pageSize);
  const shots = [...new Set(visible.map((row) => row.shot_number))];
  if (!shots.length) return { transfers: [], moreTransfers };
  // A URL reused by different runs is ambiguous. Never pick the newest price by shot number.
  const costs = await db.query<{ shot_number: number; result_digest: string; cost_evidence: string }>(
    `SELECT shot_number,result_digest,MIN(cost_evidence) AS cost_evidence FROM project_video_submissions WHERE project_id=? AND status='finished' AND result_digest IS NOT NULL
     AND shot_number IN (${shots.map(() => '?').join(',')})
     GROUP BY shot_number,result_digest HAVING COUNT(*)=1`,
    [project, ...shots],
  );
  const evidence = new Map(
    costs.map((c) => [c.shot_number + '/' + c.result_digest, readVideoCost(c.cost_evidence)]),
  );
  const transfers: VideoTransfer[] = visible.flatMap((row) => {
    const state = inspect(row);
    if (!state) return [];
    const { progress, retry } = state;
    return [
      {
        assetId: row.id,
        shot: row.shot_number,
        step: progress.step,
        at: progress.at,
        version: progress.version,
        canRetry: owner && retry,
        cost: evidence.get(row.shot_number + '/' + progress.source) ?? {
          source: 'unknown' as const,
          cny: null,
        },
      },
    ];
  });
  return { transfers, moreTransfers };
}

async function fetchVideo(url: string) {
  const response = await safeFetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('download');
  }
  const data = await readBodyCapped(response, MAX_REMOTE_BYTES);
  if (!data || data.length < 16) throw Error('empty');
  const type = response.headers.get('content-type')?.split(';')[0] || '';
  if (type.startsWith('image/')) throw Error('image');
  const tag = data.toString('ascii', 4, 8);
  if (tag === 'ftyp' && !/^(avif|avis|heic|mif1|heix|hevc|M4A )$/.test(data.toString('ascii', 8, 12))) {
    return { data, type: 'video/mp4', ext: '.mp4' };
  }
  if (data.readUInt32BE(0) === 0x1a45dfa3 && type === 'video/webm') return { data, type, ext: '.webm' };
  throw Error('unsupported');
}

// Original task output only. No upstream task creation, fallback generation or billing.
export async function transferVideo(
  project: string,
  request: { initial: string } | { assetId: string; version: string; owner: string },
) {
  const db = getDbDriver();
  const manual = 'owner' in request;
  const row = await db.get<Row>(
    `SELECT ${columns} FROM project_assets a JOIN projects p ON p.id=a.project_id
 WHERE a.project_id=? AND a.type='video' AND ${manual ? 'a.id=? AND p.user_id=?' : 'a.video_transfer=?'}`,
    manual ? [project, request.assetId, request.owner] : [project, request.initial],
  );
  if (!row) return 'stale';
  const state = inspect(row);
  if (
    !state ||
    (manual ? !state.retry || state.progress.version !== request.version : state.progress.step !== 'waiting')
  )
    return 'stale';
  const selected = row;
  const source = state.progress.source;
  let expected = row.video_transfer;
  async function change(step: Progress['step'], saved?: string) {
    const next = JSON.stringify({ source, step, at: now(), version: randomUUID() });
    const result = await db.run(
      `UPDATE project_assets SET video_transfer=?${saved ? ', persistent_url=?, updated_at=?' : ''}
    WHERE project_id=? AND id=? AND type='video' AND version=? AND media_urls=? AND video_transfer=? AND persistent_url IS NULL
    ${manual ? 'AND EXISTS (SELECT 1 FROM projects p WHERE p.id=project_assets.project_id AND p.user_id=?)' : ''}`,
      [
        next,
        ...(saved ? [saved, now()] : []),
        project,
        selected.id,
        selected.version,
        selected.media_urls,
        expected,
        ...(manual ? [request.owner] : []),
      ],
    );
    if (result.changes !== 1) return false;
    expected = next;
    return true;
  }
  async function withHeartbeat<T>(step: 'fetching' | 'storing', work: () => Promise<T>) {
    // Wait for any in-flight heartbeat before the final compare-and-set. A newer
    // asset version or another claimant invalidates this worker's receipt.
    let beat: Promise<unknown> | undefined;
    const timer = setInterval(() => {
      if (!beat)
        beat = change(step)
          .catch(() => false)
          .finally(() => {
            beat = undefined;
          });
    }, 15000);
    try {
      return await work();
    } finally {
      clearInterval(timer);
      await beat;
    }
  }
  if (!(await change('fetching'))) return 'stale';
  let file;
  try {
    file = await withHeartbeat('fetching', () => fetchVideo(state.url));
  } catch {
    return (await change('fetch_failed')) ? 'fetch_failed' : 'stale';
  }
  if (!(await change('storing'))) return 'stale';
  try {
    const stored = await withHeartbeat('storing', () => storagePut(file.data, file.type, file.ext));
    if (!stored.url) throw Error('empty storage URL');
    return (await change('saved', stored.url)) ? 'saved' : 'stale';
  } catch {
    return (await change('store_failed')) ? 'store_failed' : 'stale';
  }
}
