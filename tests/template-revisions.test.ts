import { expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { NextRequest } from 'next/server';
import { signToken } from '@/app/api/auth/lib';
import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { getTemplate, saveTemplate } from '@/lib/repos/template-repo';
import { revisionInput, revisionDefaults, versionSummary } from '@/lib/template-revisions';
import { POST as publish } from '@/app/api/projects/[id]/save-template/route';
import { GET as list } from '@/app/api/templates/route';
import { GET as read } from '@/app/api/templates/[id]/route';

function user() {
  const id = nanoid();
  db.prepare("INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)")
    .run(id, id + '@example.invalid', now());
  return id;
}
function request(id = '', body?: object, query = '') {
  return new NextRequest('http://localhost/api/templates' + query, {
    headers: id ? { authorization: 'Bearer ' + signToken({ id, role: 'user' }) } : {},
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const compare = (id: string) => read(request('', undefined, '?compare=1'), ctx(id));
const publicRow = { title: 'secret-title', id: 'hidden', tags: [], style: 'Cinematic',
  shotCount: 2, quality: 40, elements: [] };
const source = (id: string) => {
  const projectId = nanoid();
  db.prepare("INSERT INTO projects(id,user_id,title,status,style_id,created_at,updated_at) VALUES(?,?,'secret-film','active','Neo Noir',?,?)")
    .run(projectId, id, now(), now());
  return projectId;
};

it('derives the next version server-side, preserves the source and compares two public snapshots only', async () => {
  const ownerId = user(), projectId = source(ownerId);
  const script = await createAsset({ projectId, type: 'script', name: '剧本',
    data: { shots: [{ shotNumber: 1, dialogue: 'secret-text' }] } });
  const snapshot = () => db.prepare('SELECT * FROM project_assets WHERE id=?').get(script.id);
  const before = snapshot();
  const parent = await saveTemplate({ template: publicRow, ownerId, payload: { previewUrl: 'secret-image' } });
  const post = (id: string) => publish(request(ownerId, { visibility: 'public',
    revision: { parent: id, version: 42, duration: '8s', aspect: '9:16', voice: 'secret-voice' } }), ctx(projectId));
  const current = (await (await post(parent.id)).json()).template;
  expect(current.id).not.toBe(parent.id);
  expect(current.defaults).toEqual({ version: 2, aspect: '9:16', duration: '8s' });
  const stored = await getTemplate(current.id);
  expect(stored?.payload?.revision).toEqual({ parent: parent.id, ...current.defaults });
  expect(stored?.sourceProjectId).toBeUndefined();
  const pair = await (await compare(current.id)).json();
  expect(pair.old).toMatchObject({ id: parent.id, version: 1, seconds: 10, style: 'Cinematic', duration: '5s' });
  expect(pair.current).toMatchObject({ id: current.id, version: 2, seconds: 8, style: 'Neo Noir', aspect: '9:16' });
  expect(pair.current.estimate).toBeLessThan(pair.old.estimate);
  for (const key of ['secret-', ownerId, projectId]) expect(JSON.stringify(pair)).not.toContain(key);
  const third = (await (await post(current.id)).json()).template;
  expect(third.defaults.version).toBe(3);
  expect((await (await compare(third.id)).json()).old.id).toBe(current.id);
  expect(await getTemplate(current.id)).toEqual(stored);
  expect(await getTemplate(parent.id)).toEqual(parent);
  expect(snapshot()).toEqual(before);
});

it('limits parent choices and writes to public templates of the signed-in owner', async () => {
  const ownerId = user(), other = user(), projectId = source(ownerId);
  const mine = await saveTemplate({ template: publicRow, ownerId });
  const foreign = await saveTemplate({ template: publicRow, ownerId: other });
  const hidden = await saveTemplate({ template: publicRow, ownerId, visibility: 'private' });
  const rows = (id: string) => list(request(id, undefined, '?mine=1'));
  expect((await rows('')).status).toBe(401);
  for (const parent of [foreign.id, hidden.id, 'tpl_123456789012']) {
    const res = await publish(request(ownerId, { visibility: 'public', revision: { parent, duration: '3s' } }), ctx(projectId));
    expect(res.status).toBe(404);
  }
  expect((await publish(request(ownerId, { visibility: 'public', revision: null }), ctx(projectId))).status).toBe(400);
  const { templates } = await (await rows(ownerId)).json();
  expect(templates.map((r: {id: string}) => r.id)).toEqual([mine.id]);
  expect(JSON.stringify(templates)).not.toContain('secret-');
  expect((await compare(mine.id)).status).toBe(404);
  const forged = await saveTemplate({ template: publicRow, ownerId,
    payload: { revision: { parent: foreign.id, duration: '5s', version: 2 } } });
  expect((await compare(forged.id)).status).toBe(404);
});

it('rejects malformed settings and leaves missing output and cost unknown', () => {
  const valid = { parent: 'tpl_123456789012', duration: '3s' as const };
  for (const item of [null, {}, { ...valid, parent: '../private' }, { ...valid, duration: 5 }, { ...valid, aspect: '21:9' }]) {
    expect(revisionInput(item)).toBeNull();
  }
  expect(revisionDefaults({ ...valid, version: NaN })).toBeUndefined();
  expect(versionSummary({ ...publicRow, shotCount: 0 })).toMatchObject({ seconds: null, estimate: null });
});
