import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { parse } from 'yaml';
import { syncReleaseTag } from '../scripts/sync-doc-stats.mjs';

const read = (f: string) => readFileSync(f,'utf8');
const version = JSON.parse(read('package.json')).version;

describe('public production guide', () => {
  it.each(['README.md','README.zh-CN.md','docs/modelscope-intro.md'])('%s points to an actual demo and the full release', file => {
    const doc = read(file);
    expect(doc.match(/<!-- release-tag -->/g)).toHaveLength(1);
    expect(doc.split('\n').find(line => line.includes('<!-- release-tag -->'))).toMatch(/^\[v.*` <!-- release-tag -->$/);
    expect(doc).toContain('wind-comic/tree/v' + version + ')');
    expect(doc).toContain('ghcr.io/chrischen667788/wind-comic:' + version + '`');
    expect(doc).toContain('href="#quick-start"');
    expect(doc.match(/id="quick-start"/g)).toHaveLength(1);
    const prefix = file.startsWith('docs/') ? 'https://github.com/ChrisChen667788/wind-comic/blob/main/' : '';
    for (const path of ['CHANGELOG.md','docs/creator-guide.md','docs/DEPLOYMENT.md']) {
      expect(doc).toContain('href="' + prefix + path + '"');
      expect(existsSync(path)).toBe(true);
    }
  });
  it('updates patch and major links without revising historical examples', () => {
    const prev = syncReleaseTag('<!-- release-tag -->','2.19.2');
    expect(prev).toContain('tree/v2.19.2');
    expect(syncReleaseTag('<!-- release-tag --> [v2.18.0](old)', '2.19.2')).toBe(prev);
    expect(syncReleaseTag(prev,'3.0.0')).toBe(syncReleaseTag('<!-- release-tag -->','3.0.0'));
    expect(syncReleaseTag('earlier '+prev,'4.0.2')).toBe('earlier '+prev);
    expect(() => syncReleaseTag(prev,'latest')).toThrow();
  });
  it.each(['docs/creator-guide.md','docs/launch-plan.md','CHANGELOG.md'])('%s has resolvable file references', file => {
    const refs = [...read(file).matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map(m => m[1]).filter(s => !s.startsWith('https://'));
    expect(refs.length).toBeGreaterThanOrEqual(2);
    for (const link of refs) expect(existsSync(join(dirname(file),link)), link).toBe(true);
  });
  it('keeps release categories and issue labels aligned with contributor workflows', () => {
    const categories = parse(read('.github/release.yml')).changelog.categories;
    expect(categories.at(-1).labels).toEqual(['*']);
    for (const kind of ['bug_report','feature_request']) {
      const form = parse(read('.github/ISSUE_TEMPLATE/' + kind + '.yml'));
      const ids = form.body.filter((field: {id?:string})=>field.id).map((field:{id:string})=>field.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toEqual(expect.arrayContaining(kind==='bug_report'?['mode','runtime','version','logs']:['problem','acceptance']));
      expect(form.labels).toHaveLength(1);
      expect(categories.flatMap((c:{labels:string[]})=>c.labels)).toContain(form.labels[0]);
    }
  });
});
