import { expect, it, vi } from 'vitest';

it('logs repeated auth failures once and logs the same failure again after recovery', async () => {
  let failing = false;
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const healthLogs = () => error.mock.calls.filter(([line]) => String(line).startsWith('[health]'));
  const detail = 'internal signing failure';
  vi.doMock('@/lib/db-driver', () => ({
    getDbDriver: () => ({ dialect: 'pg', get: async () => ({ ok: 1 }) }),
  }));
  vi.doMock('@/app/api/auth/lib', () => ({
    signToken: () => {
      if (failing) throw new Error(detail);
      return 'token';
    },
  }));

  try {
    const { GET } = await import('@/app/api/health/route');
    async function probe(fail: boolean, logs: number) {
      failing = fail;
      const response = await GET();
      expect(response.status).toBe(fail ? 503 : 200);
      const body = await response.json();
      expect(body.ok).toBe(!fail);
      if (fail) expect(body.reasons).toEqual(['auth_unavailable']);
      expect(JSON.stringify(body)).not.toContain(detail);
      expect(healthLogs()).toHaveLength(logs);
    }

    await probe(false, 0);
    await probe(true, 1);
    await probe(true, 1);
    await probe(false, 1);
    await probe(true, 2);
  } finally {
    error.mockRestore();
    vi.doUnmock('@/lib/db-driver');
    vi.doUnmock('@/app/api/auth/lib');
    vi.resetModules();
  }
});
