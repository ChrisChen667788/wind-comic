import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { compareAtomTrees, compareModelTrees } from '../scripts/lib/release-mirrors.mjs';

const bytes = Buffer.from('image fixture');
const pointer =
  'version https://git-lfs.github.com/spec/v1\noid sha256:' +
  createHash('sha256').update(bytes).digest('hex') +
  '\nsize ' +
  bytes.length +
  '\n';
const rules = '*.mp4 filter=lfs diff=lfs merge=lfs -text\n';
let dir: string, sha: string;
const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
function commit() {
  git('add', '.');
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-qm',
    'snapshot',
  );
  return git('rev-parse', 'HEAD');
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tree-check-'));
  git('init', '--quiet');
  // Store these fixtures byte for byte even if the host auto-converts LFS files.
  git('config', 'filter.lfs.process', '');
  git('config', 'filter.lfs.clean', 'cat');
  git('config', 'filter.lfs.required', 'false');
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, '.gitattributes'), rules);
  writeFileSync(join(dir, 'docs/modelscope-intro.md'), 'card');
  writeFileSync(join(dir, 'README.md'), 'project');
  writeFileSync(join(dir, 'image.png'), bytes);
  sha = commit();
  writeFileSync(join(dir, 'README.md'), 'card');
  writeFileSync(join(dir, 'image.png'), pointer);
  writeFileSync(join(dir, '.gitattributes'), rules + '"/image.png" filter=lfs diff=lfs merge=lfs -text\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
it('accepts only a matching card, file-specific LFS rules and the expected content digest', () => {
  const ms = commit();
  const result = compareModelTrees(dir, sha, dir, ms);
  expect(result.ok).toBe(true);
  expect(result.converted).toEqual(['.gitattributes', 'README.md', 'image.png']);
  expect(git('status', '--porcelain')).toBe('');
});
it('distinguishes remote-only files from omissions and edits and never deletes anything', () => {
  writeFileSync(join(dir, 'remote.md'), 'keep');
  writeFileSync(join(dir, 'README.md'), 'unrelated');
  rmSync(join(dir, 'image.png'));
  const ms = commit();
  const result = compareModelTrees(dir, sha, dir, ms);
  expect(result).toMatchObject({
    ok: false,
    missing: ['image.png'],
    remoteOnly: ['remote.md'],
    different: ['.gitattributes', 'README.md'],
  });
  expect(readFileSync(join(dir, 'remote.md'), 'utf8')).toBe('keep');
  expect(git('rev-parse', 'HEAD')).toBe(ms);
});
it('rejects a substituted pointer or extra broad filters', () => {
  writeFileSync(join(dir, 'image.png'), pointer.replace(/sha256:[a-f0-9]+/, 'sha256:' + '0'.repeat(64)));
  writeFileSync(join(dir, '.gitattributes'), rules + '* filter=lfs diff=lfs merge=lfs -text\n');
  expect(compareModelTrees(dir, sha, dir, commit())).toMatchObject({
    ok: false,
    different: ['.gitattributes', 'image.png'],
  });
});

it('flags execute bit changes even if all bytes are identical', () => {
  const ms = commit();
  git('update-index', '--chmod=+x', 'README.md');
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-qm',
    'mode',
  );
  expect(compareModelTrees(dir, sha, dir, git('rev-parse', 'HEAD'))).toMatchObject({
    ok: false,
    different: ['README.md'],
  });
  expect(compareModelTrees(dir, sha, dir, ms).ok).toBe(true);
});
it('rejects rules that do not describe an actual LFS file in both trees', () => {
  const valid = readFileSync(join(dir, '.gitattributes'), 'utf8');
  writeFileSync(join(dir, '.gitattributes'), valid + '"/missing.png" filter=lfs diff=lfs merge=lfs -text\n');
  expect(compareModelTrees(dir, sha, dir, commit())).toMatchObject({
    ok: false,
    different: ['.gitattributes'],
  });
  writeFileSync(join(dir, '.gitattributes'), valid + '"/README.md" filter=lfs diff=lfs merge=lfs -text\n');
  expect(compareModelTrees(dir, sha, dir, commit())).toMatchObject({
    ok: false,
    different: ['.gitattributes'],
  });
});
it('collects malformed LFS metadata and unrelated changes in a single preview', () => {
  writeFileSync(join(dir, 'image.png'), pointer.replace('oid sha256:', 'missing:'));
  writeFileSync(join(dir, 'remote.md'), 'preserve');
  rmSync(join(dir, 'docs/modelscope-intro.md'));
  expect(compareModelTrees(dir, sha, dir, commit())).toMatchObject({
    ok: false,
    different: ['.gitattributes', 'image.png'],
    missing: ['docs/modelscope-intro.md'],
    remoteOnly: ['remote.md'],
  });
});
it('does not mistake a subdirectory for the entire source or platform checkout', () => {
  const ms = commit();
  expect(() => compareModelTrees(dir, sha, join(dir, 'docs'), ms)).toThrow('根目录');
  expect(() => compareModelTrees(join(dir, 'docs'), sha, dir, ms)).toThrow('根目录');
});

it('flags extra LFS pointers without a matching checkout rule', () => {
  writeFileSync(join(dir, '.gitattributes'), rules);
  expect(compareModelTrees(dir, sha, dir, commit())).toMatchObject({ ok: false, different: ['image.png'] });
});

it('reports the direction and file differences of a lagging or leading AtomGit mirror', () => {
  writeFileSync(join(dir, '剧本 1.md'), 'new');
  rmSync(join(dir, 'image.png'));
  const next = commit();
  const expected = ['.gitattributes', 'README.md'];
  expect(compareAtomTrees(dir, next, sha, null)).toEqual({
    main: sha,
    tagged: null,
    tagStatus: 'missing',
    ok: false,
    relation: 'behind',
    changes: { missing: ['剧本 1.md'], remoteOnly: ['image.png'], different: expected },
  });
  expect(compareAtomTrees(dir, sha, next, sha)).toMatchObject({
    tagStatus: 'match',
    ok: false,
    relation: 'ahead',
    changes: { missing: ['image.png'], remoteOnly: ['剧本 1.md'], different: expected },
  });
  expect(compareAtomTrees(dir, next, next, sha)).toMatchObject({
    relation: 'match',
    tagStatus: 'different',
    ok: false,
  });
  expect(compareAtomTrees(dir, next, next, next)).toMatchObject({ relation: 'match', ok: true });
});
it('keeps files on both sides of a fork and ignores uncommitted files', () => {
  const left = commit();
  git('checkout', '--quiet', '--detach', sha);
  writeFileSync(join(dir, 'only-on-mirror.txt'), 'keep');
  const right = commit();
  writeFileSync(join(dir, 'only-in-checkout.txt'), 'local');
  expect(compareAtomTrees(dir, left, right, null)).toMatchObject({
    relation: 'diverged',
    ok: false,
    changes: { remoteOnly: ['only-on-mirror.txt'] },
  });
  expect(readFileSync(join(dir, 'only-in-checkout.txt'), 'utf8')).toBe('local');
  expect(git('rev-parse', 'HEAD')).toBe(right);
});
it('distinguishes an unavailable mirror tree from a confirmed empty change list', () => {
  expect(compareAtomTrees(dir, sha, null, sha)).toMatchObject({
    relation: 'missing',
    changes: null,
    ok: false,
  });
  expect(compareAtomTrees(dir, sha, 'f'.repeat(40), null)).toMatchObject({
    relation: 'unknown',
    changes: null,
    ok: false,
  });
  expect(() => compareAtomTrees(dir, sha, 'HEAD', null)).toThrow('完整提交号');
});
