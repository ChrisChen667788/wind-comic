import { afterEach, expect, it, vi } from 'vitest';
import { collectStorageReferences } from '@/lib/storage-references';

afterEach(() => vi.unstubAllEnvs());

it.each(['pg', 'postgres', 'POSTGRES', 'Pg'])('refuses SQLite reference sweep for %s', async driver => {
  vi.stubEnv('DB_DRIVER', driver);
  await expect(collectStorageReferences()).rejects.toThrow(/PostgreSQL/);
});
