import { expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createGlobalAsset, getGlobalAssetById } from '@/lib/repos/global-asset-repo';
import { createShareToken, deleteToken, readSharedStructure } from '@/lib/template-share';
import { getTemplate, saveTemplate, toggleFavorite } from '@/lib/repos/template-repo';
import { marketCard, sharedStory } from '@/lib/template-public';
import { GET as list } from '@/app/api/templates/route';
import { GET as detail } from '@/app/api/templates/[id]/route';
import { POST as use } from '@/app/api/templates/[id]/use/route';
import { GET as read } from '@/app/api/templates/shared/[token]/route';
import { POST as clone } from '@/app/api/templates/shared/[token]/clone/route';
import { generateMetadata } from '@/app/template/[token]/page';

function account() {
  const id = nanoid();
  db.prepare("INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','hiddenOwner','member',?)")
    .run(id, id + '@example.invalid', now());
  return id;
}

function request(user?: string, method = 'GET', query = '') {
  return new NextRequest('http://localhost/api/templates' + query, {
    method, headers: user ? { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) } : {},
  });
}

const template = { id: 'internal', sourceProjectId: 'hiddenProject', title: 'hiddenTitle', style: 'Cinematic',
  genre: 'hiddenGenre', tags: ['hiddenTag'], shotCount: 3, quality: 70, elements: [] };
const payload = { previewUrl: 'hiddenImage', previewVideoUrl: 'hiddenVideo', lockedCharacters: ['hiddenActor'],
  references: ['hiddenRef'], voiceOverrides: { x: 'hiddenVoice' } };

it('returns only public fields for existing rows, including searches, favorites and use responses', async () => {
  const ownerId = account(), user = account();
  const old = await saveTemplate({ template, payload, visibility: 'public', ownerId });
  const params = { params: Promise.resolve({ id: old.id }) };
  await toggleFavorite(user, old.id, true);
  for (const response of [await detail(request(), params), await use(request(user, 'POST'), params),
    await list(request(user, 'GET', '?fav=1')), await list(request())]) {
    const json = JSON.stringify(await response.json());
    expect(response.status).toBe(200);
    expect(json).toContain('Cinematic');
    expect(json).not.toContain(ownerId);
    expect(json).not.toContain('hidden');
  }
  const filtered = await list(request(user, 'GET', '?q=hiddenTitle'));
  expect((await filtered.json()).templates).toEqual([]);
  expect((await getTemplate(old.id))?.payload?.previewUrl).toBe('hiddenImage');
  expect(marketCard({ ...old, style: 'hiddenStyle' }).style).toBe('');
});

it('private rows are unavailable in public APIs even when previously favorited', async () => {
  const ownerId = account(), user = account();
  const row = await saveTemplate({ template, payload, visibility: 'private', ownerId });
  const params = { params: Promise.resolve({ id: row.id }) };
  await toggleFavorite(user, row.id, true);
  expect((await detail(request(), params)).status).toBe(404);
  expect((await use(request(user, 'POST'), params)).status).toBe(404);
  expect((await getTemplate(row.id))?.useCount).toBe(0);
  expect(await (await list(request(user, 'GET', '?fav=1'))).text()).not.toContain(row.id);
});

it('removes personal fields on sharing, public metadata and cross-account cloning', async () => {
  const owner = account(), user = account();
  const asset = await createGlobalAsset({ userId: owner, name: 'hiddenTitle', type: 'template', tags: ['hiddenTags'],
    description: 'hiddenText', metadata: { ...payload, styleRecommendation: 'Neo Noir', recommendedAspect: '9:16',
      exampleIdea: 'hiddenIdea', apiConfig: { endpoint: 'hiddenHost' }, shotCount: { min: 4, max: 6, url: 'hidden' } } });
  const { token } = await createShareToken({ assetId: asset.id, ownerUserId: owner });
  const ctx = { params: Promise.resolve({ token }) };
  const wrong = await createShareToken({ assetId: asset.id, ownerUserId: user });
  expect(await readSharedStructure(wrong.token)).toBeNull();
  const page = await read(request(), ctx);
  const meta = await generateMetadata(ctx);
  const copied = await clone(request(user, 'POST'), ctx);
  expect(copied.status).toBe(200);
  const saved = await getGlobalAssetById((await copied.json()).newAssetId);
  expect(saved?.userId).toBe(user);
  expect(saved?.metadata).toMatchObject({ styleRecommendation: 'Neo Noir', recommendedAspect: '9:16', shotCount: { min: 4, max: 6 } });
  for (const doc of [meta, await page.json(), saved]) {
    const text = JSON.stringify(doc);
    for (const denied of ['hidden', asset.id, owner, token]) expect(text).not.toContain(denied);
  }
  await deleteToken(token, owner);
  expect((await read(request(), ctx)).status).toBe(404);
  expect((await clone(request(user, 'POST'), ctx)).status).toBe(404);
});
it('accepts only known presets, strict numbers and supported aspects', () => {
  const data = sharedStory({ recommendedAspect: 'hiddenValue', recommendedDuration: '5',
    styleRecommendation: 'hidden', shotCount: { min: 'hidden', max: -42 } });
  expect(JSON.stringify(data)).not.toContain('hidden');
  expect(data.metadata.shotCount).toEqual({ min: 4, max: 8 });
  expect(data.metadata.recommendedDuration).toBeUndefined();
});

it('does not expose records with unknown historical visibility through a direct link', async () => {
  const row = await saveTemplate({ template, payload, visibility: 'private', ownerId: account() });
  db.prepare('UPDATE film_templates SET visibility = ? WHERE id = ?').run('unlisted', row.id);
  const ctx = { params: Promise.resolve({ id: row.id }) };
  expect((await detail(request(), ctx)).status).toBe(404);
  expect((await use(request(account(), 'POST'), ctx)).status).toBe(404);
  expect((await getTemplate(row.id))?.useCount).toBe(0);
});

it('rejects a share revoked while the clone request body was still arriving', async () => {
  const owner = account(), reader = account();
  const asset = await createGlobalAsset({ userId: owner, name: 'hidden', type: 'template' });
  const { token } = await createShareToken({ assetId: asset.id, ownerUserId: owner });
  const req = request(reader, 'POST');
  req.json = async () => {
    await deleteToken(token, owner);
    return { name: 'copy' };
  };
  expect((await clone(req, { params: Promise.resolve({ token }) })).status).toBe(404);
  expect(db.prepare('SELECT id FROM global_assets WHERE user_id = ?').all(reader)).toHaveLength(0);
});

it('rejects malformed share expiry dates without changing permanent shares', async () => {
  const owner = account();
  const asset = await createGlobalAsset({ userId: owner, name: 'hidden', type: 'template' });
  const link = await createShareToken({ assetId: asset.id, ownerUserId: owner });
  expect(await readSharedStructure(link.token)).not.toBeNull();
  db.prepare('UPDATE template_share_tokens SET expires_at = ? WHERE token = ?').run('invalid', link.token);
  expect(await readSharedStructure(link.token)).toBeNull();
});
