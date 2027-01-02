import { describe, it, expect } from 'vitest';
import { requiredWorkflows } from '../scripts/release-evidence.mjs';
import { platformReport, renderReport, taggedInventory } from '../scripts/platform-report.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const tag = 'v1.0.0',
  sha = 'a'.repeat(40),
  old = 'b'.repeat(40),
  hash = 'c'.repeat(64);
const v = { name: 'clip.mp4', size: 19, sha256: hash };
const t = { tag, sha, files: 5, videos: [v], pages: true };
const url = 'https://github.com/ChrisChen667788/wind-comic/actions/runs/';
const changes = () => ({ missing: [], different: [], remoteOnly: [] });
const digest = (x) => 'sha256:' + x.repeat(64);
const img = (tag) => ({ tag, digest: digest('1'), linux: { amd64: digest('2'), arm64: digest('3') } });
function proof() {
  return {
    audit: {
      tag,
      sha,
      main: sha,
      evidence: requiredWorkflows(tag).map(([name, branch, jobs], i) => ({
        name,
        branch,
        jobs,
        attempt: 1,
        url: url + (54 + i),
      })),
      media: { scope: 'local-mp4', count: 1, verified: [{ ...v }], failures: [] },
      mirrors: {
        ok: true,
        modelScope: {
          ok: true,
          sourceCount: 5,
          remoteCount: 5,
          sha: old,
          converted: ['README.md'],
          ...changes(),
        },
        atomGit: {
          ok: true,
          main: sha,
          tagged: sha,
          tagStatus: 'match',
          relation: 'match',
          changes: changes(),
        },
      },
    },
    images: {
      tag,
      sha,
      canonical: img('commit-' + sha),
      registry: [img('1.0.0'), img('sha-' + sha.slice(0, 7)), img('latest')],
    },
    source: {
      tag,
      sha,
      version: '1.0.0',
      workflow: '.github/workflows/source-evidence.yml',
      sourceRef: 'refs/tags/' + tag,
      url: url + 57,
      checksums: { 'source.tar.gz': hash, 'runtime.cdx.json': hash },
      runtimeComponents: 8,
      gitObjects: { tracked: 5, archive: 5, missing: 0, added: 0, different: 0 },
    },
  };
}
describe('release snapshots', () => {
  it('checks three platforms, workflow jobs, source, media and every digest', () => {
    const r = platformReport(t, proof());
    expect(r.allPassed).toBe(true);
    expect(r.passed).toBe(17);
    expect(renderReport(r)).toContain('快照全部通过');
  });
  it('marks a lagging mirror pending without changing other checks', () => {
    const p = proof(),
      m = p.audit.mirrors;
    m.ok = false;
    Object.assign(m.atomGit, {
      ok: false,
      main: old,
      tagged: null,
      tagStatus: 'missing',
      relation: 'behind',
    });
    const r = platformReport(t, p);
    expect(r.allPassed).toBe(false);
    expect(r.passed).toBe(13);
    expect(r.rows.filter((x) => x.state === '等待')).toHaveLength(4);
    expect(renderReport(r)).not.toContain('快照全部通过');
  });
  it('does not mask a wrong tag as a pending pull', () => {
    const p = proof(),
      m = p.audit.mirrors;
    m.ok = false;
    Object.assign(m.atomGit, {
      ok: false,
      main: old,
      tagged: old,
      tagStatus: 'different',
      relation: 'behind',
    });
    expect(platformReport(t, p).rows.find((x) => x.label === tag).state).toBe('失败');
  });
  it('reports missing receipts separately', () => {
    const r = platformReport(t);
    expect(r.allPassed).toBe(false);
    expect(r.rows.filter((x) => x.state === '缺件')).toHaveLength(16);
  });
  const cases = [
    ['old main', (p) => (p.audit.main = old)],
    ['stale tag', (p) => (p.audit.tag = 'v1.1.1')],
    ['old mirror input', (p) => (p.audit.sha = old)],
    ['job missing', (p) => p.audit.evidence[0].jobs.pop()],
    ['duplicate run', (p) => (p.audit.evidence[1].url = p.audit.evidence[0].url)],
    ['missing tag build', (p) => p.audit.evidence.pop()],
    ['unknown run', (p) => p.audit.evidence.push(null)],
    ['stale registry', (p) => (p.images.sha = old)],
    ['swapped commit', (p) => (p.images.canonical.tag = 'commit-' + old)],
    ['noncanonical aliases', (p) => (p.images.registry[0].tag = 'latest')],
    ['empty registry', (p) => (p.images.registry = [])],
    ['manifest', (p) => (p.images.registry[0].digest = digest('4'))],
    ['amd64', (p) => (p.images.registry[1].linux.amd64 = digest('4'))],
    ['arm64', (p) => (p.images.registry[2].linux.arm64 = digest('4'))],
    ['missing reference', (p) => delete p.images.canonical],
    ['wrong archive', (p) => (p.source.gitObjects.archive = 6)],
    ['wrong commit', (p) => (p.source.sha = old)],
    ['no SBOM', (p) => delete p.source.checksums['runtime.cdx.json']],
    ['source mismatch', (p) => (p.source.gitObjects.different = 1)],
    ['old source', (p) => (p.source.sourceRef = 'main')],
    ['missing media', (p) => (p.audit.media.verified = [])],
    ['wrong name', (p) => (p.audit.media.verified[0].name = 'other')],
    ['wrong size', (p) => (p.audit.media.verified[0].size = 20)],
    ['wrong digest', (p) => (p.audit.media.verified[0].sha256 = 'd'.repeat(64))],
    ['partial media', (p) => p.audit.media.failures.push({})],
    ['mismatch', (p) => (p.audit.mirrors.ok = false)],
    ['remote only', (p) => p.audit.mirrors.modelScope.remoteOnly.push('no')],
    ['card missing', (p) => (p.audit.mirrors.modelScope.converted = [])],
    ['no count', (p) => delete p.audit.mirrors.modelScope.sourceCount],
    ['AtomGit tag', (p) => (p.audit.mirrors.atomGit.tagged = old)],
    ['AtomGit content', (p) => p.audit.mirrors.atomGit.changes.different.push('README.md')],
    ['AtomGit history', (p) => (p.audit.mirrors.atomGit.relation = 'diverged')],
    ['no ModelScope', (p) => delete p.audit.mirrors.modelScope],
    ['no AtomGit', (p) => delete p.audit.mirrors.atomGit],
    ['no mirrors', (p) => delete p.audit.mirrors],
  ];
  it.each(cases)('blocks %s', (_, mutate) => {
    const p = proof();
    mutate(p);
    const r = platformReport(t, p);
    expect(r.allPassed).toBe(false);
    expect(r.passed).toBeLessThan(r.rows.length);
  });
  it('never copies remote paths, malformed workflow links or unknown fields', () => {
    const p = proof(),
      bad = '<img src=x>private-canary';
    p.audit.mirrors.modelScope.remoteOnly = [bad];
    p.audit.evidence[0].url += bad;
    p.source.note = bad;
    p.images.canonical.digest = bad;
    const r = platformReport(t, p);
    expect(JSON.stringify(r) + renderReport(r)).not.toContain('private-canary');
    expect(r.allPassed).toBe(false);
  });
  it('anchors coverage in local Git and refuses to overwrite an existing report', () => {
    const d = mkdtempSync(join(tmpdir(), 'check-receipts-')),
      cli = resolve('scripts/platform-report.mjs');
    try {
      const git = (...args) => execFileSync('git', ['-C', d, ...args], { stdio: 'pipe' });
      git('init', '-q');
      writeFileSync(join(d, 'package.json'), '{"version":"1.0.0"}');
      writeFileSync(
        join(d, v.name),
        'version https://git-lfs.github.com/spec/v1\noid sha256:' + hash + '\nsize 19\n',
      );
      git('add', '--', 'package.json', v.name);
      git(
        '-c',
        'user.name=review',
        '-c',
        'user.email=review@example.invalid',
        '-c',
        'commit.gpgSign=false',
        'commit',
        '-qm',
        'test',
      );
      git('-c', 'tag.gpgSign=false', 'tag', tag);
      expect(taggedInventory(tag, d)).toMatchObject({ files: 2, pages: false, videos: [v] });
      const run = (name, ...args) =>
        spawnSync(process.execPath, [cli, '--tag', tag, '--out', name, ...args], {
          cwd: d,
          encoding: 'utf8',
        });
      expect(run('report').status).toBe(1);
      expect(JSON.parse(readFileSync(join(d, 'report/summary.json'))).allPassed).toBe(false);
      expect(run('report').status).toBe(2);
      const err = run('other', '--audit', 'private-canary');
      expect(err.status).toBe(2);
      expect(err.stderr).not.toContain('private-canary');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
