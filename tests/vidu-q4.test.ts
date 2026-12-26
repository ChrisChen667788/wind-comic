import { afterEach, expect, it, vi } from 'vitest';
import { ViduService } from '../services/vidu.service';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('Vidu Q4 keeps the first frame, supplied prompt and separate soundtrack across a transient poll failure', async () => {
  vi.stubEnv('VIDU_MODEL', 'viduq4-preview');
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ task_id: 'probe' }))
    .mockRejectedValueOnce(new Error('transient'))
    .mockResolvedValueOnce(Response.json({ state: 'success', creations: [{ url: 'result' }] }));
  vi.stubGlobal('fetch', fetcher);
  const svc = new ViduService();
  vi.spyOn(svc as any, 'sleep').mockResolvedValue(undefined);
  expect(await svc.generateVideo('https://example.invalid/frame.jpg', 'pan', { duration: 16, resolution: '4K' })).toBe('result');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ model: 'viduq4-preview', prompt: 'pan',
    images: ['https://example.invalid/frame.jpg'], is_rec: false, audio: false, duration: 16, resolution: '4K' });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[1][1].signal).toBeDefined();
});

it.each([[2, '720p'], [17, '720p'], [3.5, '540p'], [8, '8K']] as const)('rejects %s seconds or %s before submitting', async (duration, resolution) => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  await expect(new ViduService().generateVideo('frame', 'pan', { model: 'viduq4-preview', duration, resolution })).rejects.toThrow(/Vidu Q4/);
  expect(fetcher).not.toHaveBeenCalled();
});

it('does not include vendor response contents in errors', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private-response', { status: 403 })));
  await expect(new ViduService().generateVideo('frame', 'pan')).rejects.toThrow(/^Vidu API error \(403\) \[[^\]]+\]$/);
});
