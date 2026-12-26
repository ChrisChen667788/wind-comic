import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

it('keeps generated SQLite passwords out of logs and accepts an explicit password on rotation', async () => {
  vi.stubEnv('DEMO_PASSWORD', '');
  vi.stubEnv('SEED_DEMO_USER', '1');
  vi.stubEnv('DB_DRIVER', 'sqlite');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    vi.resetModules();
    const { db, ensureDemoPasswordRotated } = await import('@/lib/db');
    const read = () => (db.prepare('SELECT password_hash FROM users WHERE email=?').get('demo@qfmanju.ai') as { password_hash: string }).password_hash;
    const password = randomUUID();
    expect(bcrypt.compareSync(password, read())).toBe(false);
    expect(warn.mock.calls.some(c => String(c[0]).includes('随机密码'))).toBe(false);
    vi.stubEnv('DEMO_PASSWORD', password);
    await ensureDemoPasswordRotated();
    expect(bcrypt.compareSync(password, read())).toBe(true);
    expect(JSON.stringify(warn.mock.calls).includes(password)).toBe(false);
  } finally { warn.mockRestore(); vi.unstubAllEnvs(); }
});
