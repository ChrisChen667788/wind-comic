import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { review } from '../scripts/competitive-review.mjs';
const read = () => JSON.parse(readFileSync('docs/competitive/claims.json', 'utf8'));
it('keeps both READMEs, ModelScope source links and status ledger aligned', () => {
  const book = read();
  const out = review(book);
  for (const [file, text] of Object.entries(out)) expect(readFileSync(file, 'utf8')).toEqual(text);
  const card = readFileSync('docs/modelscope-intro.md', 'utf8');
  for (const r of book.workflowComparison) {
    expect(card).toContain(r.source);
    expect(card).toContain(r.zh[0]);
    expect(card).toContain(r.zh[1]);
    expect(card).toContain(r.zh[2]);
  }
  for (const file of [
    'README.md',
    'README.zh-CN.md',
    'docs/modelscope-intro.md',
    'docs/modelscope-profile.md',
    'docs/MARKETING-zh.md',
    'docs/MARKETING-en.md',
  ]) {
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('competitive/review.md');
    expect(text).not.toContain('| Kling 4.0 |');
  }
});
it.each([
  'lastVerdictNote',
  'lastVerdictEnglish',
  'lastVerdictOn',
  'lastVerdictSources',
  'id',
  'lastVerdict',
])('rejects missing %s', (field) => {
  const b = read();
  delete b.claims[1][field];
  expect(() => review(b)).toThrow();
});
it.each([
  'http://unsafe.invalid',
  'docs/../notes',
  'file:///local',
  'unverified.md',
  'docs/does-not-exist-check.md',
])('rejects invalid source %#', (source) => {
  const b = read();
  b.claims[0].lastVerdictSources = [source];
  expect(() => review(b)).toThrow();
});
it('detects missing translations, duplicate competitors and broken local links', () => {
  for (const patch of [
    { zh: [] },
    { en: ['a', 'b', ''] },
    { source: 'file:///private' },
    { doc: 'docs/missing-doc.md' },
    { name: 'Seko' },
  ]) {
    const b = read();
    Object.assign(b.workflowComparison[3], patch);
    expect(() => review(b)).toThrow();
  }
});
it('retains historical counterexamples when updating public guidance', () => {
  const b = read();
  for (const c of b.claims.slice(0, 39)) {
    expect(c.statement.trim()).toBeTruthy();
    expect(c.falsifyBy.trim()).toBeTruthy();
    expect(c.previousReview).toBeDefined();
  }
});
