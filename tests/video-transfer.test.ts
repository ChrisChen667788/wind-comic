import { it, expect, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { upsertAsset } from '@/lib/repos/asset-repo';
import { transferVideo, videoTransferStart, videoTransfers } from '@/lib/repos/video-transfer-repo';
import { submitVideoOnce } from '@/lib/repos/video-submission-repo';
import { GET, PATCH } from '@/app/api/projects/[id]/video-receipts/route';
import { signToken } from '@/app/api/auth/lib';
const transport = vi.hoisted(() => ({ fetch: vi.fn(), store: vi.fn() }));
vi.mock('@/lib/ssrf-guard', () => ({ safeFetch: transport.fetch }));
vi.mock('@/lib/storage', async (original) => ({
  ...(await original<typeof import('@/lib/storage')>()),
  storagePut: transport.store,
}));
const source = 'https://example.invalid/clip?temporary=fixture';
const cover = 'https://example.invalid/poster.png';
const sample = () =>
  new Response(new Uint8Array(Buffer.from('0000ftypisom0000test')), {
    headers: { 'content-type': 'video/mp4' },
  });
const stored = '/api/serve-file?key=' + 'a'.repeat(32);
beforeEach(() => {
  transport.fetch.mockReset().mockImplementation(sample);
  transport.store.mockReset().mockResolvedValue({ url: stored });
});
async function fixture() {
  const owner = randomUUID(),
    projectId = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','owner','member',?)",
  ).run(owner, owner + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'demo','active',?,?)",
  ).run(projectId, owner, now(), now());
  const generate = vi.fn(async () => ({ provider: 'veo', videoUrl: source, estCostCny: 1.75 }));
  await submitVideoOnce({ projectId, shot: 4, run: randomUUID() }, 'veo', 0, generate);
  const initial = videoTransferStart(source);
  const input = {
    projectId,
    type: 'video',
    name: 'shot',
    shotNumber: 4,
    mediaUrls: [source, cover],
    videoTransfer: initial,
    persistentUrl: null,
  };
  await upsertAsset(input);
  const read = async () => (await videoTransfers(projectId, true))[0];
  const retry = async () => {
    const { assetId, version } = await read();
    return { assetId, version, owner };
  };
  const saved = () =>
    db.prepare('SELECT persistent_url FROM project_assets WHERE project_id=?').pluck().get(projectId);
  return { projectId, owner, initial, input, read, retry, saved, generate };
}
it('recovers only the original video after a failed fetch, never the cover or another generation', async () => {
  const f = await fixture();
  transport.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await transferVideo(f.projectId, { initial: f.initial })).toBe('fetch_failed');
  expect(f.saved()).toBeNull();
  const failed = await f.read();
  expect(failed).toMatchObject({
    step: 'fetch_failed',
    canRetry: true,
    cost: { source: 'estimate', cny: 1.75 },
  });
  expect(JSON.stringify(failed)).not.toMatch(/example|temporary|poster/);
  expect((await videoTransfers(f.projectId, false))[0].canRetry).toBe(false);
  const retry = await f.retry();
  expect(await transferVideo(f.projectId, { ...retry, owner: 'someone-else' })).toBe('stale');
  expect(await transferVideo(f.projectId, retry)).toBe('saved');
  expect(await transferVideo(f.projectId, retry)).toBe('stale');
  expect(transport.fetch.mock.calls.map((c) => c[0])).toEqual([source, source]);
  expect(f.saved()).toBe(stored);
  expect(f.generate).toHaveBeenCalledTimes(1);
  const resume = videoTransferStart(source);
  await upsertAsset({ ...f.input, videoTransfer: resume });
  expect(await transferVideo(f.projectId, { initial: resume })).toBe('stale');
  expect(f.saved()).toBe(stored);
  expect(transport.store).toHaveBeenCalledOnce();
});
it('serializes retries and reports a separate storage failure', async () => {
  const f = await fixture();
  transport.store.mockRejectedValueOnce(Error('disk full'));
  expect(await transferVideo(f.projectId, { initial: f.initial })).toBe('store_failed');
  expect(await f.read()).toMatchObject({ step: 'store_failed', canRetry: true });
  const retry = await f.retry();
  expect(
    (await Promise.all([transferVideo(f.projectId, retry), transferVideo(f.projectId, retry)])).sort(),
  ).toEqual(['saved', 'stale']);
  expect(transport.store).toHaveBeenCalledTimes(2);
});
it('rejects an image returned by the video URL, even at status 200', async () => {
  const f = await fixture();
  transport.fetch.mockResolvedValueOnce(
    new Response('not a video at all', { headers: { 'content-type': 'image/png' } }),
  );
  expect(await transferVideo(f.projectId, { initial: f.initial })).toBe('fetch_failed');
  expect(transport.store).not.toHaveBeenCalled();
});
it('does not overwrite a replacement while an older clip is being retrieved', async () => {
  const f = await fixture();
  transport.fetch.mockImplementationOnce(async () => {
    await upsertAsset({ ...f.input, mediaUrls: [cover], videoTransfer: videoTransferStart(cover) });
    return sample();
  });
  expect(await transferVideo(f.projectId, { initial: f.initial })).toBe('stale');
  expect(transport.store).not.toHaveBeenCalled();
  expect(await f.read()).toMatchObject({ step: 'waiting', cost: { source: 'unknown' } });
});
it('exposes interrupted work only after the recovery delay and refuses ambiguous prices', async () => {
  const f = await fixture();
  const input = await f.retry();
  expect(await transferVideo(f.projectId, input)).toBe('stale');
  const interrupted = JSON.stringify({
    ...JSON.parse(f.initial),
    step: 'fetching',
    at: new Date(Date.now() - 310000).toISOString(),
  });
  db.prepare('UPDATE project_assets SET video_transfer=? WHERE project_id=?').run(interrupted, f.projectId);
  await submitVideoOnce({ projectId: f.projectId, run: randomUUID(), shot: 4 }, 'veo', 0, f.generate);
  expect(await f.read()).toMatchObject({ canRetry: true, cost: { source: 'unknown' } });
  expect(await transferVideo(f.projectId, input)).toBe('saved');
  expect((await f.read()).canRetry).toBe(false);
});
it('allows the current owner to retrieve from server records only', async () => {
  const f = await fixture();
  const ctx = { params: Promise.resolve({ id: f.projectId }) };
  const token = signToken(
    db.prepare('SELECT * FROM users WHERE id=?').get(f.owner) as Parameters<typeof signToken>[0],
  );
  const url = 'http://localhost/api/projects/' + f.projectId + '/video-receipts';
  const headers = { authorization: 'Bearer ' + token };
  const send = (body: unknown) =>
    PATCH(new Request(url, { method: 'PATCH', headers, body: JSON.stringify(body) }), ctx);
  transport.fetch.mockRejectedValueOnce(Error());
  await transferVideo(f.projectId, { initial: f.initial });
  const payload = await (await GET(new Request(url, { headers }), ctx)).json();
  expect(JSON.stringify(payload)).not.toMatch(/temporary|example|result_digest|video_transfer/);
  const { assetId, version } = payload.transfers[0];
  const body = { assetId, version, action: 'retrieve' };
  expect((await send({ ...body, url: cover })).status).toBe(400);
  expect((await send(body)).status).toBe(200);
  expect((await send(body)).status).toBe(409);
  expect(f.saved()).toBe(stored);
});

it('updates a slow transfer heartbeat without overwriting its completion', async () => {
  const f = await fixture();
  const at = Date.now();
  vi.useFakeTimers();
  try {
    vi.setSystemTime(at);
    let resume!: (value: Response) => void;
    const gate = new Promise<Response>((resolve) => {
      resume = resolve;
    });
    transport.fetch.mockReturnValueOnce(gate);
    const task = transferVideo(f.projectId, { initial: f.initial });
    await vi.advanceTimersByTimeAsync(1);
    const first = await f.read();
    expect(first.step).toBe('fetching');
    await vi.advanceTimersByTimeAsync(15001);
    const next = await f.read();
    expect(Date.parse(next.at)).toBeGreaterThan(Date.parse(first.at));
    expect(next.canRetry).toBe(false);
    resume(sample());
    expect(await task).toBe('saved');
    await vi.advanceTimersByTimeAsync(30000);
    expect((await f.read()).step).toBe('saved');
  } finally {
    vi.useRealTimers();
  }
});

it('reaches a failed transfer beyond 200 shots and retrieves only that original', async () => {
  const f = await fixture();
  const ctx = { params: Promise.resolve({ id: f.projectId }) };
  const token = signToken(db.prepare('SELECT * FROM users WHERE id=?').get(f.owner) as Parameters<typeof signToken>[0]);
  const headers = { authorization: 'Bearer ' + token };
  const url = 'http://localhost/api/projects/' + f.projectId + '/video-receipts';
  for (let i = 5; i <= 204; i++) {
    const clip = 'https://example.invalid/video-' + i;
    await upsertAsset({
      ...f.input, name: 'shot-' + i, shotNumber: i, mediaUrls: [clip, cover],
      videoTransfer: videoTransferStart(clip),
      persistentUrl: null,
    });
  }
  const last = 'https://example.invalid/video-204';
  const initial = db.prepare('SELECT video_transfer FROM project_assets WHERE project_id=? AND shot_number=204')
    .pluck().get(f.projectId) as string;
  transport.fetch.mockRejectedValueOnce(Error('unavailable'));
  expect(await transferVideo(f.projectId, { initial })).toBe('fetch_failed');
  const read = async (query = '') => (await GET(new Request(url + query, { headers }), ctx)).json();
  const first = await read();
  expect(first.transfers).toHaveLength(200);
  expect(first.moreTransfers).toBe(true);
  const second = await read('?transferPage=2');
  expect(second.moreTransfers).toBe(false);
  expect(second.transfers).toMatchObject([{ shot: 204, canRetry: true }]);
  expect(JSON.stringify(second)).not.toContain('example.invalid');
  const { assetId, version } = second.transfers[0];
  const retry = await PATCH(new Request(url, {
    headers, method: 'PATCH', body: JSON.stringify({ action: 'retrieve', assetId, version }),
  }), ctx);
  expect(await retry.json()).toEqual({ step: 'saved' });
  expect(transport.fetch.mock.calls.map(([path]) => path)).toEqual([last, last]);
  expect(transport.store).toHaveBeenCalledTimes(1);
  expect(f.generate).toHaveBeenCalledTimes(1);
  expect((await read('?transferPage=2')).transfers).toMatchObject([{ shot: 204, step: 'saved', canRetry: false }]);
  expect((await read('?transferPage=3')).transfers).toEqual([]);
});

it('rejects an invalid transfer page instead of listing another page by accident', async () => {
  const f = await fixture();
  const token = signToken(db.prepare('SELECT * FROM users WHERE id=?').get(f.owner) as Parameters<typeof signToken>[0]);
  const url = 'http://localhost/api/projects/' + f.projectId + '/video-receipts';
  for (const page of ['0', '-1', 'bad', '1.1', '1e2', '9999999999999999999']) {
    const r = await GET(new Request(url + '?transferPage=' + page, { headers: { authorization: 'Bearer ' + token } }),
      { params: Promise.resolve({ id: f.projectId }) });
    expect(r.status).toBe(400);
  }
});
