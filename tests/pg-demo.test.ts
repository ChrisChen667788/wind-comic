import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import { seedPgDemo } from '../lib/pg-demo';
import type { DbDriver } from '../lib/db-driver';

const get = vi.fn();
const run = vi.fn();
const driver = { dialect: 'postgres', get, run } as unknown as DbDriver;
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
it('does nothing without an explicit password or when disabled', async () => {
  vi.stubEnv('DEMO_PASSWORD', '');
  await seedPgDemo(driver);
  vi.stubEnv('DEMO_PASSWORD', randomUUID()).stubEnv('SEED_DEMO_USER', '0');
  await seedPgDemo(driver);
  expect(get).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});
it('does not take over existing users', async () => {
  vi.stubEnv('DEMO_PASSWORD', randomUUID()).stubEnv('SEED_DEMO_USER', '1');
  get.mockResolvedValueOnce(null).mockResolvedValueOnce({});
  await seedPgDemo(driver);
  expect(run).not.toHaveBeenCalled();
});
it('creates a member once and rotates only its own password', async () => {
  const pwd = randomUUID();
  vi.stubEnv('DEMO_PASSWORD', pwd).stubEnv('SEED_DEMO_USER', '1');
  await seedPgDemo(driver);
  expect(run.mock.calls[0][0]).toContain("'member'");
  const password_hash = run.mock.calls[0][1][2];
  expect(await bcrypt.compare(pwd, password_hash)).toBe(true);
  get.mockResolvedValue({ password_hash });
  await seedPgDemo(driver);
  expect(run).toHaveBeenCalledTimes(1);
  vi.stubEnv('DEMO_PASSWORD', randomUUID());
  await seedPgDemo(driver);
  expect(run.mock.calls[1][1].slice(1)).toEqual(['wind-comic-pg-demo', 'demo@qfmanju.ai', password_hash]);
});
