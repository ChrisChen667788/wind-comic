import { vi, expect, it, afterEach } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset, updateAsset } from '@/lib/repos/asset-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { brandEndCard, readBrands } from '@/lib/repos/brand-kits';
import { type BrandReport, type BrandSelection, brandLink } from '@/lib/brand-kits';
import { GET, PATCH } from '@/app/api/projects/[id]/brand-kits/route';
import { POST as workshop } from '@/app/api/projects/[id]/ad-workshop/route';
import { POST as choose } from '@/app/api/projects/[id]/ab-variant/choose/route';
import { GET as bundle } from '@/app/api/projects/[id]/publish-package/route';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
afterEach(() => vi.unstubAllGlobals());
async function setup() {
  const id = nanoid(),
    owner = nanoid(),
    viewer = nanoid();
  actor.sub = owner;
  for (const uid of [owner, viewer])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','Test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Test','completed',?,?)",
  ).run(id, owner, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(nanoid(), id, viewer, now());
  const mark = await createAsset({
    projectId: id,
    type: 'prop',
    name: 'mark',
    mediaUrls: ['https://example.invalid/mark.png'],
  });
  await createAsset({
    projectId: id,
    type: 'prop',
    name: 'font',
    mediaUrls: ['https://example.invalid/receipt.png'],
  });
  const rows = async () => (await projectRights(id, 'commercial')).rows;
  for (const row of await rows())
    expect(await setRights(id, { ...row, source: '委托证明', scope: 'commercial', expires: '' })).toBe(200);
  const refs = await rows();
  const spec = {
    client: '晴窗',
    brand: '南桥',
    product: '焙茶',
    color: '#3300cc',
    font: '样例字体',
    mark: brandLink(refs.find((r) => r.name === 'mark')!),
    license: brandLink(refs.find((r) => r.name === 'font')!),
    revision: 0,
  };
  const ctx = { params: Promise.resolve({ id }) },
    url = 'http://localhost/api/projects/' + id;
  const post = (body: unknown, method = 'POST') => new Request(url, { method, body: JSON.stringify(body) });
  const save = (data: unknown) => PATCH(post(data, 'PATCH'), ctx);
  const add = async () => {
    const res = await save(spec);
    expect(res.status).toBe(200);
    return (await res.json()) as BrandSelection;
  };
  const get = () => GET(new Request(url), ctx);
  const load = async () => (await (await get()).json()) as BrandReport;
  const pack = () => bundle(new Request(url + '/publish-package?platform=douyin'), ctx);
  const make = (brandKit: unknown) => workshop(post({ brandKit, endCard: { title: '不允许覆盖' } }), ctx);
  return { id, owner, viewer, save, add, load, get, spec, mark, ctx, pack, post, make };
}
it('keeps identical SKU names separate by brand, customer, and project and prevents silent overwrite', async () => {
  const a = await setup(),
    other = await setup();
  actor.sub = a.owner;
  const one = await a.add();
  for (const change of [{ brand: '山川' }, { client: '木屋' }, { product: '煎茶' }])
    expect((await a.save({ ...a.spec, ...change })).status).toBe(200);
  expect((await a.save({ ...a.spec, client: ' 晴窗 ' })).status).toBe(409);
  expect((await a.save({ ...a.spec, ...one, brand: '山川' })).status).toBe(409);
  expect((await a.save({ ...a.spec, mark: other.spec.mark, product: '新款' })).status).toBe(409);
  expect((await a.load()).kits).toHaveLength(4);
  expect(await brandEndCard(other.id, one)).toBeNull();
  expect(await brandEndCard(a.id, one)).toEqual({ title: '南桥', slogan: '焙茶', accentColor: '#3300CC' });
  expect(await deleteProjectCascade(a.id, a.owner)).toBe(true);
  expect((await readBrands(a.id)).kits).toEqual([]);
});
it('prints no private URL, rejects credentials, enforces view scope and permits no viewer updates', async () => {
  const a = await setup();
  for (const value of [
    null,
    { color: '#111' },
    { font: 'https://example.invalid' },
    { client: '../path' },
    { product: 'key=value' },
    { brand: '\u0000' },
    { license: a.spec.mark },
    { revision: -1 },
  ]) {
    expect((await a.save(value === null ? value : { ...a.spec, ...value })).status).toBe(400);
  }
  await a.add();
  actor.sub = a.viewer;
  const raw = await a.get();
  expect(raw.headers.get('cache-control')).toContain('no-store');
  expect(await raw.text()).not.toMatch(/example.invalid|委托证明/);
  expect((await a.load()).rights.editable).toBe(false);
  expect((await a.save(a.spec)).status).toBe(403);
  actor.sub = nanoid();
  expect([403, 404]).toContain((await a.get()).status);
});
it('only accepts one simultaneous edit and rejects stale selections before any paid step', async () => {
  const a = await setup(),
    one = await a.add();
  const results = await Promise.all(
    ['#111111', '#222222'].map((color) => a.save({ ...a.spec, ...one, color })),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  expect((await a.make(one)).status).toBe(409);
  expect((await a.make(null)).status).toBe(409);
  expect(network).not.toHaveBeenCalled();
});
it.each(['changed', 'limited', 'expired', 'renewed', 'removed'])(
  'invalidates %s references without rebinding to replacement files',
  async (kind) => {
    const a = await setup(),
      one = await a.add();
    if (kind === 'changed')
      await updateAsset(a.mark.id, { mediaUrls: ['https://example.invalid/new.png'] });
    else if (kind === 'removed') db.prepare('DELETE FROM project_assets WHERE id=?').run(a.mark.id);
    else
      expect(
        await setRights(a.id, {
          ...a.spec.mark,
          source: '新凭证',
          expires: kind === 'expired' ? '2000-01-01' : '',
          scope: kind === 'limited' ? 'public' : 'commercial',
        }),
      ).toBe(200);
    expect((await a.load()).kits[0].ready).toBe(false);
    expect(await brandEndCard(a.id, one)).toBeNull();
    expect((await a.save({ ...a.spec, ...one })).status).toBe(409);
    if (kind === 'renewed') {
      const updated = await a.save({ ...a.spec, ...one, mark: { ...a.spec.mark, revision: 2 } });
      expect(updated.status).toBe(200);
      expect(await brandEndCard(a.id, await updated.json())).toMatchObject({ title: a.spec.brand });
    }
  },
);
it('uses only the selected card and stops before packaging when its approval changes during hooks', async () => {
  const a = await setup(),
    one = await a.add();
  let sent: unknown;
  const network = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/hook-ideas')) {
      expect((await a.save({ ...a.spec, ...one, color: '#888888' })).status).toBe(200);
      return Response.json({ ok: true, hooks: ['A'] });
    }
    sent = JSON.parse(String(options.body));
    return Response.json({ ok: false }, { status: 409 });
  });
  vi.stubGlobal('fetch', network);
  expect((await a.make(one)).status).toBe(409);
  expect(network).toHaveBeenCalledTimes(2);
  expect(sent).toMatchObject({
    brandKit: one,
    endCard: { title: '南桥', slogan: '焙茶', accentColor: '#3300CC' },
  });
});
it('never offers or promotes a different brand run from an earlier cut', async () => {
  const a = await setup(),
    one = await a.add();
  const active = { ...one, run: 'new' },
    old = { ...one, run: 'old' };
  const movie = async (type: string, n: number, brandRun?: unknown) =>
    createAsset({
      projectId: a.id,
      type,
      name: type + n,
      shotNumber: n,
      mediaUrls: ['https://example.invalid/' + n + '.mp4'],
      data: { hookTitle: 'Test', brandRun },
    });
  await movie('final_video', 0, active);
  await movie('ab_variant', 1, old);
  await movie('ab_variant', 2, active);
  await movie('ab_variant', 3);
  await createAsset({
    projectId: a.id,
    type: 'publish_copy',
    name: '旧标题',
    data: { titles: ['不得复用'] },
  });
  await createAsset({
    projectId: a.id,
    type: 'chosen-cover',
    name: '旧封面',
    mediaUrls: ['https://example.invalid/previous.png'],
  });
  await createAsset({
    projectId: a.id,
    type: 'distribution',
    name: '上一款',
    data: { platforms: [{ platform: 'douyin', titles: ['旧款'] }] },
  });
  const pack = await a.pack();
  const result = await pack.clone().json();
  expect(result).toMatchObject({
    title: '南桥 · 焙茶',
    cover: { url: null },
    publishCopy: { titles: ['南桥 · 焙茶'] },
  });
  expect(JSON.stringify(result)).not.toMatch(/previous.png|旧款|不得复用/);
  expect(pack.status).toBe(200);
  expect((await pack.json()).abVariants.map((v: { variant: number }) => v.variant)).toEqual([2]);
  for (const pick of [
    { variant: 1, brandRun: active },
    { variant: 2, brandRun: old },
    { variant: 2 },
    { variant: 3 },
  ])
    expect((await choose(a.post(pick), a.ctx)).status).toBe(409);
  expect((await choose(a.post({ variant: 2, brandRun: active }), a.ctx)).status).toBe(200);
  expect((await a.save({ ...a.spec, ...one, color: '#ffeedd' })).status).toBe(200);
  expect((await a.pack()).status).toBe(409);
  expect((await choose(a.post({ variant: 2, brandRun: active }), a.ctx)).status).toBe(409);
});
