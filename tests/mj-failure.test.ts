import { afterEach, it, expect, vi } from 'vitest';
import { MidjourneyService } from '@/services/midjourney.service';
const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-usage-tracker', () => ({ recordApiCall: track }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
it.each([
  [503, 'no available channel', '无可用渠道'],
  [200, 'insufficient credits', '额度不足'],
  [403, 'forbidden', '鉴权失败'],
  [504, 'timeout', '避免重复计费'],
] as const)('provides actionable sanitized guidance for %s', async (status, description, hint) => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ description: description + ' private-echo' }, { status }));
  vi.stubGlobal('fetch', fetchMock);
  const err = await new MidjourneyService('example').generateImage('private-input').catch(e => e);
  expect(err.message).toContain(hint);
  expect(JSON.stringify([err.message, track.mock.calls])).not.toContain('private-');
  expect(fetchMock).toHaveBeenCalledOnce();
});
