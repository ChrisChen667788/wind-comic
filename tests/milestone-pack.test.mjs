import { it, expect } from 'vitest';
import { milestone, renderMilestone, collectMilestone } from '../scripts/milestone-pack.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const hash = (i) => String(i).repeat(40);
const row = (version, id, title = '交接') =>
  '| **v' + version + '** | 2026-06-01 | `' + id + '` | **' + title + '**。说明 |';
function evidence() {
  const ledger = [row('14.0.1', '待填'), row('14.0.0', '33333333'), row('13.9.0', '11111111')].join('\n');
  return {
    ledger,
    from: 'v13.9.0',
    to: 'v14.0.1',
    tags: new Map([
      ['v13.9.0', hash(1)],
      ['v14.0.0', hash(3)],
      ['v14.0.1', hash(5)],
    ]),
    documents: new Set(['docs/project-handoff.md']),
    history: [
      {
        sha: hash(2),
        parents: [hash(1), hash(7)],
        subject: 'Merge pull request #41 from private-user/example',
      },
      { sha: hash(3), parents: [hash(2)], subject: 'v14.0: 标题' },
      { sha: hash(4), parents: [hash(3)], subject: 'private subject (#42)' },
      { sha: hash(5), parents: [hash(4)], subject: 'v14.0.1: 修补' },
    ],
  };
}
it('counts releases and patch rows separately without claiming merged commits as deliveries', () => {
  const out = milestone(evidence());
  expect(out).toMatchObject({ commits: 4, independent: 1, patches: 1, merges: 1, prs: [41, 42] });
  expect(out.versions.map((r) => r.tag)).toEqual(['v14.0.0', 'v14.0.1']);
  const { html, md } = renderMilestone(out);
  for (const s of [html, md]) {
    expect(s).toContain('v2 交接包');
    expect(s).toContain('/pull/41');
    expect(s).toContain('/pull/42');
    expect(s).toContain('blob/v14.0.1/docs/project-handoff.md');
    expect(s).not.toMatch(/private|undefined/);
  }
  expect(JSON.stringify(out)).not.toContain('private');
});
it('allows patch-only ranges without incrementing the independent count', () => {
  const e = evidence();
  e.history = e.history.slice(2);
  e.from = 'v14.0.0';
  expect(milestone(e)).toMatchObject({ independent: 0, patches: 1 });
});
it.each([
  (e) => e.tags.delete('v14.0.0'),
  (e) => e.tags.set('v13.10.0', hash(6)),
  (e) => e.tags.set('v14.0.0', hash(2)),
  (e) => e.history.pop(),
  (e) => e.history[1].parents.reverse() && e.history[1].parents.unshift(hash(8)),
  (e) => (e.history[1].subject = 'fix'),
  (e) => (e.history[2].subject = 'v14.0.2: unlisted'),
  (e) => (e.history[2].subject = 'change (#41)'),
  (e) => (e.ledger = e.ledger.replace('33333333', '22222222')),
  (e) => (e.ledger = e.ledger.replace('交接', '<script>')),
  (e) => (e.from = '--help'),
  (e) => (e.to = e.from),
  (e) => (e.ledger = e.ledger.replace('06-01', '02-30')),
])('rejects incomplete or divergent history %#', (change) => {
  const e = evidence();
  change(e);
  expect(() => milestone(e)).toThrow();
});
it('reads annotated and lightweight tags without reading work in progress', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wind-ledger-'));
  const git = (...a) =>
    execFileSync('git', a, {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  try {
    git('init', '-q');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    const save = (version, subject, ledger) => {
      writeFileSync(join(dir, 'VERSIONS.md'), ledger);
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version }));
      git('add', 'VERSIONS.md', 'package.json');
      git('commit', '-q', '-m', subject);
    };
    save('13.9.0', 'v13.9: base', row('13.9.0', '待填'));
    git('tag', 'v13.9.0');
    const base = git('rev-parse', 'HEAD').slice(0, 8);
    save('14.0.0', 'v14.0: major', row('14.0.0', '待填') + '\n' + row('13.9.0', base));
    git('tag', '-a', 'v14.0.0', '-m', 'major');
    writeFileSync(join(dir, 'VERSIONS.md'), 'local draft');
    expect(collectMilestone('v13.9.0', 'v14.0.0', dir)).toMatchObject({
      independent: 1,
      patches: 0,
      commits: 1,
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
