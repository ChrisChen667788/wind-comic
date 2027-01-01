import { afterEach, expect, it, vi } from 'vitest';
import { shotSelection } from '@/lib/shot-video-capabilities';
import { videoReadiness } from '@/lib/shot-video-runtime';

const plugins = vi.hoisted(() => ({ discover: vi.fn(), select: vi.fn(), list: vi.fn() }));
vi.mock('@/lib/image-providers/builtins', () => ({}));
vi.mock('@/lib/tts-providers/builtins', () => ({}));
vi.mock('@/lib/video-providers/builtins', () => ({}));
vi.mock('@/lib/video-providers/registry', () => ({
  autoDiscoverProviders: plugins.discover,
  selectProviders: plugins.select,
  listVideoProviders: plugins.list,
}));
vi.mock('@/lib/plugin-chain-router', () => ({ videoChainPrimary: async () => true }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('includes operator-installed plugins on a cold start without exposing private labels', async () => {
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('VIDEO_PROVIDERS_DIR', 'operator-directory');
  plugins.discover.mockImplementation(async () => plugins.select.mockReturnValue([{ id: 'private-name' }]));
  const result = await videoReadiness();
  expect(plugins.discover).toHaveBeenCalledWith('operator-directory');
  expect(result.shotCapabilities?.['5s'].subjectLast).toEqual(['其他插件']);
  expect(JSON.stringify(result)).not.toMatch(/operator-directory|private-name/);
});

it('does not run discovery in demo mode', async () => {
  vi.stubEnv('MOCK_ENGINES', '1');
  vi.stubEnv('VIDEO_PROVIDERS_DIR', 'operator-directory');
  expect((await videoReadiness()).videoPriority).toBe('demo');
  expect(plugins.discover).not.toHaveBeenCalled();
});

it('reports the same video readiness and candidates on the first request after discovery', async () => {
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('VIDEO_PROVIDERS_DIR', 'operator-directory');
  const provider = { id: 'private-video', available: () => true, generate: vi.fn() };
  plugins.list.mockReturnValue([]);
  plugins.discover.mockImplementation(async () => {
    plugins.list.mockReturnValue([provider]);
    plugins.select.mockReturnValue([provider]);
  });
  const { GET } = await import('@/app/api/runtime/readiness/route');
  const response = await (await GET()).json();
  expect(response.videoOrder).toEqual(['其他插件']);
  expect(response.engines.find((item: { kind: string }) => item.kind === 'video').ready).toBe(true);
  expect(provider.generate).not.toHaveBeenCalled();
});

it('distinguishes two private providers with the same display label without exposing either ID', async () => {
  vi.stubEnv('MOCK_ENGINES', '0');
  const secret = crypto.randomUUID();
  vi.stubEnv('JWT_SECRET', secret);
  plugins.select.mockReturnValue([{ id: 'private-first' }, { id: 'private-second' }]);
  const a = await videoReadiness();
  expect(shotSelection(await videoReadiness(), '5s', false)).toBe(shotSelection(a, '5s', false));
  plugins.select.mockImplementation((input) =>
    input.hasSubjectReference
      ? [{ id: 'private-first' }, { id: 'private-second' }]
      : [{ id: 'private-second' }, { id: 'private-first' }],
  );
  const b = await videoReadiness();
  expect(a.videoOrder).toEqual(b.videoOrder);
  expect(shotSelection(b, '5s', false)).not.toBe(shotSelection(a, '5s', false));
  expect(shotSelection(b, '5s', true)).toBe(shotSelection(a, '5s', true));
  expect(JSON.stringify([a, b])).not.toMatch(/private-first|private-second/);
  expect(JSON.stringify([a, b])).not.toContain(secret);
});

it('binds the review to model and resolution without publishing the settings on public readiness', async () => {
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('SEEDANCE_ARK_MODEL', 'doubao-seedance-2-5-260628');
  vi.stubEnv('SEEDANCE_ARK_RESOLUTION', '720p');
  plugins.select.mockReturnValue([{ id: 'seedance-ark', maxDurationSec: 30 }]);
  const capture = vi.fn();
  const a = await videoReadiness({ duration: '5s', subject: true, aspect: '9:16', capture });
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture.mock.calls[0][0]).toMatchObject({
    seconds: 5,
    subject: true,
    aspect: '9:16',
    candidates: [{ model: 'doubao-seedance-2-5-260628', selected: '720p' }],
  });
  expect(JSON.stringify(a)).not.toMatch(/260628|720p/);
  vi.stubEnv('SEEDANCE_ARK_RESOLUTION', '1080p');
  const b = await videoReadiness();
  expect(shotSelection(a, '5s', true)).not.toBe(shotSelection(b, '5s', true));
  vi.stubEnv('SEEDANCE_ARK_MODEL', 'private-alias-a');
  const c = await videoReadiness();
  vi.stubEnv('SEEDANCE_ARK_MODEL', 'private-alias-b');
  const d = await videoReadiness();
  expect(shotSelection(c, '5s', true)).not.toBe(shotSelection(d, '5s', true));
  expect(JSON.stringify([c, d])).not.toContain('private-alias');
});
