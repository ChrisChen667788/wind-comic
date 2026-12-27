import { createRequire } from 'node:module';
import { it, expect } from 'vitest';
const { testDatabase } = createRequire(process.cwd() + '/package.json')('./scripts/handoff-replay.cjs');
it('only accepts a dedicated local replay database', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    expect(testDatabase('postgresql://' + host + '/handoff_test').hostname).toBe(host);
  }
  expect(testDatabase('postgres://localhost/wind_test?host=%2Ftmp').searchParams.get('host')).toBe('/tmp');
});
it.each([
  '',
  'https://localhost/db_test',
  'postgres://example.invalid/db_test',
  'postgres://localhost/production',
  'postgres://localhost/db_test?host=example.invalid',
  'postgres://localhost/db_test?host=/tmp&host=/other',
  'postgres://localhost/db_test?options=custom',
  'postgres://localhost/db_test?host=//server/path',
])('refuses invalid replay destination %s', (url) => {
  expect(() => testDatabase(url)).toThrow();
});
