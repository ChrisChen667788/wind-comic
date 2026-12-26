import { it, expect } from 'vitest';
import { assembleMjPrompt } from '@/lib/midjourney-params';

it.each([
  ['7', 'cref', 'cw', 'oref', 'ow'],
  ['6.1', 'oref', 'ow', 'cref', 'cw'],
])('converts old inline image flags for %s and preserves following text', (version, old, oldWeight, ref, weight) => {
  const s = assembleMjPrompt(`旅客 --${old} https://example.org/a.jpg --${oldWeight} 45，走向月台。`, { version });
  expect(s).toContain('走向月台');
  expect(s).toContain(`--${ref} https://example.org/a.jpg --${weight} 100`);
  expect(s).not.toContain('--' + old);
});
it('prefers the target version then explicit request and never sends two roles', () => {
  const p = '旅客 --oref https://example.org/b --ow 36 --cref https://example.org/a --cw 45';
  expect(assembleMjPrompt(p, { version: '7' })).toBe('旅客 --oref https://example.org/b --ow 36 --v 7');
  expect(assembleMjPrompt(p, { version: '7', cref: 'https://example.org/c' })).toBe('旅客 --oref https://example.org/c --ow 100 --v 7');
});
