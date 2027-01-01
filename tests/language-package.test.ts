import { expect, it, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { GET } from '@/app/api/projects/[id]/language-package/route';
import { buildDelivery, type Delivery } from '@/lib/language-package';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { randomUUID } from 'node:crypto';
import { saveEdition, readEditions } from '@/lib/repos/editions';
import { cultureQueue } from '@/lib/repos/culture-review';
import { createAsset, updateAssetBySelector } from '@/lib/repos/asset-repo';
import { writeAddressBook, readAddressBook } from '@/lib/repos/address-terms';
const first = {
  lang: 'en',
  edition: 'private-id',
  review: 'approved' as const,
  dialogue: ['Stop.'],
  terms: [{ speaker: '甲', listener: '乙', scene: null, address: 'Sir' }],
};
const data: Delivery = {
  revision: 'a',
  editions: [
    first,
    { ...first, lang: 'ja', dialogue: ['止まって。'], terms: [] },
    { ...first, lang: 'ko', review: 'pending' },
  ],
};
const read = async () => data;
const video = new File([new Uint8Array([0, 0, 0, 28]), 'ftypisom', '0123456789'], 'private-media.mp4');
const wav = new File(['RIFF0000WAVE', new Uint8Array(1024 * 1024 + 83)], 'speaker-name.wav');
const sub = (s = 'Stop.') => new File(['1\n00:00:00,000 --> 00:00:01,010\n' + s + '\n'], 'unit.srt');
it('keeps all approved editions with explicit missing tracks and omits private metadata', async () => {
  const zip = await buildDelivery(
    data,
    { en: { video, voice: wav, subtitles: sub() }, ja: { subtitles: sub('止まって。') }, ko: { voice: wav } },
    read,
  );
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  expect(Object.keys(files).sort()).toEqual([
    'en/subtitles.srt',
    'en/terms.json',
    'en/video.mp4',
    'en/voice.wav',
    'ja/subtitles.srt',
    'manifest.json',
  ]);
  expect(Buffer.from(files['en/voice.wav']).equals(Buffer.from(await wav.arrayBuffer()))).toBe(true);
  expect(strFromU8(files['ja/subtitles.srt'])).toContain('止まって。');
  const manifest = strFromU8(files['manifest.json']);
  expect(manifest).not.toMatch(/private|speaker-name|unit\.srt/);
  const [en, ja, ko] = JSON.parse(manifest).languages;
  expect(en.missing).toEqual([]);
  expect(en.tracks.voice.bytes).toBe(wav.size);
  expect(ja.tracks.voice).toBeNull();
  expect(ja.missing).toEqual(['video', 'voice', 'terms']);
  expect(ko.review).toBe('pending');
  expect(ko.tracks).toEqual({});
});
it('blocks a download if project approvals or terms change during packaging', async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ ...data, revision: 'b' });
  await expect(buildDelivery(data, { en: { video } }, check)).rejects.toThrow('重新读取');
  expect(check).toHaveBeenCalledTimes(2);
});
it('rejects missing approvals, unsafe paths, duplicates and oversize bundles', async () => {
  const run = (editions: Delivery['editions']) => buildDelivery({ ...data, editions }, {}, read);
  await expect(run([data.editions[2]])).rejects.toThrow('复审');
  await expect(run([{ ...first, lang: '../evil' }])).rejects.toThrow('语种');
  await expect(run([first, first])).rejects.toThrow('语种');
  const large = new File([video], 'large.mp4');
  Object.defineProperty(large, 'size', { value: 512 * 1024 * 1024 + 1 });
  await expect(buildDelivery(data, { en: { video: large } }, read)).rejects.toThrow('512');
  await expect(buildDelivery(data, { en: { voice: wav }, ja: { voice: wav } }, read)).rejects.toThrow(
    '分别选择',
  );
});
it('checks text, order and container signatures before returning a bundle', async () => {
  await expect(buildDelivery(data, { en: { subtitles: sub('Other script') } }, read)).rejects.toThrow(
    '定稿对白',
  );
  await expect(
    buildDelivery(data, { en: { video: new File(['not a video'], 'x.mp4') } }, read),
  ).rejects.toThrow('文件头');
  await expect(buildDelivery(data, { en: { voice: video } }, read)).rejects.toThrow('扩展名');
  const vtt = new File(['WEBVTT\n\n1\n00:00.000 --> 00:01.000\nStop.\n'], 'plain.vtt');
  const result = await buildDelivery(data, { en: { subtitles: vtt } }, read);
  expect(result.size).toBeGreaterThan(vtt.size);
});
it('returns no working-copy lines to unauthorized or unreviewed users and rechecks terms', async () => {
  const owner = randomUUID(),
    editor = randomUUID(),
    id = randomUUID(),
    ctx = { params: Promise.resolve({ id }) };
  for (const u of [owner, editor])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','user','member',?)",
    ).run(u, u + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Project','active',?,?)",
  ).run(id, owner, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(randomUUID(), id, editor, now());
  const fetch = (u: string) =>
    GET(
      new Request('http://localhost/api/projects/' + id + '/language-package', {
        headers: u
          ? {
              authorization:
                'Bearer ' +
                signToken(
                  db.prepare('SELECT * FROM users WHERE id=?').get(u) as Parameters<typeof signToken>[0],
                ),
            }
          : {},
      }),
      ctx,
    );
  const read = async () => {
    const r = await fetch(owner);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toContain('no-store');
    return r.json();
  };
  const shot = { shotId: 's', shotNumber: 1, dialogue: '停。', speaker: '甲' };
  const original = { shots: [shot] };
  await createAsset({ projectId: id, type: 'script', name: 'script', data: original });
  const { edition } = await saveEdition(id, owner, 'en', {
    kind: 'generate',
    original,
    translated: { shots: [{ ...shot, dialogue: 'Stop.' }] },
    apply: false,
  });
  await saveEdition(id, owner, 'en', {
    kind: 'finalize',
    edition,
    revision: (await readEditions(id, owner)).revision,
  });
  expect((await fetch('')).status).toBe(401);
  expect((await fetch(editor)).status).toBe(403);
  expect((await read()).editions[0]).toMatchObject({ review: 'pending', dialogue: [], terms: [] });
  const change = async (body: object) =>
    cultureQueue(id, owner, { edition, revision: (await cultureQueue(id, owner)).revision, ...body });
  const item = { key: 's:s/dialogue', category: 'idiom' };
  await change({ ...item, action: 'assign', assignee: 'owner', question: 'private-review' });
  await change({ ...item, action: 'resolve', verdict: 'pass', comment: 'private-note' });
  await change({ action: 'approve' });
  const before = await read();
  await writeAddressBook(id, owner, 'en', (await readAddressBook(id, owner, 'en')).revision, [
    { ...first.terms[0], aliases: ['private-alias'], relationship: 'private-relationship' },
  ]);
  expect((await read()).editions[0].review).toBe('pending');
  await change({ action: 'approve' });
  const current = await read();
  expect(current.revision).not.toBe(before.revision);
  expect(current.editions[0]).toMatchObject({ review: 'approved', terms: first.terms, dialogue: ['Stop.'] });
  expect(JSON.stringify(current)).not.toContain('private-');
  await updateAssetBySelector(
    id,
    { type: 'script', name: 'script' },
    { data: { shots: [{ ...shot, dialogue: '改。' }] } },
  );
  expect((await read()).editions[0]).toMatchObject({ review: 'outdated', dialogue: [], terms: [] });
});
