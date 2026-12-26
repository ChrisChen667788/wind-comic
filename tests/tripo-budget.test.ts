import { expect, it, vi } from 'vitest';
import { probeTripo } from '@/lib/tripo-probe';

const env = { TRIPO_API_KEY: 'only-a-test-fixture' };

it.each([[0, false], [9.99, false], [10, true], [15, true], [40, true]] as const)(
  'uses the minimum text-only price for %d credits and does not submit a job',
  async (balance, enough) => {
    const read = vi.fn(async () => ({ httpStatus: 200, body: JSON.stringify({code:0,data:{balance}}) }));
    const result = await probeTripo(read, env);
    expect(result.status).toBe(enough ? 'ok' : 'out_of_credits');
    expect(result.balance).toEqual({tripoCredits:balance});
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(expect.stringMatching(/\/account\/balance$/),expect.objectContaining({method:'GET'}));
  },
);

it.each(['{"data":{"balance":-1}}','{"data":{"balance":1e500}}','{"data":{"balance":"15"}}','{"code":20,"data":{"balance":15}}','{}'])(
  'does not quote invalid or rejected responses %s',
  async body => {
    const result = await probeTripo(async () => ({ httpStatus: 200, body }), env);
    expect(result.status).toBe('down');
    expect(result.balance).toBeUndefined();
  }
);
