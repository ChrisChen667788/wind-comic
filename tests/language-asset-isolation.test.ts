import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { acceptProjectInvite, createProjectShareToken } from '@/lib/project-share';
import { createProject } from '@/lib/repos/project-repo';
import { createAsset, getAsset, listAssetsByType, listProjectAssets } from '@/lib/repos/asset-repo';
import { readEditions, saveEdition } from '@/lib/repos/editions';
import { GET as library, DELETE as removeAsset } from '@/app/api/assets/route';
import { GET as assets, POST as addAsset } from '@/app/api/projects/[id]/assets/route';
import { GET as detail, PATCH as edit, DELETE as removeProject } from '@/app/api/projects/[id]/route';

const actor = vi.hoisted(() => ({ sub: 'film-owner' }));
vi.mock('@/app/api/auth/lib', async (original) => ({
  ...(await original<typeof import('@/app/api/auth/lib')>()),
  getUserFromRequest: () => actor,
}));

beforeAll(() => {
  for (const id of ['film-owner', 'film-editor', 'film-viewer']) {
    db.prepare(
      "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,?,?,'user',?)",
    ).run(id, id + '@test.local', 'x', 'Tester', now());
  }
});

const source = { shots: [{ shotNumber: 1, dialogue: '你好' }] };
// Reuse the film-version isolation cases for the language draft store.
const translated = { shots: [{ shotNumber: 1, dialogue: 'Hello' }] };
const req = (path: string, method = 'GET', body?: unknown) =>
  new NextRequest('http://localhost/api/' + path, { method, body: JSON.stringify(body) });

async function fixture() {
  actor.sub = 'film-owner';
  const { id } = await createProject({ userId: actor.sub, title: 'Isolation' });
  const script = await createAsset({ projectId: id, type: 'script', name: '剧本', data: source });
  await saveEdition(id, actor.sub, 'en', { kind: 'generate', original: source, translated, apply: false });
  const [draft] = await listAssetsByType(id, 'language-editions');
  for (const role of ['editor', 'viewer'] as const) {
    const { token } = await createProjectShareToken({ projectId: id, ownerUserId: actor.sub, role });
    expect((await acceptProjectInvite({ token, userId: 'film-' + role })).ok).toBe(true);
  }
  return { id, script, draft, path: 'projects/' + id, ctx: { params: Promise.resolve({ id }) } };
}

describe('private language revisions stay outside the general asset APIs', () => {
  it('exposes ordinary assets only, including explicit type queries and collaborator reads', async () => {
    const { id, script, draft, path, ctx } = await fixture();
    const alias = (await listAssetsByType(id, 'script')).find((row) => row.name === 'script-en');
    expect(alias).toBeDefined();
    expect(await listProjectAssets(id)).toHaveLength(2);
    expect(await listProjectAssets(id)).toEqual(expect.arrayContaining([script, alias]));
    expect((await readEditions(id, 'film-owner')).editions[0].lines[0].target).toBe('Hello');
    const visible = [expect.objectContaining({ id: script.id }), expect.objectContaining({ id: alias!.id })];
    function verifyVisible(rows: unknown[]) {
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(expect.arrayContaining(visible));
    }
    const all = await (await library(req('assets'))).json();
    expect(all).toContainEqual(visible[0]);
    expect(all).not.toContainEqual(expect.objectContaining({ id: draft.id }));
    expect(await (await library(req('assets?type=language-editions'))).json()).toEqual([]);
    for (actor.sub of ['film-owner', 'film-editor', 'film-viewer']) {
      verifyVisible((await (await detail(req(path), ctx)).json()).assets);
      verifyVisible(await (await assets(req(path + '/assets'), ctx)).json());
      const url = 'assets?projectId=' + id;
      verifyVisible(await (await library(req(url))).json());
      expect(await (await library(req(url + '&type=language-editions'))).json()).toEqual([]);
    }
  });

  it('preserves the reviewed draft across attempted creation, edit and single-asset deletion', async () => {
    const { id, draft, path, ctx } = await fixture();
    const original = await getAsset(draft.id);
    expect(original?.type).toBe('language-editions');
    for (actor.sub of ['film-editor', 'film-owner']) {
      for (const type of ['language-editions', ' LANGUAGE-EDITIONS ', ['language-editions']]) {
        const body = { type, name: 'forged', data: { status: 'ready' } };
        expect((await addAsset(req(path + '/assets', 'POST', body), ctx)).status).toBe(400);
      }
      const patch = { assetId: draft.id, data: { status: 'ready' } };
      expect((await edit(req(path, 'PATCH', patch), ctx)).status).toBe(404);
      expect((await removeAsset(req('assets?id=' + draft.id, 'DELETE'))).status).toBe(404);
    }
    expect(await listAssetsByType(id, 'language-editions')).toEqual([original]);
    expect((await readEditions(id, 'film-owner')).editions[0].lines[0].target).toBe('Hello');
  });

  it('keeps ordinary writes working and removes all language revisions on project deletion', async () => {
    const { draft, path, ctx } = await fixture();
    const created = await addAsset(req(path + '/assets', 'POST', { type: 'scene', name: 'room' }), ctx);
    expect(created.status).toBe(200);
    const { id } = await created.json();
    const patch = { assetId: id, data: { label: 'updated' } };
    expect((await edit(req(path, 'PATCH', patch), ctx)).status).toBe(200);
    expect(JSON.parse((await getAsset(id))!.data)).toEqual(patch.data);
    expect((await removeAsset(req('assets?id=' + id, 'DELETE'))).status).toBe(200);
    expect(await getAsset(id)).toBeNull();
    expect((await removeProject(req(path, 'DELETE'), ctx)).status).toBe(200);
    expect(await getAsset(draft.id)).toBeNull();
  });
});
