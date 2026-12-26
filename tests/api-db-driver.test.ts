import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { it, expect } from 'vitest';

it('API routes do not import the SQLite singleton or bypass the active driver', () => {
  const root = join(process.cwd(), 'app/api');
  const routes = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('/route.ts'));
  expect(routes.length).toBeGreaterThan(100);
  const direct = routes.filter(file => {
    const source = readFileSync(join(root, file), 'utf8');
    return /\bfrom\s+['"]@\/lib\/db['"]|\bdb\s*\.\s*prepare\s*\(/.test(source);
  });
  expect(direct).toEqual([]);
});
