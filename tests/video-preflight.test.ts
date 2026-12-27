import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { hasShotSubject, shotSelection, type VideoReadiness } from '@/lib/shot-video-capabilities';
import { readCreationRequirements } from '@/lib/creation-requirements';

const state = vi.hoisted(() => ({ read: vi.fn(), budget: vi.fn(), normalize: vi.fn() }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'tester' }) }));
vi.mock('@/lib/shot-video-runtime', () => ({ videoReadiness: state.read }));
vi.mock('@/lib/budget-enforce', () => ({ assertBudget: state.budget }));
vi.mock('@/lib/idea-normalizer', () => ({ normalizeIdea: state.normalize }));

const snapshot: VideoReadiness = {
  videoPriority: 'registry',
  storage: { driver: 'local' },
  shotCapabilities: { '5s': { first: ['Seedance'], subject: [], last: [], subjectLast: [] } },
};
const selection = shotSelection(snapshot, '5s', false);
async function post(body: Record<string, unknown>) {
  const { POST } = await import('@/app/api/create-stream/route');
  return POST(
    new NextRequest('http://localhost/api/create-stream', {
      method: 'POST',
      body: JSON.stringify({ idea: '原创动画的分镜', duration: '5s', videoPreflight: selection, ...body }),
    }),
  );
}
beforeEach(() => {
  state.read.mockResolvedValue(snapshot);
  state.budget.mockResolvedValue({ allow: false, guard: { message: 'fixture' } });
});
afterEach(() => vi.clearAllMocks());

it.each([
  { duration: '10s' },
  { duration: '3s' },
  { videoPreflight: null },
  { videoPreflight: shotSelection({ videoPriority: 'demo' }, '5s', false) },
  { lockedCharacters: [{ name: '小北', imageUrl: '/api/serve-file?file=c.png' }] },
  { references: [{ kind: 'image', role: '角色', url: 'https://example.invalid/c.png' }] },
])('rejects a stale or unsupported reviewed selection before budget or generation %#', async (body) => {
  const r = await post(body);
  expect(r.status).toBe(409);
  expect((await r.json()).code).toBe('video_profile_changed');
  expect(state.budget).not.toHaveBeenCalled();
  expect(state.normalize).not.toHaveBeenCalled();
});
it('rejects a changed order even with the same duration', async () => {
  state.read.mockResolvedValue({ ...snapshot, storage: { driver: 's3' } });
  expect((await post({})).status).toBe(409);
  state.read.mockResolvedValue({ ...snapshot, shotCapabilities: { '5s': { first: ['MiniMax'] } } });
  expect((await post({})).status).toBe(409);
  expect(state.budget).not.toHaveBeenCalled();
});
it('preserves existing and compatible callers and still checks their budgets', async () => {
  expect((await post({})).status).toBe(402);
  expect((await post({ videoPreflight: undefined })).status).toBe(402);
  expect(state.read).toHaveBeenCalledTimes(1);
  expect(state.budget).toHaveBeenCalledTimes(2);
  expect(state.normalize).not.toHaveBeenCalled();
});
it('does not mislabel props, missing faces or pasted data as a cast lock', () => {
  expect(
    hasShotSubject([{ name: '' }], [{ kind: 'image', role: '道具', url: 'https://example.invalid' }]),
  ).toBe(false);
  expect(hasShotSubject([], [{ kind: 'image', role: '角色', url: 'data:image/png;base64,AA==' }])).toBe(
    false,
  );
  expect(readCreationRequirements('剧本', '5s').defaultShotSeconds).toBe(5);
  expect(readCreationRequirements('剧本', '15s').defaultShotSeconds).toBeUndefined();
});
it('unavailable runtime does not fall through to paid work', async () => {
  state.read.mockRejectedValueOnce(Error('unavailable'));
  const r = await post({});
  expect(r.status).toBe(503);
  expect(state.budget).not.toHaveBeenCalled();
  expect(state.normalize).not.toHaveBeenCalled();
});

it('rechecks the opaque revision even when the candidate labels are identical', async () => {
  const checked = { ...snapshot, shotRevisions: { '5s/first': 'initial' } };
  state.read.mockResolvedValue({ ...checked, shotRevisions: { '5s/first': 'reordered' } });
  expect((await post({ videoPreflight: shotSelection(checked, '5s', false) })).status).toBe(409);
  expect(state.budget).not.toHaveBeenCalled();
  expect(state.normalize).not.toHaveBeenCalled();
});
