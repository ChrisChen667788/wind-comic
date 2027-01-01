import { it, expect } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createProject } from '@/lib/repos/project-repo';
import { createAsset, listAssetsByType, listProjectAssets } from '@/lib/repos/asset-repo';
import { readEditions, saveEdition } from '@/lib/repos/editions';
import { listFilmVersions, saveFilmDraft } from '@/lib/repos/film-version-repo';

async function fixture() {
  const user = nanoid();
  db.prepare('INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,?,?,?,?)')
    .run(user, user + '@example.invalid', '', 'Test', 'member', now());
  const { id } = await createProject({ userId: user, title: 'Local test' });
  const source = { shots: [{shotNumber: 1, dialogue: '开始吧。'}] };
  await createAsset({projectId: id, name:'剧本', type:'script', data:source});
  const alias = async (lang = 'en') => (await listAssetsByType(id, 'script')).find(a => a.name === 'script-' + lang);
  return { user, id, source, alias };
}
const lines = (dialogue:string) => ({shots: [{shotNumber:1, dialogue}]});

it.each([false, true])('keeps the shared translation after saving a private film draft, finalized=%s', async finalized => {
  const {user,id,source,alias} = await fixture();
  const {edition} = await saveEdition(id,user,'en',{kind:'generate',original:source,translated:lines('Let us begin.'),apply:false});
  if (finalized) {
    const {revision} = await readEditions(id,user);
    await saveEdition(id,user,'en',{kind:'finalize',edition,revision});
  }
  const before = await alias();
  const state = await readEditions(id,user);
  const draft = await saveFilmDraft(id,'en',source,lines('Ready?'));
  expect(await listFilmVersions(id,source)).toEqual([draft]);
  expect(draft.lines[0].text).toEqual('Ready?');
  expect((await alias())?.data).toEqual(before?.data);
  expect(await alias()).toEqual(before);
  expect(await readEditions(id,user)).toEqual(state);
  expect((await listProjectAssets(id)).map(r=>r.type)).not.toContain('localized_film');
  expect((await listProjectAssets(id)).map(r=>r.type)).not.toContain('language-editions');
});

it('updates a legacy alias where no translation branch exists, scoped to the selected language', async () => {
  const {user,id,source,alias} = await fixture();
  await saveEdition(id,user,'ja',{kind:'generate',original:source,translated:lines('始めましょう。'),apply:false});
  const original = await alias('ja');
  await saveFilmDraft(id,'en',source,lines('First'));
  await saveFilmDraft(id,'en',source,lines('Second'));
  expect(JSON.parse((await alias())!.data).shots[0].dialogue).toBe('Second');
  expect(await alias('ja')).toEqual(original);
});
