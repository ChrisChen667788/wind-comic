import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compareFrames, demoEnv, readExample, page } from '../scripts/example-delivery.cjs';
const pixels = 48 * 48;
function sample() {
  const source = Buffer.alloc(240 * pixels, 45),
    after = Buffer.from(source),
    clip = Buffer.alloc(72 * pixels, 101);
  after.fill(101, 96 * pixels, 144 * pixels);
  return { source, after, clip };
}
describe('example delivery rehearsal', () => {
  it('compares every frame against the expected section and tolerates encoding noise', () => {
    const { source, after, clip } = sample();
    after.fill(103, 96 * pixels, 144 * pixels);
    expect(compareFrames(source, after, clip, 0)).toEqual({
      replaced: 48,
      retained: 192,
      maxMeanLumaError: 2,
    });
  });
  it.each([0, 95, 96, 143, 144, 239])('blocks an unexpected change at frame %i', (i) => {
    const { source, after, clip } = sample();
    after.fill(88, i * pixels, (i + 1) * pixels);
    expect(() => compareFrames(source, after, clip, 0)).toThrow();
  });
  it('rejects a missing frame, an over-short insert and an unchanged replacement', () => {
    const { source, after, clip } = sample();
    expect(() => compareFrames(source, after.subarray(pixels), clip, 0)).toThrow();
    expect(() => compareFrames(source, after, clip, 25)).toThrow();
    expect(() => compareFrames(source, source, source, 0)).toThrow();
  });
  it('uses an isolated environment with local storage and mock engines', () => {
    const env = demoEnv('/sandbox');
    expect(env).toMatchObject({
      MOCK_ENGINES: '1',
      STORAGE_DRIVER: 'local',
      DB_DRIVER: 'sqlite',
      HOME: '/sandbox',
      SEED_DEMO_USER: '0',
    });
    expect(Object.keys(env).some((k) => /SECRET|DATABASE_URL|KEY|TOKEN|NODE_OPTIONS|PROXY/i.test(k))).toBe(
      false,
    );
  });
  it('rejects arbitrary IDs, links, duplicates, empty files and existing output', () => {
    const d = mkdtempSync(join(tmpdir(), 'example-proof-'));
    try {
      const a = join(d, 'study-comic.zip'),
        b = join(d, 'wind-comic-study-comic.zip');
      expect(() => readExample(d, '../comic')).toThrow();
      writeFileSync(a, '');
      expect(() => readExample(d, 'comic')).toThrow();
      writeFileSync(a, 'bytes');
      expect(readExample(d, 'comic').toString()).toBe('bytes');
      writeFileSync(b, 'bytes');
      expect(() => readExample(d, 'comic')).toThrow();
      if (process.platform !== 'win32') {
        symlinkSync(a, join(d, 'study-drama.zip'));
        expect(() => readExample(d, 'drama')).toThrow();
      }
      const cli = spawnSync(process.execPath, ['scripts/example-delivery.cjs', '--examples', d, '--out', d], {
        encoding: 'utf8',
      });
      expect(cli.status).toBe(1);
      expect(cli.stderr).not.toContain(d);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('separates missing history and human review from the offline run', () => {
    const html = page({
      recovered: 10,
      rows: [
        {
          title: '<b>x</b>',
          label: '示例',
          review: 'check',
          comparison: { retained: 192, replaced: 48 },
          films: [{}, {}],
        },
      ],
    });
    expect(html).toContain('真实项目待验收');
    expect(html).toContain('未核对版本数量');
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('drama-after.mp4');
    expect(html).not.toContain('<script');
  });
});
