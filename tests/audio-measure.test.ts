import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/audio-measure/route';
import { audioVerdict, measurePcm } from '@/lib/audio-measure';
import { probeSound } from '@/lib/audio-probe';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { stereoWave } from '@/lib/mix-preview';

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
    return new Request('http://localhost/api/projects/' + id + '/audio-measure', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
function fixture() {
  return Buffer.from(
    stereoWave(
      Int16Array.from({ length: 192000 }, (_, i) =>
        i >= 76800 && i < 124800
          ? 0
          : i >= 24000 && i < 33600 && !(i % 2)
            ? 32767
            : Math.round(4400 * Math.sin((i * 2 * Math.PI * 440) / 96000)),
      ),
    ),
  );
}
it('locates full scale and sustained low signal on native channels, reports true peak and extracts a WAV', async () => {
  const source = fixture();
  const r = await probeSound(source);
  if (r instanceof Uint8Array) throw Error('unexpected clip');
  expect(r).toMatchObject({
    rate: 48000,
    frames: 96000,
    channels: 2,
    samplePeak: 0,
    durationMs: 2000,
    silent: false,
  });
  expect(r.integrated).toBeGreaterThan(-30);
  expect(r.integrated).toBeLessThan(-10);
  expect(r.truePeak).toBeGreaterThanOrEqual(0);
  expect(r.faults).toEqual([
    { kind: 'clip', channel: 1, fromMs: 250, untilMs: 350 },
    { kind: 'quiet', fromMs: 800, untilMs: 1300 },
  ]);
  expect(await probeSound(source, undefined, 800)).toEqual(expect.any(Uint8Array));
  const clip = await probeSound(source, undefined, 800);
  if (!(clip instanceof Uint8Array)) throw Error('missing clip');
  expect(clip.length).toBe(44 + 1700 * 192);
  expect(
    Buffer.from(clip)
      .subarray(44)
      .equals(source.subarray(44 + 300 * 192)),
  ).toBe(true);
  await expect(probeSound(source, undefined, 500)).rejects.toThrow('位置已变化');
}, 30000);
it('distinguishes a silent track, an empty track, and corrupt audio', async () => {
  const silent = await probeSound(Buffer.from(stereoWave(new Int16Array(96000))));
  if (silent instanceof Uint8Array) throw Error('unexpected clip');
  expect(silent).toMatchObject({
    silent: true,
    integrated: null,
    truePeak: null,
    samplePeak: null,
    faults: [{ kind: 'quiet', fromMs: 0, untilMs: 1000 }],
  });
  expect(audioVerdict(silent)).toBe('整轨无声');
  await expect(probeSound(Buffer.from(stereoWave(new Int16Array(0))))).rejects.toThrow('空音轨');
  await expect(probeSound(Buffer.alloc(0))).rejects.toThrow('空文件');
  await expect(probeSound(Buffer.from('broken'))).rejects.toThrow('无法解码');
}, 20000);
it('does not invent loudness for a short clip or combine alternating full-scale polarity', () => {
  const raw = Buffer.alloc(400 * 4);
  for (let i = 0; i < 400; i++) raw.writeFloatLE(i % 2 ? -1 : 1, i * 4);
  const x = measurePcm(raw, 8000, 1, 'Summary:\n I: -12.0 LUFS');
  expect(x.integrated).toBeNull();
  expect(x.truePeak).toBeNull();
  expect(x.faults).toEqual([]);
  expect(audioVerdict(x)).toBe('读数不足');
  raw.writeFloatLE(NaN, 4);
  expect(() => measurePcm(raw, 8000, 1, '')).toThrow();
});
it('attributes a single-channel overload at end of file without treating a short pause as an error', () => {
  const raw = Buffer.alloc(2000 * 2 * 4);
  for (let i = 1992; i < 2000; i++) raw.writeFloatLE(-1, i * 8 + 4);
  const x = measurePcm(raw, 8000, 2, '');
  expect(x.faults).toEqual([{ kind: 'clip', fromMs: 249, untilMs: 250, channel: 2 }]);
  expect(audioVerdict(x)).toContain('峰值');
});
it('checks project access, rights and exact media revision before attempting to read any audio', async () => {
  const { id, owner, editor, reader, stranger, ctx, request } = setup();
  expect((await GET(request(stranger), ctx)).status).toBe(403);
  expect((await POST(request(stranger, {}), ctx)).status).toBe(403);
  expect((await (await GET(request(reader), ctx)).json()).edit).toBe(false);
  expect((await POST(request(reader, { ref: 'unknown', revision: 'stale' }), ctx)).status).toBe(403);
  expect((await POST(request(reader, { ref: 'unknown', revision: 'stale', at: 20 }), ctx)).status).toBe(403);
  const tracks = async () => (await (await GET(request(reader), ctx)).json()).tracks;
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: {
      shots: [
        { shotNumber: 2, duration: 1.25 },
        { shotNumber: 8, duration: 2 },
      ],
    },
  });
  await createAsset({
    projectId: id,
    type: 'shot-audio',
    name: '本地声',
    shotNumber: 8,
    mediaUrls: ['/api/serve-file?key=example.wav'],
    data: {},
  });
  await createAsset({
    projectId: id,
    type: 'final_video',
    name: '外链',
    mediaUrls: ['https://example.invalid/sample.mp4'],
    data: {},
  });
  const items = await tracks();
  expect(items.length).toBe(2);
  expect(JSON.stringify(items)).not.toContain('example');
  const snap = items.find((x: any) => x.shot === 8);
  expect(snap.startMs).toBe(1250);
  expect((await POST(request(owner, snap), ctx)).status).toBe(422);
  for (const row of (await projectRights(id, 'internal')).rows)
    await setRights(id, { ...row, source: '原创', scope: 'internal', expires: '' });
  expect((await POST(request(editor, snap), ctx)).status).toBe(409);
  const next = (await tracks()).find((x: any) => x.shot === 8);
  expect(next.issue).toBe('');
  expect((await POST(request(editor, next), ctx)).status).toBe(422);
  expect((await POST(request(editor, { url: 'no' }), ctx)).status).toBe(400);
});
