import { it, expect, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { render, fireEvent, screen, cleanup } from '@testing-library/react';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET, PUT } from '@/app/api/projects/[id]/characters/route';
import { ToastProvider } from '@/components/ui/toast-provider';
import { CharacterLockSection } from '@/components/create/character-lock-section';
import { referencePlan, canAddReference, type RefRole } from '@/lib/reference-purpose';
import { sanitizeLockedCharacters } from '@/lib/locked-characters';
import {
  buildElementsRegistry,
  mountForShot,
  subjectReferencesFromMount,
  toVeoReferenceImages,
} from '@/lib/elements-registry';
import { subjectsForShot } from '@/lib/character-refs';
import { planH3RefImages } from '@/lib/ref-video';
afterEach(cleanup);

const ref = (role: RefRole) => ({ role, url: 'https://example.invalid/' + role + '.jpg' });
const extras = [ref('pose'), ref('expression'), ref('back'), ref('costume')];
const front = 'https://example.invalid/face.png';
const actor = { name: '许宁', role: 'lead' as const, cw: 125, imageUrl: front, refs: extras };
const expected = extras.map((x) => x.url).reverse();

it('persists all distinct purposes through project write, reload, shot and engine selection', async () => {
  const user = randomUUID(),
    id = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','owner','member',?)",
  ).run(user, user + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,?,'draft',?,?)",
  ).run(id, user, '海边', now(), now());
  const ctx = { params: Promise.resolve({ id }) };
  const headers = { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) };
  const saved = await PUT(
    new Request('http://localhost', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ characters: [actor] }),
    }),
    ctx,
  );
  expect(saved.status).toBe(200);
  const { characters } = await (await GET(new Request('http://localhost', { headers }), ctx)).json();
  expect(characters[0].refs).toEqual(extras);
  const subjects = subjectsForShot(['许宁'], { lockedCharacters: characters });
  expect(subjects[0]).toMatchObject({ imageUrl: front, refImageUrls: expected });
  const mount = mountForShot(buildElementsRegistry({ characters }), { characters: ['许宁'] });
  expect(subjectReferencesFromMount(mount)[0].refImageUrls).toEqual(expected);
  expect(toVeoReferenceImages(mount, 1)).toEqual([front]);
  expect(planH3RefImages({ subjects, videoUrl: 'motion' }, (x) => x).images).toEqual([front, ...expected]);
});
it('legacy slots and malformed extras cannot displace the main face or add unlimited pictures', () => {
  const legacy = [ref('side'), ref('detail'), ref('three_quarter')];
  expect(canAddReference(legacy, 'pose')).toBe(false);
  expect(sanitizeLockedCharacters([{ ...actor, refs: [...legacy, ...extras] }])[0].refs).toEqual(legacy);
  const sanitized = sanitizeLockedCharacters([
    { ...actor, refs: [...extras, { role: 'back', url: 'https://example.invalid/other' }] },
  ]);
  expect(sanitized[0].refs).toHaveLength(4);
  const mount = mountForShot(
    buildElementsRegistry({ characters: [{ ...actor, refs: [ref('primary'), ref('pose')] }] }),
    { characters: ['许宁'] },
  );
  expect(toVeoReferenceImages(mount, 1)).toEqual([front]);
});
it('limits multi-image models without reordering the stored references', () => {
  const before = JSON.stringify(extras);
  const plan = referencePlan(front, [...extras, ref('costume'), { role: 'side', url: front }], 3);
  expect(plan.used.map((x) => x.url)).toEqual([front, ...expected.slice(0, 2)]);
  expect(plan.omitted.map((x) => x.url)).toEqual(expected.slice(2));
  expect(JSON.stringify(extras)).toBe(before);
});
it('explains single-image selection, allows retagging without uploading and reserves the last dedicated slot', () => {
  const change = vi.fn();
  render(
    <ToastProvider>
      <CharacterLockSection value={[{ ...actor, refs: extras.slice(0, 2) }]} onChange={change} />
    </ToastProvider>,
  );
  expect(screen.getByText(/单图模型只选正面脸部图/).textContent).toContain('不发送表情、姿势');
  fireEvent.change(screen.getByLabelText('第 1 张参考图用途'), { target: { value: 'costume' } });
  expect(change.mock.calls[0][0][0].refs[0]).toEqual({ role: 'costume', url: extras[0].url });
  cleanup();
  render(
    <ToastProvider>
      <CharacterLockSection value={[{ ...actor, refs: extras.slice(0, 3) }]} onChange={change} />
    </ToastProvider>,
  );
  expect((screen.getByLabelText('角度图类型') as HTMLSelectElement).value).toBe('costume');
});

it('deduplicates a repeated face without allowing an earlier extra to replace it', () => {
  const refs = [ref('primary'), { role: 'detail', url: front }, ref('costume'), { role: 'back', url: front }];
  const mount = mountForShot(buildElementsRegistry({ characters: [{ ...actor, refs }] }), { characters: [actor.name] });
  expect(toVeoReferenceImages(mount, 1)).toEqual([front]);
  expect(mount.characters[0].assets.filter(a => a.url === front)).toHaveLength(1);
  expect(subjectReferencesFromMount(mount)[0].refImageUrls).toEqual([ref('costume').url, ref('primary').url]);
});

it('keeps an explicit frontal image ahead of an unsorted library gallery', () => {
  const row = { name: actor.name, mediaUrls: [ref('back').url], refs: [{ role: 'frontal', url: front }] };
  const mount = mountForShot(buildElementsRegistry({ characters: [row] }), { characters: [row.name] });
  expect(toVeoReferenceImages(mount, 1)).toEqual([front]);
  expect(subjectReferencesFromMount(mount)[0].refImageUrls).toEqual([ref('back').url]);
});

it('ignores malformed legacy gallery entries while keeping usable local images', () => {
  const local = '/api/serve-file?key=sample';
  const row = { name: actor.name, refs: [{ url: 42 }, 'http-placeholder', '/api/serve-file-other', local] };
  const mount = mountForShot(buildElementsRegistry({ characters: [row] }), { characters: [row.name] });
  expect(toVeoReferenceImages(mount, 1)).toEqual([local]);
});
