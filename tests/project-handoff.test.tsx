import { beforeEach, afterEach, expect, vi, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import sharp from 'sharp';
import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { db, now } from '@/lib/db';
import { nanoid } from 'nanoid';
import { GET } from '@/app/api/projects/[id]/handoff/route';
import { listProjectAssets, createAsset } from '@/lib/repos/asset-repo';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { buildHandoff, PackageLimit } from '@/lib/project-handoff';
import { HandoffDownload } from '@/components/project/handoff-download';

const session = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (session.sub ? session : null) }));
let projectId: string, root: string;
const call = (media = false) =>
  GET(new Request('http://localhost/api/projects/' + projectId + '/handoff' + (media ? '?media=1' : '')), {
    params: Promise.resolve({ id: projectId }),
  });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wc-test-pack-'));
  projectId = nanoid();
  session.sub = nanoid();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','name','member',?)",
  ).run(session.sub, session.sub + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'private','active',?,?)",
  ).run(projectId, session.sub, now(), now());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});
it('uses a narrow script allowlist, omits config and external links and never writes to the project', async () => {
  vi.stubEnv('TEST_API_KEY', 'test-secret-value');
  const net = vi.fn();
  vi.stubGlobal('fetch', net);
  await createAsset({
    projectId,
    type: 'script',
    name: '剧本',
    data: {
      title: '剧本',
      synopsis: 'https://example.invalid/private',
      unknown: 'private',
      shots: [
        {
          shotNumber: 1,
          dialogue: '台词',
          sceneDescription: '私人 test-secret-value',
          action: 'API_KEY=abcdef',
          characters: ['演员', 'me@example.invalid'],
          prompt: 'private',
        },
      ],
    },
  });
  await createAsset({ projectId, type: 'script', name: 'script-en', data: { title: 'private', shots: [] } });
  await createAsset({
    projectId,
    type: 'character',
    name: '演员',
    data: { prompt: 'private' },
    mediaUrls: ['https://media.invalid/test'],
  });
  const before = await listProjectAssets(projectId);
  const r = await call();
  expect(r.status).toBe(200);
  expect(r.headers.get('cache-control')).toContain('no-store');
  expect(r.headers.get('x-handoff-included')).toBe('0');
  const zip = unzipSync(new Uint8Array(await r.arrayBuffer()));
  expect(Object.keys(zip)).toEqual(['project.json']);
  const raw = Buffer.from(zip['project.json']).toString();
  expect(raw).not.toMatch(/private|https|example|prompt|unknown|secret|API_KEY|@/);
  expect(raw).not.toContain(projectId);
  expect(JSON.parse(raw)).toMatchObject({
    title: '剧本',
    withheld: 4,
    shots: [{ number: 1, dialogue: '台词', characters: ['演员'] }],
    media: [{ state: 'excluded' }],
  });
  const extra = { ...before.find((r) => r.type === 'character')!, name: 'unrelated', project_id: 'another' };
  const { index } = await buildHandoff(projectId, [...before, extra], true);
  expect(index.media).toHaveLength(1);
  expect(index.media[0].state).toBe('external');
  expect(net).not.toHaveBeenCalled();
  expect(await listProjectAssets(projectId)).toEqual(before);
});
it('cleans image metadata, deduplicates identical files and explains missing or unsigned sources', async () => {
  const file = join(root, 'private-name.jpg');
  await sharp({ create: { width: 28, height: 26, channels: 3, background: '#f30' } })
    .withExif({ IFD0: { Artist: 'private-author' } })
    .jpeg()
    .toFile(file);
  const original = readFileSync(file);
  const ref = serveFilePathUrl(file);
  await createAsset({
    projectId,
    type: 'video',
    name: 'old',
    shotNumber: 1,
    mediaUrls: ['/api/serve-file?path=' + encodeURIComponent(file)],
  });
  await createAsset({
    projectId,
    type: 'storyboard',
    name: 'private',
    shotNumber: 1,
    mediaUrls: [ref, ref, serveFilePathUrl(file + 'gone')],
  });
  const response = await call(true);
  expect(response.status).toBe(200);
  const data = unzipSync(new Uint8Array(await response.arrayBuffer()));
  expect(Object.keys(data)).toHaveLength(2);
  const meta = JSON.parse(Buffer.from(data['project.json']).toString());
  const files = meta.media.filter((f: any) => f.state === 'ready');
  expect(files).toHaveLength(2);
  expect(meta.media.filter((f: any) => f.state === 'missing')).toHaveLength(2);
  const image = data[files[0].file];
  expect(files[0].file).toMatch(/^media\/[a-f0-9]{64}\.webp$/);
  expect(createHash('sha256').update(image).digest('hex')).toBe(files[0].sha256);
  expect((await sharp(image).metadata()).exif).toBeUndefined();
  expect(Buffer.from(image).includes('private-author')).toBe(false);
  expect(JSON.stringify(meta)).not.toMatch(/private|sig=|serve-file/);
  expect(readFileSync(file)).toEqual(original);
});
it('drops unknown media instead of copying it verbatim', async () => {
  const file = join(root, 'note.png');
  writeFileSync(file, 'private configuration');
  await createAsset({
    projectId,
    type: 'storyboard',
    name: 'demo',
    shotNumber: 1,
    mediaUrls: [serveFilePathUrl(file)],
  });
  const { index } = await buildHandoff(projectId, await listProjectAssets(projectId), true);
  expect(index.media).toMatchObject([{ state: 'unsupported' }]);
});
it('rejects an ambiguous script and limits the number of attachments', async () => {
  await createAsset({
    projectId,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1 }, { shotNumber: 1 }] },
  });
  expect((await call()).status).toBe(409);
  const one = (await listProjectAssets(projectId))[0];
  await expect(
    buildHandoff(
      projectId,
      [{ ...one, type: 'audio', media_urls: JSON.stringify(Array(257).fill(null)) }],
      false,
    ),
  ).rejects.toBeInstanceOf(PackageLimit);
});
it.each([
  ['', 401],
  ['outsider', 403],
] as const)('applies access checks for %s', async (sub, status) => {
  session.sub = sub;
  expect((await call(true)).status).toBe(status);
});
it('only adds media with consent and clears an old download when the option changes', async () => {
  const network = vi.fn(
    async () =>
      new Response(new Uint8Array([1, 2]), {
        headers: { 'content-type': 'application/zip', 'X-Handoff-Omitted': '1' },
      }),
  );
  vi.stubGlobal('fetch', network);
  render(<HandoffDownload projectId="a b" />);
  fireEvent.click(screen.getByText('只读交接包'));
  fireEvent.click(screen.getByText('准备交接包'));
  await screen.findByText('下载 ZIP');
  expect(network).toHaveBeenCalledWith('/api/projects/a%20b/handoff?media=0', expect.anything());
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.queryByText('下载 ZIP')).toBeNull();
  fireEvent.click(screen.getByText('准备交接包'));
  await screen.findByText('下载 ZIP');
  expect(network).toHaveBeenCalledWith('/api/projects/a%20b/handoff?media=1', expect.anything());
});

it('counts unique cleaned files against the budget, including when a repeated reference arrives last', async () => {
  const dir = join(root, 'frame.png');
  const twin = join(root, 'another.png');
  const image = sharp({ create: { width: 12, height: 12, channels: 3, background: '#123' } });
  await image.png().toFile(dir);
  writeFileSync(twin, readFileSync(dir));
  const ref = serveFilePathUrl(dir);
  await createAsset({
    projectId,
    type: 'storyboard',
    name: 'scene',
    shotNumber: 1,
    mediaUrls: [ref, serveFilePathUrl(twin), ref],
  });
  const rows = await listProjectAssets(projectId);
  const { index } = await buildHandoff(projectId, rows, true);
  const first = index.media[0];
  if (first.state !== 'ready') throw Error('fixture');
  const { handoffLimits } = await import('@/lib/handoff-format');
  const old = handoffLimits.total;
  try {
    handoffLimits.total = first.bytes;
    const full = await buildHandoff(projectId, rows, true);
    expect(full.index.media.map((x) => x.state)).toEqual(['ready', 'ready', 'ready']);
    expect(Object.keys(unzipSync(full.zip))).toHaveLength(2);
    handoffLimits.total = first.bytes - 1;
    expect((await buildHandoff(projectId, rows, true)).index.media.map((x) => x.state)).toEqual([
      'too-large',
      'too-large',
      'too-large',
    ]);
  } finally {
    handoffLimits.total = old;
  }
});
it('withholds platform paths adjacent to punctuation and values split with invisible characters', async () => {
  await createAsset({
    projectId,
    type: 'script',
    name: '剧本',
    data: {
      title: '路径：/Users/example/素材',
      synopsis: '参考：/home/demo/notes',
      shots: [
        {
          shotNumber: 1,
          action: '图：/var/tmp/文件',
          dialogue: '请读出我的台词',
          sceneDescription: 'api_\u200bkey=example',
        },
      ],
    },
  });
  const { index } = await buildHandoff(projectId, await listProjectAssets(projectId), false);
  expect(index).toMatchObject({
    title: '',
    synopsis: '',
    withheld: 4,
    shots: [{ action: '', dialogue: '请读出我的台词', description: '' }],
  });
});
