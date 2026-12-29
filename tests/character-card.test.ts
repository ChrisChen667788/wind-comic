import { it, expect, vi, afterEach } from 'vitest';
import { nanoid } from 'nanoid';
import sharp from 'sharp';
import { rm, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { db, now } from '@/lib/db';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { createAsset, updateAsset } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/character-card/route';
import { cardViews } from '@/lib/character-card';
import { TURNAROUND_VIEWS } from '@/lib/character-studio';
const actor = vi.hoisted(() => ({ sub: 'card-owner' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
const dirs: string[] = [];
afterEach(async () => {
  actor.sub = 'card-owner';
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
async function prepare() {
  const projectId = nanoid(),
    ctx = { params: Promise.resolve({ id: projectId }) };
  db.prepare(
    "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES('card-owner','card@example.invalid','','editor','member',?)",
  ).run(now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,'card-owner','Internal title','active',?,?)",
  ).run(projectId, now(), now());
  const dir = await mkdtemp(path.join(tmpdir(), 'wc-card-'));
  dirs.push(dir);
  const file = path.join(dir, 'sensitive-name.png'),
    bad = path.join(dir, 'private.png');
  await sharp({ create: { width: 24, height: 16, channels: 3, background: '#aa2211' } })
    .withExif({ IFD0: { Artist: 'private credit' } })
    .png()
    .toFile(file);
  await writeFile(bad, '<svg>Private</svg>');
  const privateData = 'https://example.invalid/private';
  const asset = await createAsset({
    projectId,
    type: 'character',
    name: 'private-name',
    data: { prompt: privateData },
    mediaUrls: [serveFilePathUrl(file), serveFilePathUrl(bad), privateData, serveFilePathUrl(file)],
  });
  const rights = async () => (await projectRights(projectId, 'public')).rows.sort((a, b) => a.slot - b.slot);
  const grant = async (i: number, scope = 'public', expires = '') =>
    expect(
      await setRights(projectId, { ...(await rights())[i], source: 'Internal contract', scope, expires }),
    ).toBe(200);
  const url = 'http://localhost/api/projects/' + projectId + '/character-card';
  const get = () => GET(new Request(url), ctx);
  const read = async () => (await get()).json();
  const post = (b: unknown) => POST(new Request(url, { method: 'POST', body: JSON.stringify(b) }), ctx);
  const args = async () => ({
    revision: (await read()).revision,
    index: 0,
    label: '角色 2',
    views: { front: 0, three_quarter: 1, side: 2, back: 3 },
    colors: { hair: '#00aaff' },
  });
  return { projectId, asset, file, get, read, post, grant, args };
}
it('matches the studio pose index', () => {
  expect(Object.keys(cardViews)).toEqual(TURNAROUND_VIEWS.map((v) => v.id));
});
it('exports only public local stills with sanitized names and metadata plus missing components', async () => {
  const f = await prepare();
  for (const n of [0, 1, 2]) await f.grant(n);
  const response = await f.post(await f.args());
  expect(response.status).toBe(200);
  expect(response.headers.get('X-Card-Images')).toBe('1');
  expect(response.headers.get('X-Card-Missing')).toBe('5');
  expect(response.headers.get('cache-control')).toContain('no-store');
  const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
  expect(Object.keys(zip).sort()).toEqual(['card.json', 'card.md', 'poses/front.webp']);
  const metadata = await sharp(zip['poses/front.webp']).metadata();
  expect(metadata.format).toBe('webp');
  expect(metadata.exif).toBeUndefined();
  const json = strFromU8(zip['card.json']),
    md = strFromU8(zip['card.md']);
  expect(json + md).not.toMatch(
    /private|serve-file|sensitive|example\.invalid|Internal contract|https?:|\/Users\//,
  );
  expect(json + md).not.toContain(f.asset.id);
  expect(md).toContain('poses/front.webp');
  expect(JSON.parse(json).colors[0]).toEqual({ label: '发色', value: '#00AAFF' });
  expect(JSON.parse(json).poses.map((p: { reason?: string }) => p.reason)).toEqual([
    undefined,
    '图片缺失、过大或格式不支持',
    '请先保存到本机',
    '未登记',
  ]);
});
it('rechecks scope and expiration and rejects stale downloads', async () => {
  const f = await prepare();
  await f.grant(0, 'commercial');
  const old = await f.args();
  expect((await f.read()).roles[0].slots[0].usable).toBe(true);
  await f.grant(0, 'internal');
  expect((await f.post(old)).status).toBe(409);
  expect((await f.post(await f.args())).headers.get('X-Card-Images')).toBe('0');
  await f.grant(0, 'public', '2001-01-01');
  expect((await f.read()).roles[0].slots[0].label).toBe('授权已到期');
  await f.grant(0);
  const ok = await f.args();
  await updateAsset(f.asset.id, { mediaUrls: ['https://example.invalid/new.png'] });
  expect((await f.post(ok)).status).toBe(409);
  expect((await f.read()).roles[0].slots[0].label).toBe('素材已替换');
});
it('renders a card with omissions if a permitted file disappears', async () => {
  const f = await prepare();
  await f.grant(0);
  const args = await f.args();
  await rm(f.file);
  const r = await f.post(args);
  expect(r.status).toBe(200);
  expect(r.headers.get('X-Card-Images')).toBe('0');
});
it('denies unsafe names, duplicate slots, content injection and foreign projects', async () => {
  const f = await prepare(),
    args = await f.args();
  for (const patch of [
    { index: -1 },
    { label: 'a@example.invalid' },
    { label: '../path' },
    { label: 'https://example.invalid' },
    { colors: { hair: '#AAAAAA\nlink' } },
    { colors: { prompt: 'x' } },
    { views: { front: 1, back: 1 } },
    { views: { front: 10 } },
    { views: { path: 0 } },
  ])
    expect((await f.post({ ...args, ...patch })).status).toBe(400);
  const other = await prepare();
  expect((await other.post(args)).status).toBe(409);
  actor.sub = 'stranger';
  expect((await f.get()).status).toBe(403);
  expect((await f.post(args)).status).toBe(403);
});

it.each([
  ['viewer', 403],
  ['commenter', 403],
  ['editor', 200],
] as const)('checks the current %s role for card export independently of preview', async (role, expected) => {
  const f = await prepare();
  await f.grant(0);
  const user = nanoid();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','reader','member',?)",
  ).run(user, user + '@example.invalid', now());
  db.prepare('INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)').run(
    nanoid(),
    f.projectId,
    user,
    role,
    now(),
  );
  actor.sub = user;
  expect((await f.get()).status).toBe(200);
  expect((await f.read()).canExport).toBe(expected === 200);
  const request = await f.args();
  const response = await f.post(request);
  expect(response.status).toBe(expected);
  expect(response.headers.get('Content-Disposition') !== null).toBe(expected === 200);
  db.prepare("UPDATE project_collaborators SET role='viewer' WHERE project_id=? AND user_id=?").run(
    f.projectId,
    user,
  );
  expect((await f.post(request)).status).toBe(403);
});

it('reports identical pictures in two authorized slots as a missing angle', async () => {
  const f = await prepare();
  await f.grant(0);
  await f.grant(3);
  const response = await f.post(await f.args());
  expect(response.status).toBe(200);
  const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
  expect(Object.keys(zip).sort()).toEqual(['card.json', 'card.md', 'poses/front.webp']);
  expect(JSON.parse(strFromU8(zip['card.json'])).poses[3].reason).toContain('重复');
  expect(response.headers.get('X-Card-Missing')).toBe('5');
});

it('withholds the entire card if the editor loses access while the still is read', async () => {
  const f = await prepare();
  await f.grant(0);
  const user = nanoid();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','reader','member',?)",
  ).run(user, user + '@example.invalid', now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(nanoid(), f.projectId, user, now());
  actor.sub = user;
  const media = await import('@/lib/handoff-media');
  const read = media.readLocalMedia;
  const spy = vi.spyOn(media, 'readLocalMedia').mockImplementationOnce(async (...args) => {
    const image = await read(...args);
    db.prepare("UPDATE project_collaborators SET role='viewer' WHERE project_id=? AND user_id=?").run(
      f.projectId,
      user,
    );
    return image;
  });
  try {
    const response = await f.post(await f.args());
    expect(spy).toHaveBeenCalledOnce();
    expect(response.status).toBe(403);
    expect(response.headers.has('content-disposition')).toBe(false);
  } finally {
    spy.mockRestore();
  }
});
