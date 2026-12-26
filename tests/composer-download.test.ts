import { afterAll, beforeAll, expect, it } from 'vitest';
import { createServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadComposerMedia } from '@/lib/composer-download';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-download-'));
const server = createServer((req, res) => {
  switch (req.url) {
    case '/ok': return res.end('video');
    case '/next': return res.writeHead(302, { location: '/ok' }).end();
    case '/loop': return res.writeHead(307, { location: '/loop' }).end();
    case '/abort': {
      res.writeHead(200, { 'Content-Length': 99 });
      res.write('incomplete');
      setTimeout(() => res.destroy(), 10);
      return;
    }
    default: return res.writeHead(404).end();
  }
});
let base: string;
beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || !address) throw Error('missing port');
  base = 'http://127.0.0.1:' + address.port;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(root, { recursive: true, force: true });
});

it('waits for the final write after a relative redirect', async () => {
  const dest = path.join(root, 'redirect.mp4');
  await downloadComposerMedia(base + '/next', dest);
  expect(fs.readFileSync(dest, 'utf8')).toBe('video');
});
it('binds write failures before a missing directory reports ENOENT', async () => {
  const dest = path.join(root, 'missing', 'clip-1.mp4');
  await expect(downloadComposerMedia(base + '/ok', dest)).rejects.toMatchObject({ code: 'ENOENT' });
});
it('never opens a file when a request fails before a usable response', async () => {
  const dest = path.join(root, 'missing', 'clip-2.mp4');
  await expect(downloadComposerMedia(base + '/bad', dest)).rejects.toThrow('HTTP 404');
  await expect(downloadComposerMedia(base + '/loop', dest)).rejects.toThrow('redirects');
  expect(fs.existsSync(dest)).toBe(false);
});
it('removes partial output after an interrupted response and preserves previous content', async () => {
  const dest = path.join(root, 'known.mp4');
  fs.writeFileSync(dest, 'previous');
  await expect(downloadComposerMedia(base + '/abort', dest)).rejects.toThrow();
  expect(fs.readFileSync(dest, 'utf8')).toBe('previous');
  expect(fs.readdirSync(root).filter(name => name.endsWith('.part'))).toEqual([]);
});
