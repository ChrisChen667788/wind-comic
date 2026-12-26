import { expect, it, vi, afterEach } from 'vitest';
import { probeMediaLink } from '@/lib/media-probe';
const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ssrf-guard', () => ({ safeFetch: request }));
afterEach(() => { request.mockReset(); });

it.each([[200, 'ok'], [404, 'missing'], [410, 'missing'], [403, 'restricted'], [405, 'unknown'],
  [429, 'retry'], [503, 'retry'], [302, 'unknown']] as const)('classifies HEAD %i without deleting files', async (status, state) => {
  request.mockResolvedValue(new Response(null, { status }));
  expect(await probeMediaLink('https://example.org/movie')).toBe(state);
  expect(request).toHaveBeenCalledWith('https://example.org/movie', expect.objectContaining({ method: 'HEAD' }), { maxRedirects: 0 });
});
it('never interprets transport or parsing errors as confirmed missing files', async () => {
  expect(await probeMediaLink('file:///tmp/%zz')).toBe('unknown');
  expect(await probeMediaLink('http://example.org/a')).toBe('unknown');
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValue(Error('offline'));
  expect(await probeMediaLink('https://example.org/a')).toBe('unknown');
});
