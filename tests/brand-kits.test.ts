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

import {
  GET as factsGET,
  PATCH as factsPATCH,
} from '@/app/api/projects/[id]/brand-kits/[kitId]/facts/route';
import type { FactSheet } from '@/lib/product-facts';
import { approvedDescription } from '@/lib/repos/product-facts';
async function factFixture() {
  const a = await setup(),
    pick = await a.add();
  const ctx = { params: Promise.resolve({ id: a.id, kitId: pick.id }) };
  const src = await createAsset({
    projectId: a.id,
    type: 'prop',
    name: '样品检测记录',
    mediaUrls: ['https://example.invalid/report.png'],
  });
  const source = (await a.load()).rights.rows.find((r) => r.name === '样品检测记录')!;
  expect(await setRights(a.id, { ...source, source: '内审', scope: 'internal', expires: '' })).toBe(200);
  const evidence = (await a.load()).rights.rows.find((r) => r.name === '样品检测记录')!;
  await createAsset({
    projectId: a.id,
    type: 'final_video',
    name: '本轮成片',
    mediaUrls: ['https://example.invalid/out.mp4'],
    data: { brandRun: { ...pick, run: 'current' } },
  });
  const patch = async (value: object) =>
    (await factsPATCH(a.post({ ...value, kitRevision: pick.revision }, 'PATCH'), ctx)).status;
  const read = async (revision = 1) =>
    factsGET(new Request('http://localhost/facts?revision=' + revision), ctx);
  const sheet = async () => (await (await read()).json()) as FactSheet;
  const page = async () => await (await a.pack()).json();
  const draft = {
    action: 'save',
    kind: 'parameter',
    text: '净含量 300 克',
    scope: '家庭装',
    proof: brandLink(evidence),
    revision: 0,
  };
  const submit = async () => {
    expect(await patch(draft)).toBe(200);
    const id = (await sheet()).rows[0].id;
    expect(await patch({ action: 'approve', id, revision: 1 })).toBe(200);
    return id;
  };
  return { ...a, pick, src, evidence, draft, patch, read, sheet, page, submit };
}
it('keeps claims without a source pending even if the submitted draft contains fake approval metadata', async () => {
  const a = await factFixture();
  expect(
    await a.patch({ ...a.draft, kind: 'claim', proof: undefined, approvedBy: a.owner, approvedAt: now() }),
  ).toBe(200);
  const s = await a.sheet();
  expect(s.rows[0].status).toBe('noProof');
  expect(await a.patch({ id: s.rows[0].id, revision: 1, action: 'approve' })).toBe(409);
  expect((await a.page()).description).toBe('');
  actor.sub = a.viewer;
  expect((await a.sheet()).rows).toEqual([]);
  expect(await a.patch(a.draft)).toBe(403);
});
it('checks producer approval at export, omits links and actor IDs, and withdraws the entire scoped claim', async () => {
  const a = await factFixture(),
    id = await a.submit();
  const page = await a.page();
  expect(page.description).toBe('净含量 300 克（家庭装）');
  expect(page.copyText).toContain(page.description);
  expect(JSON.stringify(page)).not.toContain(a.owner);
  expect(JSON.stringify(page)).not.toMatch(/样品检测记录|report.png|内审/);
  actor.sub = a.viewer;
  const view = await a.sheet();
  expect(view.rows[0].proof).toBeUndefined();
  expect(view.rows[0].approvedAt).toBeTruthy();
  actor.sub = a.owner;
  expect(await a.patch({ action: 'remove', id, revision: 2 })).toBe(409);
  expect(await a.patch({ action: 'withdraw', id, revision: 2 })).toBe(200);
  expect((await a.sheet()).rows[0].status).toBe('withdrawn');
  expect((await a.page()).description).toBe('');
  expect(await a.patch({ action: 'approve', id, revision: 3 })).toBe(409);
});
it('separates editor and producer, protects approvals and rejects stale writes', async () => {
  const a = await factFixture();
  db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
    a.id,
    a.viewer,
  );
  actor.sub = a.viewer;
  expect(await a.patch(a.draft)).toBe(200);
  const id = (await a.sheet()).rows[0].id,
    approve = { action: 'approve', revision: 1, id };
  expect(await a.patch(approve)).toBe(403);
  actor.sub = a.owner;
  expect((await Promise.all([a.patch(approve), a.patch(approve)])).sort()).toEqual([200, 409]);
  actor.sub = a.viewer;
  expect(await a.patch({ ...a.draft, revision: 2, id })).toBe(403);
  actor.sub = a.owner;
  expect(await a.patch({ ...a.draft, revision: 2, id, text: '净含量 305 克' })).toBe(200);
  expect((await a.sheet()).rows[0].status).toBe('pending');
  expect((await a.page()).description).toBe('');
});
it.each(['replace', 'expire', 'remove', 'renew', 'rebrand'])(
  'drops approved copy when the evidence changes: %s',
  async (event) => {
    const a = await factFixture();
    await a.submit();
    if (event === 'replace')
      await updateAsset(a.src.id, { mediaUrls: ['https://example.invalid/revision.png'] });
    else if (event === 'remove') db.prepare('DELETE FROM project_assets WHERE id=?').run(a.src.id);
    else if (event === 'rebrand') {
      expect((await a.save({ ...a.spec, ...a.pick, color: '#005533' })).status).toBe(200);
      expect((await a.read()).status).toBe(409);
      expect((await (await a.read(2)).json()).rows[0].status).toBe('kit');
      expect((await a.pack()).status).toBe(409);
      return;
    } else
      expect(
        await setRights(a.id, {
          ...a.evidence,
          scope: 'internal',
          source: '更新记录',
          expires: event === 'expire' ? '2001-01-01' : '',
        }),
      ).toBe(200);
    expect((await a.sheet()).rows[0].status).toBe('stale');
    expect((await a.page()).description).toBe('');
  },
);
it('rejects invalid and cross-project references and keeps unsupported language out of copy', async () => {
  const a = await factFixture(),
    other = await factFixture();
  actor.sub = a.owner;
  for (const invalid of [
    { text: 'https://example.invalid' },
    { scope: ' ' },
    { text: 'key=sample' },
    { kind: '__proto__' },
    { text: 'x\nheader' },
  ])
    expect(await a.patch({ ...a.draft, ...invalid })).toBe(400);
  expect(await a.patch({ ...a.draft, proof: other.draft.proof })).toBe(409);
  expect(await a.patch({ ...a.draft, text: '全网第一' })).toBe(200);
  const sheet = await a.sheet();
  expect(sheet.rows[0].status).toBe('blocked');
  expect(await a.patch({ action: 'approve', revision: 1, id: sheet.rows[0].id })).toBe(409);
  expect((await a.page()).description).toBe('');
});
it('does not shorten a limitation or reuse approval when switching to another product', async () => {
  const a = await factFixture();
  await a.submit();
  expect(await approvedDescription(a.id, a.pick, 8)).toEqual({ description: '', excluded: 1 });
  const next = await (await a.save({ ...a.spec, product: '小瓶装' })).json();
  expect(await approvedDescription(a.id, next, 200)).toEqual({ description: '', excluded: 0 });
  expect(await deleteProjectCascade(a.id, a.owner)).toBe(true);
  expect(
    db.prepare('SELECT revision FROM project_fact_sheets WHERE project_id=?').get(a.id),
  ).toBeUndefined();
});

import {
  GET as lockGet,
  POST as lockPost,
} from '@/app/api/projects/[id]/brand-kits/[kitId]/protection/route';
import { countChangedPixels, renderProductBackdrop } from '@/lib/repos/product-protection';
import { validProductBox, dragProductBox } from '@/lib/product-protection';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
const shape = { width: 23, height: 17 };
const area = { left: 5, top: 4, width: 13, height: 9 };
it('counts an alpha-only edit, rejects a size change and checks reverse and out-of-bounds drags', async () => {
  const raw = Buffer.alloc(23 * 17 * 4, 255),
    edited = Buffer.from(raw);
  edited[(5 + 4 * 23) * 4 + 3] = 254;
  expect(countChangedPixels(raw, edited, shape, area)).toBe(1);
  expect(() => countChangedPixels(raw, edited.subarray(4), shape, area)).toThrow();
  expect(dragProductBox({ x: 1.2, y: 0.9 }, { x: -0.1, y: 0.1 }, shape)).toEqual({
    left: 0,
    top: 1,
    width: 23,
    height: 15,
  });
  for (const bad of [
    { width: 0 },
    { width: 18.2 },
    { top: -1 },
    { left: 12 },
    { left: 0, top: 0, ...shape },
  ])
    expect(validProductBox({ ...area, ...bad }, shape)).toBe(false);
  await expect(renderProductBackdrop(raw, shape, area, '#1234567')).rejects.toThrow();
});
it.each(['#FFC066', '#042879'])(
  'keeps all channels of the packaging and only replaces background pixels with %s',
  async (color) => {
    const raw = Buffer.from(Array.from({ length: 23 * 17 * 4 }, (_, i) => i % 251));
    const png = await renderProductBackdrop(raw, shape, area, color);
    const out = await sharp(png).ensureAlpha().raw().toBuffer();
    const fill = Buffer.from(color.substring(1) + 'ff', 'hex');
    for (let y = 0; y < 17; y++)
      for (let x = 0; x < 23; x++) {
        const i = 4 * (x + y * 23);
        expect(out.subarray(i, i + 4)).toEqual(
          x >= 5 && x < 18 && y >= 4 && y < 13 ? raw.subarray(i, i + 4) : fill,
        );
      }
  },
);
it('binds each physical product, box and kit revision to the approved version and removes image metadata', async () => {
  const a = await setup(),
    first = await a.add(),
    second = await (await a.save({ ...a.spec, product: '煎茶' })).json();
  const folder = await mkdtemp(join(tmpdir(), 'product-protection-'));
  try {
    const ctx = (kitId: string) => ({ params: Promise.resolve({ id: a.id, kitId }) });
    const send = (kit: string, v: unknown) => lockPost(a.post(v), ctx(kit));
    const run = async (kit: string, color: string) => {
      const dst = join(folder, kit.slice(0, 12) + '.png');
      await sharp({ create: { ...shape, channels: 3, background: color } })
        .withExif({ IFD0: { Artist: 'private-fixture' } })
        .png()
        .toFile(dst);
      await createAsset({ projectId: a.id, type: 'prop', name: color, mediaUrls: [serveFilePathUrl(dst)] });
      const asset = async () => (await a.load()).rights.rows.find((r) => r.name === color)!;
      expect(
        await setRights(a.id, { ...(await asset()), source: '内部原件', scope: 'commercial', expires: '' }),
      ).toBe(200);
      const input = { kitId: kit, revision: 0, kitRevision: 1, asset: brandLink(await asset()) };
      const preview = await send(kit, { ...input, action: 'preview' });
      expect(preview.status).toBe(200);
      expect(preview.headers.get('cache-control')).toContain('no-store');
      const digest = preview.headers.get('X-Source-Digest');
      expect((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).exif).toBeUndefined();
      const approve = { ...input, action: 'approve', box: area, digest, ...shape };
      const commits = await Promise.all([send(kit, approve), send(kit, approve)]);
      expect(commits.map((r) => r.status).sort()).toEqual([200, 409]);
      const output = { ...approve, action: 'render', revision: 1, color: '#102030' };
      const response = await send(kit, output);
      expect(response.status).toBe(200);
      expect(response.headers.get('X-Verified-Pixels')).toBe('117');
      const img = sharp(Buffer.from(await response.arrayBuffer()));
      expect((await img.metadata()).exif).toBeUndefined();
      const pixels = await img.raw().toBuffer();
      expect(pixels.subarray(0, 4)).toEqual(Buffer.from('102030ff', 'hex'));
      const index = (area.left + area.top * shape.width) * 4;
      expect(pixels.subarray(index, index + 4)).toEqual(Buffer.from(color.slice(1) + 'ff', 'hex'));
      return { dst, output };
    };
    const one = await run(first.id, '#00ff77'),
      two = await run(second.id, '#ff1177');
    expect((await send(second.id, one.output)).status).toBe(409);
    expect((await send(first.id, { ...one.output, width: 22 })).status).toBe(409);
    expect((await send(first.id, { ...one.output, box: { ...area, width: 10 } })).status).toBe(409);
    actor.sub = a.viewer;
    expect((await lockGet(new Request('http://localhost'), ctx(first.id))).status).toBe(403);
    expect((await send(first.id, one.output)).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
      a.id,
      a.viewer,
    );
    expect((await send(first.id, { ...one.output, action: 'approve' })).status).toBe(403);
    expect((await send(first.id, one.output)).status).toBe(200);
    actor.sub = a.owner;
    await writeFile(
      one.dst,
      await sharp({ create: { ...shape, channels: 3, background: '#123456' } })
        .png()
        .toBuffer(),
    );
    expect((await send(first.id, one.output)).status).toBe(409);
    expect((await send(second.id, two.output)).status).toBe(200);
    expect((await a.save({ ...a.spec, product: '煎茶', ...second, color: '#3C0151' })).status).toBe(200);
    expect((await send(second.id, two.output)).status).toBe(409);
    const remote = vi.fn();
    vi.stubGlobal('fetch', remote);
    expect((await send(first.id, { ...one.output, action: 'preview', asset: a.spec.mark })).status).toBe(
      400,
    );
    expect(remote).not.toHaveBeenCalled();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

import { POST as importProductImage } from '@/app/api/projects/[id]/product-images/route';
it('imports a device photo without forwarding it, strips metadata and requires a fresh rights review', async () => {
  const a = await setup(),
    pick = await a.add();
  const remote = vi.fn();
  vi.stubGlobal('fetch', remote);
  const image = await sharp({ create: { width: 31, height: 25, channels: 3, background: '#801782' } })
    .withExif({ IFD0: { Artist: 'fixture-private' } })
    .png()
    .toBuffer();
  const upload = (role = 'packaging', type = 'image/png', data = image, size = data.length) =>
    importProductImage(
      new Request('http://localhost/api/projects/' + a.id + '/product-images?role=' + role, {
        method: 'POST',
        headers: { 'content-type': type, 'content-length': String(size) },
        body: new Uint8Array(data),
      }),
      a.ctx,
    );
  actor.sub = a.viewer;
  expect((await upload()).status).toBe(403);
  actor.sub = a.owner;
  expect((await upload('__proto__')).status).toBe(400);
  expect((await upload('packaging', 'application/octet-stream')).status).toBe(415);
  expect((await upload('packaging', 'image/png', image, 25 * 1024 ** 2)).status).toBe(413);
  expect((await upload('packaging', 'image/png', Buffer.from('bad'))).status).toBe(400);
  const res = await upload();
  expect(res.status).toBe(201);
  expect(await res.text()).not.toMatch(/private|serve-file|http:/);
  const row = async () => (await a.load()).rights.rows.find((r) => r.name.startsWith('包装原件 · '))!;
  expect((await row()).state).not.toBe('ok');
  const preview = async () =>
    lockPost(
      a.post({
        action: 'preview',
        kitId: pick.id,
        revision: 0,
        kitRevision: 1,
        asset: brandLink(await row()),
      }),
      { params: Promise.resolve({ id: a.id, kitId: pick.id }) },
    );
  expect((await preview()).ok).toBe(false);
  expect(
    await setRights(a.id, { ...(await row()), source: '内部原件', scope: 'commercial', expires: '' }),
  ).toBe(200);
  const response = await preview();
  expect(response.status).toBe(200);
  const meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  expect(meta.exif).toBeUndefined();
  expect([meta.width, meta.height]).toEqual([31, 25]);
  expect(remote).not.toHaveBeenCalled();
});

import { GET as viewGet, POST as viewPost } from '@/app/api/projects/[id]/brand-kits/[kitId]/views/route';
import type { ViewReport } from '@/lib/product-views';
async function withPhotos(run: (h: Awaited<ReturnType<typeof photoSetup>>) => Promise<void>) {
  const tmp = await mkdtemp(join(tmpdir(), 'photo-views-'));
  try {
    await run(await photoSetup(tmp));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
async function photoSetup(tmp: string) {
  const a = await setup(),
    pick = await a.add();
  const ctx = (kitId = pick.id) => ({ params: Promise.resolve({ id: a.id, kitId }) });
  const read = async () =>
    (await (await viewGet(new Request('http://localhost'), ctx())).json()) as ViewReport;
  const send = (input: unknown, kit?: string) => viewPost(a.post(input), ctx(kit));
  const board = await createAsset({
    projectId: a.id,
    type: 'storyboard',
    name: 'A',
    shotNumber: 1,
    data: { scene: 's' },
  });
  await createAsset({ projectId: a.id, type: 'storyboard', name: 'B', shotNumber: 2 });
  const write = async (n: number, color: string) => {
    const file = join(tmp, n + '.png');
    await sharp({ create: { width: 6, height: 7, channels: 3, background: color } })
      .png()
      .toFile(file);
    return file;
  };
  for (const [n, color] of ['#307152', '#012345', '#DD5599', '#323232', '#112200', '#e6a699'].entries()) {
    const url = serveFilePathUrl(await write(n, color));
    await createAsset({
      projectId: a.id,
      type: 'prop',
      name: 'photo' + n,
      mediaUrls: [url],
      data:
        n === 4 ? { productImage: 'packaging' } : n === 5 ? { generated: true } : { productImage: 'photo' },
    });
  }
  const rights = async () => (await a.load()).rights.rows.filter((r) => r.name.startsWith('photo'));
  for (const row of await rights())
    expect(await setRights(a.id, { ...row, source: '实物拍摄', scope: 'commercial', expires: '' })).toBe(200);
  const base = { kitId: pick.id, kitRevision: 1, revision: 0, angle: 'front' };
  const approve = async (angle: string, index: number) => {
    const s = await read(),
      asset = s.photos.find((p) => p.name === 'photo' + index)!;
    const body = { ...base, revision: s.revision, asset, angle };
    const res = await send({ ...body, action: 'preview' });
    expect(res.status).toBe(200);
    return { ...body, digest: res.headers.get('X-Source-Digest'), action: 'approve', attest: true };
  };
  return { a, pick, ctx, board, read, send, write, rights, base, approve };
}
it('requires an approved photo per angle, with one independent assignment per current shot', () =>
  withPhotos(async ({ read, send, approve, base, a, ctx, board, rights }) => {
    const start = await read();
    expect(start.photos).toHaveLength(4);
    expect(start.boards.map((b) => b.shot)).toEqual([1, 2]);
    expect(JSON.stringify(start)).not.toMatch(/serve-file|http:|photo-views-/);
    const first = { ...base, board: start.boards[0], action: 'assign' };
    expect((await send({ ...first, angle: 'back' })).status).toBe(409);
    expect((await send({ ...first, angle: 'constructor' })).status).toBe(400);
    expect(
      (
        await send({
          ...base,
          action: 'preview',
          asset: brandLink((await rights()).find((r) => r.name === 'photo5')!),
        })
      ).status,
    ).toBe(409);
    const front = await approve('front', 0);
    expect((await send({ ...front, attest: false })).status).toBe(409);
    expect((await send({ ...front, digest: 'changed' })).status).toBe(409);
    expect((await Promise.all([send(front), send(front)])).map((v) => v.status).sort()).toEqual([200, 409]);
    expect((await send({ ...front, revision: 1, angle: 'back' })).status).toBe(400);
    for (const [index, angle] of ['side', 'back', 'detail'].entries())
      expect((await send(await approve(angle, index + 1))).status).toBe(200);
    const byAngle = await read();
    expect(Object.keys(byAngle.views)).toHaveLength(4);
    expect((await send({ ...first, revision: 4, board: { ...first.board, shot: 2 } })).status).toBe(409);
    actor.sub = a.viewer;
    expect((await viewGet(new Request('http://localhost'), ctx())).status).toBe(403);
    expect((await send({ ...first, revision: 4 })).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
      a.id,
      a.viewer,
    );
    expect((await send({ ...front, revision: 4 })).status).toBe(403);
    expect((await send({ ...first, action: 'remove', revision: 4 })).status).toBe(403);
    expect((await send({ ...first, revision: 4 })).status).toBe(200);
    expect((await send({ ...first, angle: 'back', board: start.boards[1], revision: 5 })).status).toBe(200);
    expect((await read()).boards.map((b) => b.angle)).toEqual(['front', 'back']);
    actor.sub = a.owner;
    expect(await (await send({ ...front, revision: 6 })).json()).toEqual({ revision: 6 });
    actor.sub = a.viewer;
    const dl = { ...first, action: 'download', revision: 6 };
    expect((await send({ ...dl, angle: 'back' })).status).toBe(409);
    const res = await send(dl);
    expect(res.headers.get('X-Source-Digest')).toBe(front.digest);
    expect(
      (
        await sharp(Buffer.from(await res.arrayBuffer()))
          .raw()
          .toBuffer()
      ).subarray(0, 4),
    ).toEqual(Buffer.from('307152ff', 'hex'));
    await updateAsset(board.id, { data: { scene: 'new' } });
    expect((await send(dl)).status).toBe(409);
    expect((await read()).boards[0].expired).toBe(true);
    expect((await send({ ...dl, angle: 'back', board: start.boards[1] })).status).toBe(200);
    actor.sub = a.owner;
    expect((await send({ ...dl, action: 'remove', angle: 'back' })).status).toBe(200);
    expect((await read()).boards[1].angle).toBeUndefined();
    expect((await read()).views.back).toBeUndefined();
    expect(
      (await send({ ...first, action: 'clear', board: (await read()).boards[0], revision: 7 })).status,
    ).toBe(200);
    expect((await read()).boards[0].expired).toBeUndefined();
  }));
it('cannot inherit another SKU or silently reuse a changed photo, license or product version', () =>
  withPhotos(async ({ a, send, approve, base, write, read, rights }) => {
    const second = await (await a.save({ ...a.spec, product: '新款' })).json();
    const photo = await approve('front', 0);
    expect((await send(photo, second.id)).status).toBe(409);
    expect((await send(photo)).status).toBe(200);
    const board = (await read()).boards[0];
    const target = { ...base, board, revision: 1 };
    expect((await send({ ...target, action: 'assign' })).status).toBe(200);
    const dl = { ...target, revision: 2, action: 'download' };
    await write(0, '#815432');
    expect((await send(dl)).status).toBe(409);
    expect((await read()).views.front?.current).toBe(false);
    expect((await read()).boards[0].expired).toBe(true);
    expect((await send(await approve('front', 0))).status).toBe(200);
    expect((await read()).boards[0].angle).toBeUndefined();
    const row = (await rights()).find((r) => r.name === 'photo0')!;
    expect(await setRights(a.id, { ...row, source: '修订', scope: 'commercial', expires: '' })).toBe(200);
    expect((await send({ ...target, revision: 3, action: 'assign' })).status).toBe(409);
    expect((await a.save({ ...a.spec, id: base.kitId, revision: 1, color: '#BCC881' })).status).toBe(200);
    expect((await read()).views).toEqual({});
    expect((await send({ ...target, revision: 3, action: 'inspect' })).status).toBe(409);
    expect(await deleteProjectCascade(a.id, a.owner)).toBe(true);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM project_product_views WHERE project_id=?').get(a.id),
    ).toEqual({ n: 0 });
  }));

import { GET as openings, POST as buildOpenings } from '@/app/api/projects/[id]/opening-lab/route';
import { decodedSequence } from '@/lib/render-experiment';
import { unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { runFfmpeg } from '@/lib/ffmpeg-bin';
import { findCjkFont } from '@/lib/text-control';
const headings = ['hold', 'rise', 'fade'].map((motion, n) => ({ motion, title: '从一杯茶开始 ' + (n + 1) }));
it('rejects incomplete or disordered frame evidence', () => {
  const one = '0,0,0,1,8,' + 'a'.repeat(64);
  expect(decodedSequence(one)).toEqual(['a'.repeat(64)]);
  for (const raw of ['', one + '\n' + one, one.replace('0,0,0', '0,0,1'), one.slice(0, -1)])
    expect(() => decodedSequence(raw)).toThrow();
});
it('requires a permitted final, distinct compliant titles, valid motion keys and the exact same base', async () => {
  const a = await setup();
  const save = (variants: unknown, stamp = 'wrong') => buildOpenings(a.post({ variants, stamp }), a.ctx);
  const read = () => openings(new Request('http://localhost'), a.ctx);
  expect((await read()).status).toBe(409);
  actor.sub = a.viewer;
  expect((await read()).status).toBe(403);
  expect((await save(headings)).status).toBe(403);
  actor.sub = a.owner;
  const remote = vi.fn();
  vi.stubGlobal('fetch', remote);
  await createAsset({
    projectId: a.id,
    type: 'final_video',
    name: 'base',
    mediaUrls: ['https://example.invalid/video.mp4'],
  });
  expect((await read()).status).toBe(409);
  expect((await save(headings)).status).toBe(409);
  for (const patch of [
    { motion: '__proto__' },
    { title: '  ' },
    { title: '绝对第一' },
    { title: 'x'.repeat(29) },
    { title: '/Users/fixture/secret' },
    { title: '{bad}' },
    headings[1],
  ]) {
    expect((await save([{ ...headings[0], ...patch }, ...headings.slice(1)])).status).toBe(400);
  }
  expect((await save(headings.slice(0, 2))).status).toBe(400);
  expect(remote).not.toHaveBeenCalled();
});
it('produces three verified internal comparisons from one unchanged local film and blocks stale sources', async () => {
  const a = await setup();
  const temp = await mkdtemp(join(tmpdir(), 'lab-check-'));
  const file = join(temp, 'private-local.mp4');
  try {
    await runFfmpeg([
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=240x320:rate=24:duration=1',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=cl=stereo:r=48000:d=1',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-threads',
      '2',
      '-metadata',
      'title=fixture-private',
      file,
    ]);
    const content = await readFile(file);
    const asset = await createAsset({
      projectId: a.id,
      type: 'final_video',
      name: 'base',
      data: { endCard: true },
      mediaUrls: [serveFilePathUrl(file)],
    });
    const original = await openings(new Request('http://localhost'), a.ctx);
    expect(original.status).toBe(200);
    const proof = await original.json();
    expect(proof.tail).toBe(true);
    const send = () => buildOpenings(a.post({ stamp: proof.stamp, variants: headings }), a.ctx);
    const remote = vi.fn();
    vi.stubGlobal('fetch', remote);
    const res = await send();
    if (findCjkFont()) {
      expect(res.status).toBe(200);
      expect(res.headers.get('X-Shared-Frames')).toBe('24');
      expect(res.headers.get('X-Wind-Export-Purpose')).toBe('internal');
      expect(res.headers.get('Cache-Control')).toContain('no-store');
      const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
      expect(Object.keys(files).sort()).toEqual(['A.mp4', 'B.mp4', 'C.mp4', 'manifest.json']);
      const ledger = JSON.parse(new TextDecoder().decode(files['manifest.json']));
      expect(ledger.source).toBe(proof.digest);
      expect(ledger.audioPackets).toMatch(/^SHA256=/);
      expect(new Set(ledger.variants.map((v: { openingHash: string }) => v.openingHash)).size).toBe(3);
      for (const v of ledger.variants) {
        expect(v).toMatchObject({ openingFrames: 48, copyFrames: 24, inferenceCost: 0, modelCalls: 0 });
        expect(Buffer.from(files[v.name]).includes('fixture-private')).toBe(false);
      }
      expect(JSON.stringify(ledger)).not.toMatch(/private|serve-file|http:/);
    } else expect(res.status).toBe(422);
    expect(content.equals(await readFile(file))).toBe(true);
    await writeFile(file, Buffer.concat([content, Buffer.from('changed')]));
    expect((await send()).status).toBe(409);
    await writeFile(file, content);
    await updateAsset(asset.id, { data: { hookCard: true } });
    expect((await openings(new Request('http://localhost'), a.ctx)).status).toBe(409);
    expect((await send()).status).toBe(409);
    expect(remote).not.toHaveBeenCalled();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 60000);

import {
  GET as versionGet,
  POST as versionPost,
} from '@/app/api/projects/[id]/brand-kits/[kitId]/versions/route';
import { decideVersion, DecisionDenied, VersionChanged } from '@/lib/repos/client-versions';
import { currentVersions, type ClientVersionReport } from '@/lib/client-versions';
it('keeps decisions isolated by client and market, probes the actual cut and exports one approved card without comments', async () => {
  const a = await setup(),
    kit = await a.add();
  const other = await (await a.save({ ...a.spec, client: '另一客户' })).json();
  const ctx = (kitId = kit.id) => ({ params: Promise.resolve({ id: a.id, kitId }) });
  const get = async (kitId = kit.id) => versionGet(new Request('http://localhost'), ctx(kitId));
  const read = async () => (await (await get()).json()) as ClientVersionReport;
  const send = (body: unknown, kitId = kit.id) => versionPost(a.post(body), ctx(kitId));
  const dir = await mkdtemp(join(tmpdir(), 'version-proof-'));
  try {
    const file = join(dir, 'base.mp4');
    await runFfmpeg([
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=24:duration=2',
      '-c:v',
      'libx264',
      '-threads',
      '2',
      file,
    ]);
    const cut = await createAsset({
      projectId: a.id,
      type: 'final_video',
      name: 'base',
      data: { brandRun: { ...kit, run: 'run-A' }, duration: 1 },
      mediaUrls: [serveFilePathUrl(file)],
    });
    const confirm = async () => {
      for (const row of (await a.load()).rights.rows.filter((r) => r.state !== 'ok'))
        expect(await setRights(a.id, { ...row, source: '品牌实拍', scope: 'commercial', expires: '' })).toBe(
          200,
        );
    };
    await confirm();
    const { film, pending } = await read();
    expect(film).toMatchObject({ width: 320, height: 180, milliseconds: 2000 });
    expect(pending).toBe(0);
    expect((await (await get(other.id)).json()).film).toBeNull();
    const jp = { market: '日本', channel: 'feed', aspect: '16:9', limit: 2, language: 'ja' };
    const req = {
      action: 'submit',
      kitId: kit.id,
      stamp: film!.stamp,
      target: jp,
      revision: 0,
      note: '内部提交依据',
    };
    expect((await send({ ...req, target: { ...jp, aspect: '9:16' } })).status).toBe(400);
    expect((await send({ ...req, target: { ...jp, limit: 1 } })).status).toBe(400);
    expect((await send({ ...req, note: '/Users/fixture/customer' })).status).toBe(400);
    expect((await send(req, other.id)).status).toBe(409);
    actor.sub = a.viewer;
    expect((await get()).status).toBe(403);
    expect((await send(req)).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
      a.id,
      a.viewer,
    );
    expect((await Promise.all([send(req), send(req)])).map((x) => x.status).sort()).toEqual([200, 409]);
    const first = (await read()).events[0];
    const decide = {
      action: 'approve',
      kitId: kit.id,
      sequence: 1,
      revision: 1,
      slot: first.slot,
      stamp: film!.stamp,
      note: '客户已确认，仅限此市场',
    };
    expect((await send(decide)).status).toBe(403);
    actor.sub = a.owner;
    expect((await send(decide)).status).toBe(200);
    expect(
      (await send({ ...req, revision: 2, target: { ...jp, market: '韩国', language: 'ko' } })).status,
    ).toBe(200);
    const second = (await read()).events[2];
    const card = { ...decide, action: 'export', revision: 3, sequence: 2 };
    expect((await send({ ...card, slot: second.slot })).status).toBe(409);
    expect((await send({ ...card, sequence: 3, slot: second.slot })).status).toBe(409);
    expect((await send({ ...card, target: { ...jp, market: '别处' } })).status).toBe(409);
    expect((await send(card, other.id)).status).toBe(409);
    await expect(
      decideVersion(a.id, kit.id, true, card, undefined, async () => false),
    ).rejects.toBeInstanceOf(DecisionDenied);
    const out = await send(card);
    expect(out.status).toBe(200);
    const data = await out.json();
    expect(data.target).toEqual(jp);
    expect(data.media.sha256).toBe(film!.digest);
    expect(JSON.stringify(data)).not.toMatch(/韩国|另一客户|内部提交|客户已确认|run-A|serve-file|base\.mp4/);
    await expect(
      decideVersion(a.id, kit.id, true, card, undefined, async () => {
        expect((await send({ ...card, action: 'withdraw', note: '更正' })).status).toBe(200);
        return true;
      }),
    ).rejects.toBeInstanceOf(VersionChanged);
    expect((await send({ ...card, revision: 4 })).status).toBe(409);
    expect((await send({ ...req, revision: 4 })).status).toBe(200);
    expect((await send({ ...decide, sequence: 5, revision: 5 })).status).toBe(200);
    const events = (await read()).events;
    expect(events.map((e) => e.action)).toEqual([
      'submit',
      'approve',
      'submit',
      'withdraw',
      'submit',
      'approve',
    ]);
    expect(currentVersions(events).map((e) => e.sequence)).toEqual([6, 3]);
    await writeFile(file, Buffer.concat([await readFile(file), Buffer.from('different')]));
    expect((await send({ ...card, revision: 6, sequence: 6 })).status).toBe(409);
    await updateAsset(cut.id, { data: { brandRun: { ...other, run: 'run-B' } } });
    expect((await read()).film).toBeNull();
    expect((await send({ ...card, revision: 6, sequence: 6 })).status).toBe(409);
    expect(await deleteProjectCascade(a.id, a.owner)).toBe(true);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM project_client_versions WHERE project_id=?').get(a.id),
    ).toEqual({ n: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);

import { proposeLayers, type LayerSheet, type EditScope } from '@/lib/layer-batch';
it('pins the chosen product and leaves both approved price versions out of public copy', async () => {
  const a = await factFixture();
  const sheet = async () => (await a.sheet()) as LayerSheet;
  for (const [i, text] of ['¥29', '¥39'].entries()) {
    expect(await a.patch({ ...a.draft, kind: 'price', text, revision: i * 2 })).toBe(200);
    const row = (await sheet()).rows[i];
    expect(await a.patch({ action: 'approve', id: row.id, revision: i * 2 + 1 })).toBe(200);
  }
  const facts = await sheet();
  expect([facts.kitId, facts.kitRevision]).toEqual([a.pick.id, a.pick.revision]);
  const [from, to] = facts.rows.map((row) => row.id);
  const plan: EditScope = { formats: ['9:16', '1:1'], changes: [{ kind: 'price', from, to }] };
  const before = JSON.stringify(facts);
  const files = proposeLayers(a.pick, facts, plan)!;
  expect(files.map((file) => file.file)).toEqual(['9x16-price.png', '1x1-price.png']);
  expect(files[0]).toMatchObject({ before: '¥29（家庭装）', after: '¥39（家庭装）' });
  expect(JSON.stringify(await sheet())).toBe(before);
  expect((await a.page()).description).toBe('');
  for (const patch of [{ editable: false }, { kitId: 'wrong' }, { kitRevision: 2 }])
    expect(proposeLayers(a.pick, { ...facts, ...patch }, plan)).toBeNull();
  expect(await a.patch({ action: 'withdraw', id: to, revision: 4 })).toBe(200);
  const updated = await sheet();
  expect(proposeLayers(a.pick, updated, plan)).toBeNull();
  expect(updated.rows[0]).toEqual(facts.rows[0]);
});
it('forbids mixed variants, duplicate output paths and unapproved or unchanged text', () => {
  const kit = { id: 'kit', revision: 2 };
  const base = {
    kind: 'price',
    id: 'old',
    kitRevision: 2,
    text: '¥29',
    scope: '家庭装',
    status: 'approved',
    approvedAt: '2026-01-01',
    locked: true,
  } as const;
  const sheet: LayerSheet = {
    kitId: 'kit',
    kitRevision: 2,
    editable: true,
    canApprove: false,
    revision: 1,
    rows: [
      base,
      { ...base, id: 'new', text: '¥39' },
      { ...base, id: 'copy', kind: 'caption', text: '夏日微风' },
    ],
  };
  const price = { kind: 'price', from: 'old', to: 'new' } as const;
  const copy = { kind: 'caption', from: '', to: 'copy' } as const;
  const plan: EditScope = { formats: ['1:1'], changes: [price, copy] };
  expect(proposeLayers(kit, sheet, plan)).toHaveLength(2);
  for (const bad of [
    { ...plan, formats: [] },
    { ...plan, formats: ['1:1', '1:1'] },
    { ...plan, changes: [price, price] },
    { ...plan, changes: [{ ...price, to: 'old' }] },
    { ...plan, changes: [{ ...price, to: 'copy' }] },
  ] as EditScope[])
    expect(proposeLayers(kit, sheet, bad)).toBeNull();
  const next = sheet.rows[1];
  for (const patch of [
    { scope: '单人装' },
    { approvedAt: undefined },
    { text: '¥29' },
    { kitRevision: 1 },
    { status: 'pending' as const },
  ]) {
    expect(
      proposeLayers(kit, { ...sheet, rows: [base, { ...next, ...patch }] }, { ...plan, changes: [price] }),
    ).toBeNull();
  }
  sheet.rows[2].scope = '单人装';
  expect(proposeLayers(kit, sheet, plan)).toBeNull();
});

import {
  GET as getSources,
  POST as postSources,
} from '@/app/api/projects/[id]/brand-kits/[kitId]/sources/route';
import type { ProductionReport } from '@/lib/production-sources';
import { editProduction } from '@/lib/repos/production-sources';
it('requires per-shot attestation, excludes private references and invalidates an approved shot after a same-path rewrite', async () => {
  const a = await setup(),
    kit = await a.add();
  const ctx = { params: Promise.resolve({ id: a.id, kitId: kit.id }) };
  const get = () => getSources(new Request('http://localhost'), ctx);
  const read = async () => (await (await get()).json()) as ProductionReport;
  const send = (payload: unknown) => postSources(a.post(payload), ctx);
  const temp = await mkdtemp(join(tmpdir(), 'sources-proof-'));
  try {
    expect((await get()).status).toBe(409);
    const file = join(temp, 'internal-demo.mp4'),
      photo = join(temp, 'internal-frame.png');
    await runFfmpeg([
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=24:duration=1',
      '-c:v',
      'libx264',
      '-threads',
      '2',
      file,
    ]);
    const render = (background: string) =>
      sharp({ create: { width: 9, height: 11, channels: 3, background } })
        .png()
        .toBuffer();
    const original = await render('#556699');
    await writeFile(photo, original);
    await createAsset({
      projectId: a.id,
      type: 'final_video',
      name: 'private',
      data: { brandRun: { ...kit, run: 'internal' } },
      mediaUrls: [serveFilePathUrl(file)],
    });
    await createAsset({
      projectId: a.id,
      type: 'prop',
      name: '私人原件',
      mediaUrls: [serveFilePathUrl(photo)],
    });
    for (const i of [1, 3])
      await createAsset({
        projectId: a.id,
        type: 'storyboard',
        name: 'board',
        shotNumber: i,
        data: { version: 1 },
      });
    for (const row of (await a.load()).rights.rows.filter((r) => r.state !== 'ok'))
      expect(await setRights(a.id, { ...row, source: '委托证明', scope: 'commercial', expires: '' })).toBe(
        200,
      );
    const req = vi.fn();
    vi.stubGlobal('fetch', req);
    const state = await read();
    expect(state.boards).toEqual([1, 3]);
    expect(state.sources).toHaveLength(1);
    const code = state.sources[0].code;
    expect(code).toMatch(/^[0-9a-f]{24}$/);
    const first = { shot: 1, method: 'capture', code };
    const body = { kitId: kit.id, stamp: state.stamp, revision: 0, action: 'save' };
    const enter = { ...body, entries: [first] };
    expect((await send({ ...body, entries: [first, first] })).status).toBe(400);
    for (const bad of [{ method: 'unsupported' }, { code: 'x' }, { shot: 2 }])
      expect((await send({ ...body, entries: [{ ...first, ...bad }] })).status).toBe(400);
    expect((await send({ ...enter, kitId: 'other' })).status).toBe(409);
    actor.sub = a.viewer;
    expect((await get()).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
      a.id,
      a.viewer,
    );
    expect((await send(enter)).status).toBe(403);
    actor.sub = a.owner;
    await expect(
      editProduction(a.id, kit.id, true, enter, undefined, async () => false),
    ).rejects.toBeInstanceOf(DecisionDenied);
    expect((await send(enter)).status).toBe(200);
    const approve = { ...body, action: 'approve', attest: true, revision: 1 };
    expect((await send(approve)).status).toBe(409);
    const all = [
      first,
      ...['generated', 'composite', 'retouch'].map((method) => ({
        shot: 3,
        method,
        code,
        name: 'private',
        url: 'local',
      })),
    ];
    expect((await send({ ...body, revision: 1, entries: all })).status).toBe(200);
    expect((await send({ ...approve, revision: 2, attest: false })).status).toBe(400);
    expect((await send({ ...approve, revision: 2 })).status).toBe(200);
    const release = { ...body, revision: 3, action: 'export' };
    expect((await send({ ...release, entries: all })).status).toBe(400);
    const response = await send(release);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const card = await response.json();
    expect(card.shots).toEqual([
      { shot: 1, sources: [{ method: '实拍', reference: code }] },
      { shot: 3, sources: ['生成', '合成', '人工修订'].map((method) => ({ method, reference: code })) },
    ]);
    expect(JSON.stringify(card)).not.toMatch(
      /private|internal|local|私人|源文件|委托|serve-file|http:|https:|[\\/](?:Users|tmp)/,
    );
    expect(JSON.stringify(card)).not.toContain(kit.id);
    expect((await read()).sources.find((v) => v.code === code)?.name).toBe('私人原件');
    await writeFile(photo, await render('#121213'));
    expect((await read()).stale).toBe(true);
    expect((await send(release)).status).toBe(409);
    await writeFile(photo, original);
    expect((await send({ ...release, action: 'withdraw' })).status).toBe(200);
    expect((await send({ ...release, revision: 4 })).status).toBe(409);
    await createAsset({ projectId: a.id, type: 'storyboard', name: 'reshoot', shotNumber: 3, version: 2 });
    const changed = await read();
    expect(changed.boards).toEqual([1, 3]);
    expect(changed.stale).toBe(true);
    expect(req).not.toHaveBeenCalled();
    expect(await deleteProjectCascade(a.id, a.owner)).toBe(true);
    expect(
      db.prepare('SELECT * FROM project_production_sources WHERE project_id=?').get(a.id),
    ).toBeUndefined();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 60000);

import { POST as channelPost } from '@/app/api/projects/[id]/brand-kits/[kitId]/channel/route';
import { makeChannelPackage } from '@/lib/repos/channel-package';
import { createHash as channelHash } from 'node:crypto';
it.each([0, 1, 2])(
  'delivers approved H264 media with checked timing or rejects extra audio (AAC tracks %i)',
  async (sound) => {
    const a = await setup(),
      kit = await a.add();
    const ctx = { params: Promise.resolve({ id: a.id, kitId: kit.id }) };
    const read = async () =>
      (await (await versionGet(new Request('http://localhost'), ctx)).json()) as ClientVersionReport;
    const decide = (payload: unknown) => versionPost(a.post(payload), ctx);
    const send = (payload: unknown) => channelPost(a.post(payload), ctx);
    const dir = await mkdtemp(join(tmpdir(), 'channel-test-'));
    const digest = (v: Uint8Array) => channelHash('sha256').update(v).digest('hex');
    try {
      const file = join(dir, 'internals.mp4');
      await runFfmpeg([
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=180x320:rate=25:duration=2',
        ...(sound ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '2', '-c:a', 'aac'] : []),
        ...(sound === 2 ? ['-map', '0:v:0', '-map', '1:a:0', '-map', '1:a:0'] : []),
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-metadata',
        'comment=internal-private-metadata',
        '-metadata:s:v:0',
        'handler_name=private title',
        file,
      ]);
      const input = await readFile(file);
      expect(input.includes('internal-private-metadata')).toBe(true);
      await createAsset({
        projectId: a.id,
        type: 'final_video',
        name: 'internal',
        data: { brandRun: { ...kit, run: 'channel-run' } },
        mediaUrls: [serveFilePathUrl(file)],
      });
      for (const r of (await a.load()).rights.rows.filter((r) => r.state !== 'ok'))
        expect(await setRights(a.id, { ...r, source: 'private', scope: 'commercial', expires: '' })).toBe(
          200,
        );
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const { film } = await read();
      const market = { market: '日本', channel: 'feed', language: 'ja', limit: 3, aspect: '9:16' };
      const select = { kitId: kit.id, stamp: film!.stamp };
      expect(
        (await decide({ ...select, revision: 0, target: market, action: 'submit', note: 'private drafts' }))
          .status,
      ).toBe(200);
      const slot = (await read()).events[0].slot;
      const choice = { ...select, revision: 1, sequence: 1, slot };
      expect((await send({ ...choice, action: 'package' })).status).toBe(409);
      expect((await decide({ ...choice, action: 'approve', note: 'private review' })).status).toBe(200);
      const req = { ...choice, revision: 2, sequence: 2, action: 'package' };
      actor.sub = a.viewer;
      expect((await send(req)).status).toBe(403);
      actor.sub = a.owner;
      expect((await send({ ...req, target: { ...market, market: '韩国' } })).status).toBe(400);
      expect((await send({ ...req, slot: 'other' })).status).toBe(409);
      expect((await send({ ...req, action: 'withdraw' })).status).toBe(400);
      const res = await send(req);
      if (sound === 2) {
        expect(res.status).toBe(422);
        expect(res.headers.get('content-type')).toContain('application/json');
        expect(await res.text()).not.toMatch(/private|internal|tmpdir|mp4[.]/);
        return;
      }
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/zip');
      expect(res.headers.get('x-wind-source')).toBe(digest(input));
      expect(res.headers.get('cache-control')).toContain('no-store');
      const archive = new Uint8Array(await res.arrayBuffer());
      const files = unzipSync(archive);
      const manifest = JSON.parse(Buffer.from(files['manifest.json']).toString('utf8'));
      expect(manifest.target).toEqual(market);
      expect(manifest.approvedSha256).toBe(digest(input));
      expect(manifest.video).toMatchObject({ width: 180, height: 320, durationMs: 2000 });
      expect(manifest.video.streams.map((s: { codec: string }) => s.codec)).toEqual(
        sound ? ['h264', 'aac'] : ['h264'],
      );
      expect(manifest.video.streams[0].packets).toBe(50);
      expect(Object.keys(files).sort()).toEqual(
        [manifest.video.file, manifest.thumbnail.file, 'manifest.json'].sort(),
      );
      expect(manifest.video.file).toMatch(/^feed-ja-9x16-v2-[a-f0-9]{10}[.]mp4$/);
      for (const d of [manifest.video, manifest.thumbnail]) expect(digest(files[d.file])).toBe(d.sha256);
      expect(await sharp(files[manifest.thumbnail.file]).metadata()).toMatchObject({
        width: 180,
        height: 320,
        format: 'jpeg',
      });
      expect(Buffer.from(archive).includes('private')).toBe(false);
      expect(JSON.stringify(manifest)).not.toMatch(/serve-file|internal|https:|tmpdir/);
      expect((await readFile(file)).equals(input)).toBe(true);
      await rm(file);
      expect((await send(req)).status).toBe(409);
      await writeFile(file, Buffer.concat([input, Buffer.from('changed')]));
      expect((await send(req)).status).toBe(409);
      await writeFile(file, input);
      let checks = 0;
      await expect(
        makeChannelPackage(a.id, kit.id, req, undefined, async () => {
          if (++checks === 2)
            expect((await decide({ ...req, action: 'withdraw', note: '暂停交付' })).status).toBe(200);
          return true;
        }),
      ).rejects.toBeInstanceOf(VersionChanged);
      expect(checks).toBe(2);
      expect((await send(req)).status).toBe(409);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  60000,
);
