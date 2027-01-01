import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/audio-stems/route';
import { combineStem } from '@/lib/stem-export';
import { applyTrackEdits } from '@/lib/timeline-tracks';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { unzipSync } from 'fflate';

function setup() {
  const id = randomUUID(),
    owner = randomUUID(),
    editor = randomUUID(),
    reader = randomUUID(),
    stranger = randomUUID();
  for (const user of [owner, editor, reader, stranger]) {
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','speaker','member',?)",
    ).run(user, user + '@example.invalid', now());
  }
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,script_language) VALUES(?,?,'试音','active',?,?,'zh')",
  ).run(id, owner, now(), now());
  for (const [user, role] of [
    [editor, 'editor'],
    [reader, 'viewer'],
  ]) {
    db.prepare(
      'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
    ).run(randomUUID(), id, user, role, now());
  }
  const ctx = { params: Promise.resolve({ id }) };
  const request = (user: string, body?: unknown) => {
    const token = signToken(
      db.prepare('SELECT * FROM users WHERE id=?').get(user) as Parameters<typeof signToken>[0],
    );
    return new Request('http://localhost/api/projects/' + id + '/audio-stems', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
it('pads from a common origin and keeps both channels at the exact sample offset', () => {
  const pcm = new Int16Array([900, -200, 300, 200]);
  const rendered = combineStem([{ start: 24000, pcm }], 48000)!;
  const wav = Buffer.from(rendered.bytes);
  expect(wav.length).toBe(44 + 48000 * 4);
  expect(wav.readInt16LE(44 + 23999 * 4)).toBe(0);
  expect(wav.readInt16LE(44 + 24000 * 4)).toBe(900);
  expect(wav.readInt16LE(44 + 24000 * 4 + 2)).toBe(-200);
  expect(wav.readInt16LE(44 + 24002 * 4)).toBe(0);
  expect(rendered.gain).toBe(1);
});
it('avoids overflow when layers overlap without compressing the rest of the mix dynamically', () => {
  const a = { start: 0, pcm: new Int16Array([30000, -30000, 15000, 1000]) };
  const out = combineStem([a, a], 2)!;
  expect(out.gain).toBeCloseTo(32767 / 60000);
  expect(Buffer.from(out.bytes).readInt16LE(44)).toBe(32767);
  expect(a.pcm[0]).toBe(30000);
});
it('does not deliver made-up silence, canceling layers or a clipped tail', () => {
  expect(combineStem([], 3)).toBeNull();
  expect(combineStem([{ start: 0, pcm: new Int16Array([0, 0]) }], 2)).toBeNull();
  expect(
    combineStem(
      [
        { start: 0, pcm: new Int16Array([1, 2]) },
        { start: 0, pcm: new Int16Array([-1, -2]) },
      ],
      2,
    ),
  ).toBeNull();
  expect(() => combineStem([{ start: 2, pcm: new Int16Array([1, 1]) }], 2)).toThrow();
});
it('uses owner permissions, current consent, explicit purpose and an independent subtitle edit', async () => {
  const { id, owner, editor, stranger, reader, ctx, request } = setup();
  const get = async () => await (await GET(request(owner), ctx)).json();
  const pack = (body: unknown) => POST(request(owner, body), ctx);
  for (const user of [editor, reader, stranger]) {
    expect((await GET(request(user), ctx)).status).toBe(403);
    expect((await POST(request(user, {}), ctx)).status).toBe(403);
  }
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1, duration: 2, dialogue: '等阵。' }] },
  });
  await createAsset({
    projectId: id,
    type: 'shot-audio',
    name: '本地',
    shotNumber: 1,
    mediaUrls: ['/api/serve-file?key=missing.wav'],
    data: { provider: 'manual' },
  });
  await createAsset({
    projectId: id,
    type: 'music',
    name: '底声',
    mediaUrls: ['/api/serve-file?key=absent.wav'],
    data: { notes: 'do not export' },
  });
  const raw = await get();
  expect(raw.sources.every((r: any) => r.issue)).toBe(true);
  for (const row of (await projectRights(id, 'internal')).rows)
    expect(await setRights(id, { ...row, source: '原创', scope: 'internal', expires: '' })).toBe(200);
  const view = await get();
  const privateRecording = view.sources.find((r: any) => r.kind === 'dialogue');
  expect(privateRecording.issue).toContain('补录');
  const track = view.sources.find((r: any) => r.kind === 'music');
  const body = { purpose: 'internal', revision: view.revision, language: 'yue', selected: [track.ref] };
  expect((await pack({ ...body, purpose: 'commercial' })).status).toBe(409);
  expect((await pack({ ...body, language: 'bad' })).status).toBe(400);
  expect((await pack({ ...body, selected: [privateRecording.ref] })).status).toBe(409);
  await applyTrackEdits(id, [
    { trackType: 'subtitle', segmentKey: 'subtitle-shot-1', customText: '等一下。', startOffsetSec: 0.2 },
  ]);
  expect((await pack(body)).status).toBe(409);
  const res = await pack({ ...body, revision: (await get()).revision });
  expect(res.status).toBe(200);
  expect(res.headers.get('X-Stem-Count')).toBe('0');
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  expect(Object.keys(files).sort()).toEqual(['README.txt', 'manifest.json', 'subtitles.srt']);
  const output = Buffer.from(files['subtitles.srt']).toString('utf8');
  expect(output).toContain('00:00:00,200');
  expect(output).toContain('等一下。');
  expect(output).not.toContain('等阵。');
  const rawIndex = Buffer.from(files['manifest.json']).toString('utf8');
  expect(rawIndex).not.toMatch(/serve-file|do not export|absent.wav/);
  const index = JSON.parse(rawIndex);
  expect(index.missing).toHaveLength(3);
  expect(index.dialogueLanguage).toBe('yue');
  expect(index.subtitleLanguage).toBe('zh');
});
it('rejects an inferred project clock rather than inventing a time for the editor', async () => {
  const { id, ctx, request, owner } = setup();
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1, dialogue: '等我。' }] },
  });
  expect((await GET(request(owner), ctx)).status).toBe(422);
});
