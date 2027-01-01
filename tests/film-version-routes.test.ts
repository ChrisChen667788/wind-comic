import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { db, now } from '@/lib/db';
import { createProject, updateProjectById } from '@/lib/repos/project-repo';
import { createAsset, listAssetsByType, upsertAsset } from '@/lib/repos/asset-repo';
import { resolveVerifiedServeFilePath, serveFilePathUrl } from '@/lib/serve-file-sign';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';
import { execFileSync } from 'node:child_process';
import { GET, POST } from '@/app/api/projects/[id]/film-versions/route';

const m = vi.hoisted(() => ({
  user: 'film-versions-test',
  llm: vi.fn(),
  voice: vi.fn(),
  compose: vi.fn(),
  real: false,
}));
vi.mock('@/app/api/auth/lib', async (original) => ({
  ...(await original<typeof import('@/app/api/auth/lib')>()),
  getUserFromRequest: () => (m.user ? { sub: m.user } : null),
}));
vi.mock('@/lib/llm-client', () => ({ callLLMWithFallback: m.llm }));
vi.mock('@/lib/tts-providers/registry', async (original) => ({
  ...(await original<typeof import('@/lib/tts-providers/registry')>()),
  dispatchTTSGenerate: m.voice,
}));
vi.mock('@/services/video-composer', async (original) => {
  const actual = await original<typeof import('@/services/video-composer')>();
  return { ...actual, composeVideo: (opts: any) => (m.real ? actual.composeVideo(opts) : m.compose(opts)) };
});
vi.mock('@/lib/film-health', async (original) => {
  const actual = await original<typeof import('@/lib/film-health')>();
  return {
    ...actual,
    probeMediaFull: (p: string) => (m.real ? actual.probeMediaFull(p) : { hasAudio: true, durationSec: 2 }),
  };
});

const dir = mkdtempSync(path.join(tmpdir(), 'wind-dub-'));
const output = path.join(dir, 'dub.mp4');
const source = {
  title: '测试',
  shots: [{ shotNumber: 1, dialogue: '你好朋友', duration: 2, speaker: '甲', visualPrompt: 'A still field' }],
};
const response = (text = 'Hello friend') => ({
  ok: true,
  content: JSON.stringify({
    title: 'Test',
    shots: [{ shotNumber: 1, dialogue: text, speaker: 'other', duration: 500 }],
  }),
});
const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function call(id: string, body?: unknown) {
  const req = new Request(
    'http://localhost/api/projects/' + id + '/film-versions',
    body ? { method: 'POST', body: JSON.stringify(body) } : {},
  );
  const r = await (body ? POST : GET)(req, params(id));
  return { status: r.status, ...(await r.json()) };
}
const apply = (id: string, v: string, language = 'en') => call(id, { language, apply: true, versionId: v });
const generate = (id: string, language = 'en') => call(id, { language, apply: false });
async function project(video = true, fallback = false) {
  const { id } = await createProject({
    userId: 'film-versions-test',
    title: 'Example',
    description: '',
    coverUrls: [],
  });
  await updateProjectById(id, { script_data: JSON.stringify(source) });
  if (!fallback) await createAsset({ projectId: id, type: 'script', name: '剧本', data: source });
  if (video)
    await createAsset({
      projectId: id,
      type: 'video',
      shotNumber: 1,
      name: 'clip',
      mediaUrls: [serveFilePathUrl(path.join(dir, 'source.mp4'))],
    });
  return id;
}
beforeAll(() => {
  db.prepare(
    "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,?,?,'user',?)",
  ).run(m.user, 'films@test.local', 'x', 'Tester', now());
  writeFileSync(path.join(dir, 'source.mp4'), 'source');
  writeFileSync(output, 'stub');
});
afterAll(() => rmSync(dir, { force: true, recursive: true }));
beforeEach(() => {
  m.real = false;
  m.user = 'film-versions-test';
  m.llm.mockReset().mockResolvedValue(response());
  m.voice.mockReset().mockResolvedValue({ result: { audioUrl: 'data:audio/mpeg;base64,AA==' } });
  m.compose
    .mockReset()
    .mockResolvedValue({
      hasVoiceover: true,
      mixedVoiceShots: [1],
      clipCount: 1,
      skippedShots: [],
      outputPath: output,
      renderedDurations: [],
      renderedTransitions: [],
    });
});

describe('reviewed film deliveries', () => {
  it('keeps each draft, pins the older review across newer drafts and leaves original film and timeline untouched', async () => {
    const id = await project();
    for (const type of ['final_video', 'timeline'])
      await createAsset({ projectId: id, type, name: 'primary', data: { original: true } });
    const a = await generate(id);
    m.llm.mockResolvedValueOnce(response('The newer line'));
    const b = await generate(id);
    expect(a.version.id).not.toBe(b.version.id);
    expect(a.version.lines).toEqual([{ shotNumber: 1, source: '你好朋友', text: 'Hello friend' }]);
    expect(m.voice).not.toHaveBeenCalled();
    const first = await apply(id, a.version.id);
    expect(first).toMatchObject({
      status: 200,
      applied: true,
      version: { id: a.version.id, status: 'ready', voiceover: 1 },
    });
    expect(m.voice).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello friend', language: 'en-US' }));
    expect(m.compose.mock.calls[0][0].clips[0]).toMatchObject({
      dialogue: 'Hello friend',
      speaker: '甲',
      duration: 2,
    });
    expect((await apply(id, a.version.id)).version.finalVideoUrl).toEqual(first.version.finalVideoUrl);
    expect(m.voice).toHaveBeenCalledTimes(1);
    expect(m.llm).toHaveBeenCalledTimes(2);
    expect((await call(id)).versions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'draft', id: b.version.id }),
        expect.objectContaining({ status: 'ready', id: a.version.id }),
      ]),
    );
    for (const type of ['final_video', 'timeline']) {
      const rows = await listAssetsByType(id, type);
      expect(rows).toHaveLength(1);
      expect(JSON.parse(rows[0].data)).toEqual({ original: true });
    }
    expect(
      JSON.parse((db.prepare('SELECT script_data FROM projects WHERE id=?').get(id) as any).script_data),
    ).toEqual(source);
  });
  it('rejects missing, foreign and stale reviews before billing, supports projects with only script_data', async () => {
    const id = await project(true, true),
      other = await project();
    const v = (await generate(id)).version;
    expect((await apply(other, v.id)).code).toBe('VERSION_NOT_FOUND');
    expect((await apply(id, v.id, 'ja')).code).toBe('VERSION_NOT_FOUND');
    expect((await call(id, { language: 'en', apply: true })).code).toBe('VERSION_REQUIRED');
    await updateProjectById(id, { script_data: JSON.stringify({ ...source, title: '已改' }) });
    expect((await apply(id, v.id)).code).toBe('STALE_SOURCE');
    expect((await call(id)).versions[0].stale).toBe(true);
    m.user = 'unknown';
    expect((await call(id)).status).toBe(403);
    m.user = '';
    expect((await apply(id, v.id)).status).toBe(401);
    expect(m.voice).not.toHaveBeenCalled();
    expect(m.llm).toHaveBeenCalledTimes(1);
  });
  it('does not silently accept unsupported languages, reordered shot IDs or a missing clip', async () => {
    const id = await project(false);
    expect((await generate(id, 'xx')).status).toBe(400);
    expect((await generate(id, 'zh')).status).toBe(400);
    expect(m.llm).not.toHaveBeenCalled();
    const v = (await generate(id)).version;
    expect((await apply(id, v.id)).code).toBe('NO_VIDEO');
    m.llm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ shots: [{ shotNumber: 2, dialogue: 'Incorrect' }] }),
    });
    expect((await generate(id)).code).toBe('INVALID_TRANSLATION');
    expect((await call(id)).versions).toHaveLength(1);
    expect(m.voice).not.toHaveBeenCalled();
  });
  it('fails visibly for missing TTS, a dropped mix, skipped shots or a composer exception and retries without retranslating', async () => {
    const id = await project(),
      v = (await generate(id)).version;
    m.voice.mockResolvedValueOnce({ result: null, tried: [] });
    expect(await apply(id, v.id)).toMatchObject({
      code: 'DUBBING_FAILED',
      version: { status: 'failed', failedShots: [1] },
    });
    expect(m.compose).not.toHaveBeenCalled();
    m.compose.mockResolvedValueOnce({
      clipCount: 1,
      skippedShots: [],
      hasVoiceover: true,
      mixedVoiceShots: [],
    });
    expect((await apply(id, v.id)).code).toBe('DUBBING_FAILED');
    m.compose.mockResolvedValueOnce({ clipCount: 0, skippedShots: [1] });
    expect((await apply(id, v.id)).code).toBe('SHOTS_CHANGED');
    m.compose.mockRejectedValueOnce(new Error('fixture'));
    expect((await apply(id, v.id)).code).toBe('COMPOSE_FAILED');
    expect((await apply(id, v.id)).version.status).toBe('ready');
    expect(m.llm).toHaveBeenCalledTimes(1);
  });
  it('claims an in-flight draft once, including a second tab', async () => {
    const id = await project(),
      v = (await generate(id)).version;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    m.voice.mockImplementationOnce(async () => {
      await pending;
      return { result: { audioUrl: 'fake' } };
    });
    const first = apply(id, v.id);
    await vi.waitFor(() => expect(m.voice).toHaveBeenCalledTimes(1));
    try {
      expect((await call(id)).versions[0].status).toBe('rendering');
      expect((await apply(id, v.id)).code).toBe('BUSY');
    } finally {
      release();
    }
    expect((await first).version.status).toBe('ready');
    expect(m.voice).toHaveBeenCalledTimes(1);
  });
  it('keeps two language cuts independently selectable even if the source changes during the second mix', async () => {
    const id = await project();
    const en = (await generate(id)).version;
    const first = await apply(id, en.id);
    m.llm.mockResolvedValueOnce(response('안녕하세요 친구'));
    const ko = (await generate(id, 'ko')).version;
    const alt = path.join(dir, 'ko.mp4');
    writeFileSync(alt, 'second');
    m.compose.mockImplementationOnce(async () => {
      await upsertAsset({
        projectId: id,
        type: 'script',
        name: '剧本',
        data: { ...source, title: '修改标题' },
      });
      return {
        hasVoiceover: true,
        mixedVoiceShots: [1],
        clipCount: 1,
        skippedShots: [],
        outputPath: alt,
        renderedDurations: [],
        renderedTransitions: [],
      };
    });
    const second = await apply(id, ko.id, 'ko');
    expect(second.version).toMatchObject({ status: 'ready', language: 'ko', stale: true });
    expect(second.version.finalVideoUrl).not.toEqual(first.version.finalVideoUrl);
    expect(m.voice).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: '안녕하세요 친구', language: 'ko-KR' }),
    );
    expect((await call(id)).versions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          language: 'en',
          status: 'ready',
          stale: true,
          finalVideoUrl: first.version.finalVideoUrl,
        }),
        expect.objectContaining({
          language: 'ko',
          status: 'ready',
          stale: true,
          finalVideoUrl: second.version.finalVideoUrl,
        }),
      ]),
    );
    expect((await apply(id, en.id)).version.finalVideoUrl).toBe(first.version.finalVideoUrl);
    expect(m.voice).toHaveBeenCalledTimes(2);
  });
  it('selects the latest take, resolves local music, and rejects incompatible clips before any TTS', async () => {
    const id = await project();
    const newer = path.join(dir, 'lipsync.mp4');
    writeFileSync(newer, 'later take');
    const extra = await createAsset({
      projectId: id,
      type: 'video',
      name: 'retake',
      shotNumber: 1,
      mediaUrls: [serveFilePathUrl(newer)],
    });
    db.prepare('UPDATE project_assets SET updated_at=? WHERE id=?').run('2099-01-01T00:00:00.000Z', extra.id);
    const music = serveFilePathUrl(path.join(dir, 'background.mp3'));
    writeFileSync(path.join(dir, 'background.mp3'), 'local');
    await createAsset({ projectId: id, type: 'music', name: 'background', mediaUrls: [music] });
    const v = (await generate(id)).version;
    expect((await apply(id, v.id)).version.status).toBe('ready');
    expect(m.compose.mock.calls[0][0]).toMatchObject({
      clips: [{ shotNumber: 1, videoUrl: newer }],
      musicUrl: music,
    });
    db.prepare('UPDATE project_assets SET media_urls=? WHERE id=?').run(
      JSON.stringify(['data:video/mp4;base64,AA==']),
      extra.id,
    );
    const invalid = (await generate(id)).version;
    expect((await apply(id, invalid.id)).code).toBe('NO_VIDEO');
    expect(m.voice).toHaveBeenCalledTimes(1);
  });
  it('rolls the script alias back when the immutable draft cannot be saved', async () => {
    const id = await project();
    db.exec(
      "CREATE TEMP TRIGGER reject_test_version BEFORE INSERT ON project_assets WHEN NEW.type = 'localized_film' BEGIN SELECT RAISE(ABORT,'test write failure'); END",
    );
    try {
      await expect(generate(id)).rejects.toThrow('test write failure');
    } finally {
      db.exec('DROP TRIGGER reject_test_version');
    }
    expect((await listAssetsByType(id, 'script')).map((x) => x.name)).toEqual(['剧本']);
    expect((await call(id)).versions).toEqual([]);
  });
  it('runs a real local FFmpeg mix with synthetic audio and an isolated clip, detects missing output on refresh', async () => {
    m.real = true;
    const exe = resolveFFmpegPath();
    execFileSync(exe, [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=320x180:r=24:d=2',
      '-c:v',
      'libx264',
      path.join(dir, 'source.mp4'),
    ]);
    const mp3 = execFileSync(exe, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=420:duration=1',
      '-c:a',
      'libmp3lame',
      '-f',
      'mp3',
      'pipe:1',
    ]);
    m.voice.mockResolvedValue({ result: { audioUrl: 'data:audio/mpeg;base64,' + mp3.toString('base64') } });
    const id = await project();
    m.llm.mockResolvedValue(response('Привет, мой друг!'));
    const v = (await generate(id, 'ru')).version;
    const film = await apply(id, v.id, 'ru');
    expect(film).toMatchObject({ applied: true, version: { status: 'ready', voiceover: 1 } });
    expect(m.voice).toHaveBeenCalledWith(expect.objectContaining({ language: 'ru-RU' }));
    const file = resolveVerifiedServeFilePath(film.version.finalVideoUrl)!;
    expect(file).toBeTruthy();
    try {
      expect(readFileSync(file).length).toBeGreaterThan(1024);
    } finally {
      rmSync(file, { force: true });
    }
    expect((await call(id)).versions[0]).toMatchObject({ status: 'failed', error: 'OUTPUT_MISSING' });
  }, 60_000);
});

it('rejects a brand request attached to a reviewed translation before rendering', async () => {
  const id = await project();
  const { version } = await generate(id);
  const { POST: makeCut } = await import('@/app/api/projects/[id]/recompose/route');
  const body = { language: 'en', versionId: version.id, brandKit: { id: 'draft', revision: 1 } };
  const req = new Request('http://localhost/api/projects/' + id + '/recompose', {
    method: 'POST', body: JSON.stringify(body),
  });
  expect((await makeCut(req, params(id))).status).toBe(400);
  expect(m.voice).not.toHaveBeenCalled();
  expect(m.compose).not.toHaveBeenCalled();
});
