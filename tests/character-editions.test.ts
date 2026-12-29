import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { signToken } from '@/app/api/auth/lib';
import { GET, PATCH } from '@/app/api/characters/[id]/editions/route';
import {
  createCharacter,
  updateCharacter,
  getCharacter,
  updateCharacterProfile,
} from '@/lib/repos/character-repo';
import { db, now } from '@/lib/db';
import { buildProfileFromLibraryRow } from '@/lib/character-studio';
import { latestEdition, readEditions, reviseEdition } from '@/lib/character-editions';

async function subject() {
  const user = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','owner','member',?)",
  ).run(user, user + '@example.invalid', now());
  const { id } = await createCharacter({
    userId: user,
    name: '许宁',
    appearance: '短发',
    imageUrls: ['saved'],
  });
  const profile = JSON.stringify({
    ...buildProfileFromLibraryRow({ name: '许宁', appearance: '短发' }),
    voiceId: 'soft',
    turnaround: [{ id: 'front', imageUrl: 'saved' }],
  });
  await updateCharacterProfile(id, profile);
  const ctx = { params: Promise.resolve({ id }) };
  function req(actor: string, body?: unknown) {
    return new Request('http://localhost/editions', {
      method: body === undefined ? 'GET' : 'PATCH',
      headers: actor ? { authorization: 'Bearer ' + signToken({ id: actor, role: 'user' }) } : {},
      body: JSON.stringify(body),
    });
  }
  return {
    id,
    user,
    profile,
    row: async () => (await getCharacter(id))!,
    get: (actor = user) => GET(req(actor), ctx),
    save: (part: string, value: unknown, revision = 1, actor = user) =>
      PATCH(req(actor, { part, value, revision }), ctx),
  };
}
it('starts legacy appearances at one, rejects wrong owners and never returns image URLs', async () => {
  const s = await subject();
  expect((await s.get('')).status).toBe(401);
  expect((await s.save('tone', 'low', 1, '')).status).toBe(401);
  expect((await s.get(randomUUID())).status).toBe(404);
  expect((await s.save('appearance', '卷发', 1, randomUUID())).status).toBe(404);
  const r = await s.get();
  expect(r.headers.get('cache-control')).toContain('no-store');
  const body = await r.json();
  expect(body.editions.appearance).toEqual([{ revision: 1, value: '短发' }]);
  expect(JSON.stringify(body)).not.toContain('saved');
  expect((await s.row()).editions).toBeNull();
});
it('tone keeps all stored profile bytes, reference URLs and the visual version unchanged', async () => {
  const s = await subject(),
    before = await s.row();
  const response = await (await s.save('tone', ' 稍慢 ')).json();
  expect(response.visual).toBe(false);
  expect(response.editions.tone[1]).toEqual({ revision: 2, value: '稍慢' });
  expect(response.editions.appearance).toHaveLength(1);
  expect(await s.row()).toMatchObject({
    appearance: '短发',
    profile: s.profile,
    image_urls: before.image_urls,
  });
  expect(await updateCharacterProfile(s.id, s.profile, undefined, before)).toBe(true);
});
it('visual updates invalidate derived prompts only, keep archived images and reject an old render', async () => {
  const s = await subject(),
    before = await s.row();
  const { visual } = await (await s.save('costume', '白色大衣')).json();
  expect(visual).toBe(true);
  expect(await updateCharacterProfile(s.id, s.profile, ['late'], before)).toBe(false);
  const row = await s.row();
  expect(row.image_urls).toBe(before.image_urls);
  expect(row.profile).toBeNull();
  const updated = buildProfileFromLibraryRow(row);
  expect(updated.identityBlock).toContain('白色大衣');
  expect(updated.turnaround[0].prompt).toContain('白色大衣');
  expect(updated.bio).toContain('白色大衣');
});
it('two simultaneous edits of one part conflict while another part commits independently', async () => {
  const s = await subject();
  const responses = await Promise.all([
    s.save('appearance', '长发'),
    s.save('appearance', '卷发'),
    s.save('tone', '轻声'),
  ]);
  expect(responses.map((x) => x.status).sort()).toEqual([200, 200, 409]);
  const current = await (await s.get()).json();
  expect(current.editions.tone[1].value).toBe('轻声');
  expect(current.editions.appearance[1].value).toBe((await s.row()).appearance);
});
it('legacy partial updates preserve independent revisions, restore by making a new edition', async () => {
  const s = await subject();
  await s.save('tone', '轻声');
  await updateCharacter(s.id, { appearance: '卷发' }, s.user);
  await updateCharacter(s.id, { usageCount: 3 }, s.user);
  expect((await s.row()).appearance).toBe('卷发');
  expect((await s.save('appearance', '短发', 1)).status).toBe(409);
  expect((await s.save('appearance', '短发', 2)).status).toBe(200);
  const same = await (await s.save('appearance', '短发', 3)).json();
  expect(same.editions.appearance.map((x: { value: string }) => x.value)).toEqual(['短发', '卷发', '短发']);
  expect(same.editions.tone).toHaveLength(2);
  expect((await s.row()).usage_count).toBe(3);
});
it('bounds history without reusing numbers, rejects damaged history and malformed requests', async () => {
  let data = readEditions(null, '');
  for (let i = 0; i < 25; i++) data = reviseEdition(data, 'tone', String(i));
  expect(data.tone).toHaveLength(20);
  expect(latestEdition(readEditions(JSON.stringify(data), ''), 'tone').revision).toBe(26);
  const s = await subject();
  for (const args of [
    ['bad', 'a'],
    ['tone', 3],
    ['costume', 'x'.repeat(4097)],
    ['tone', 'a\u0000b'],
  ] as const) {
    expect((await s.save(args[0], args[1])).status).toBe(400);
  }
  db.prepare("UPDATE character_library SET editions='{}' WHERE id=?").run(s.id);
  expect((await s.save('tone', 'x')).status).toBe(409);
  expect((await s.row()).editions).toBe('{}');
});

async function legacy(s: Awaited<ReturnType<typeof subject>>, body: unknown, method: 'GET' | 'POST' | 'PUT') {
  const { NextRequest } = await import('next/server');
  const request = new NextRequest('http://localhost/characters/' + s.id, {
    method,
    headers: { authorization: 'Bearer ' + signToken({ id: s.user, role: 'user' }) },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  const ctx = { params: Promise.resolve({ id: s.id }) };
  if (method === 'PUT') return (await import('@/app/api/characters/[id]/route')).PUT(request, ctx);
  const studio = await import('@/app/api/characters/[id]/studio/route');
  return studio[method](request, ctx);
}

it('blocks invalid legacy edits before changing the character', async () => {
  const s = await subject();
  const before = await s.row();
  for (const body of [null, [], { appearance: 'ab\u0000c' }, { imageUrls: 'invalid' }, { name: {} }]) {
    expect((await legacy(s, body, 'PUT')).status).toBe(400);
  }
  expect(await s.row()).toEqual(before);
});

it.each(['PUT', 'GET', 'POST'] as const)('returns a conflict for corrupt edition data during %s', async method => {
  const s = await subject();
  db.prepare("UPDATE character_library SET editions='{}',profile=NULL WHERE id=?").run(s.id);
  const before = await s.row();
  const response = await legacy(s, { appearance: '长发', generate: false }, method);
  expect(response.status).toBe(409);
  expect((await response.json()).message).toContain('修订记录');
  expect(await s.row()).toEqual(before);
});
