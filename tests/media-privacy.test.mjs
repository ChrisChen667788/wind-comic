import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createReadStream, lstatSync } from 'node:fs';
import { privacyRisk, assertCaptureSafe } from '../scripts/media-privacy.mjs';

it('checks tracked binary media for plain metadata without printing matched values', async () => {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 16777216 })
    .split('\0').filter(p => /\.(png|jpe?g|webp|gif|mp4|mov|mp3|wav|glb|gltf|pdf)$/i.test(p));
  expect(files.length).toBeGreaterThan(0);
  const risks = [];
  for (const file of files) {
    if (!lstatSync(file).isFile()) continue;
    let tail = '';
    for await (const chunk of createReadStream(file, { highWaterMark: 512 * 1024 })) {
      const text = tail + chunk.toString('latin1');
      const kind = privacyRisk(text);
      if (kind) { risks.push({ file, kind }); break; }
      tail = text.slice(-512);
    }
  }
  expect(risks).toEqual([]);
}, 90000);

it.each(['sk-' + 'a'.repeat(26), '/Users/' + 'sample/private', 'someone@example.org',
  '?Signature=' + 'x'.repeat(22)])('refuses sensitive screenshot fixture %#', async value => {
  const url = () => 'http://localhost:3000';
  await expect(assertCaptureSafe({ url, evaluate: async () => value }, url())).rejects.toThrow(/^sensitive screenshot$/);
});
it('allows a demo address and rejects off-site pages', async () => {
  const url = () => 'http://localhost:3000';
  const page = { url, evaluate: async () => 'demo@qfmanju.ai' };
  await expect(assertCaptureSafe(page, url())).resolves.toBeUndefined();
  await expect(assertCaptureSafe(page, 'https://example.org')).rejects.toThrow('unexpected origin');
});
