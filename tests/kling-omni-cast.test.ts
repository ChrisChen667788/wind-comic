import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';
import sharp from 'sharp';
import { GET, POST } from '@/app/api/tools/kling-elements/route';
import { trialInputs, validatePlan } from '@/lib/omni-cast';

const admin = vi.hoisted(() => vi.fn());
const library = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());
vi.mock('@/lib/operator-access', () => ({ requireAdmin: admin }));
vi.mock('@/lib/repos/character-repo', () => ({ listCharactersByUser: library }));
vi.mock('@/lib/asset-storage', async original => ({
  ...await original<typeof import('@/lib/asset-storage')>(), persistAsset: save,
}));

const endpoint = 'http://localhost/api/tools/kling-elements';
const http = vi.fn<typeof fetch>();
const roles = [
  { id: 'private-role-a', name: '纸舟', elementId: '9123456789012345678', action: '从左边走来' },
  { id: 'private-role-b', name: '白帆', elementId: '9123456789012345679', action: '从右边挥手' },
];
const plan = { mode: 'elements' as const, scene: '运河晨光，镜头推进。', roles };
const rows = roles.map(({ id, name }) => ({ user_id: 'self', id, name, description: 'private-description' }));
let frame: string;
beforeAll(async () => {
  const png = await sharp({ create: { width: 360, height: 640, channels: 3, background: '#587693' } })
    .withMetadata().png().toBuffer();
  frame = 'data:image/png;base64,' + png.toString('base64');
});
beforeEach(() => {
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('KLING_OMNI_API_KEY', 'fixture-only');
  vi.stubGlobal('fetch', http);
  http.mockReset().mockRejectedValue(new Error('hidden-upstream-payload'));
  admin.mockReset().mockResolvedValue({ userId: 'self' });
  library.mockReset().mockResolvedValue([...rows, { ...rows[0], id: 'foreign', user_id: 'other' }]);
  save.mockReset().mockResolvedValue({ url: '/local/clip' });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function send(extra = {}, confirmed = 'elements', site = 'same-origin') {
  return POST(new Request(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Confirm-Kling-Trial': confirmed, 'Sec-Fetch-Site': site },
    body: JSON.stringify({ plan, aspect: '9:16', frame, ...extra }),
  }));
}
function accepted() {
  http.mockResolvedValueOnce(Response.json({ code: 0, data: { id: 'fixture1', status: 'submitted' } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: [
      { id: 'fixture1', status: 'succeeded', outputs: [{ type: 'video', url: 'https://example.invalid/clip' }] },
    ] }));
}
it('only lists local character names and IDs for the active administrator', async () => {
  const response = await GET(new Request(endpoint));
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect(await response.json()).toEqual({ characters: roles.map(({ id, name }) => ({ id, name })) });
  expect(library).toHaveBeenCalledWith('self');
  expect(http).not.toHaveBeenCalled();
});

it('sends one first frame, exact long element IDs in role order and only the previewed prompt', async () => {
  accepted();
  const response = await send();
  expect(await response.json()).toEqual({ videoUrl: '/local/clip' });
  expect(http).toHaveBeenCalledTimes(2);
  const body = JSON.parse(String(http.mock.calls[0][1]?.body));
  const { prompt } = trialInputs(plan);
  expect(prompt).toMatch(/@actor_1 .*从左边走来\n@actor_2 .*从右边挥手/);
  expect(body.contents).toEqual([
    { type: 'prompt', text: prompt }, { type: 'first_frame', url: expect.any(String) },
    { type: 'element', id: 'actor_1', element_id: roles[0].elementId },
    { type: 'element', id: 'actor_2', element_id: roles[1].elementId },
  ]);
  expect((await sharp(Buffer.from(body.contents[1].url, 'base64')).metadata()).exif).toBeUndefined();
  expect(JSON.stringify(body)).not.toMatch(/private-role|白帆|纸舟|private-description/);
});

it('requires explicit matching frame-only confirmation, removes bindings and leaves the original frame intact', async () => {
  const fallback = { ...plan, mode: 'frame', roles: [] };
  expect((await send({ plan: fallback })).status).toBe(400);
  expect((await send({}, 'frame')).status).toBe(400);
  expect(http).not.toHaveBeenCalled();
  accepted();
  expect((await send({ plan: fallback }, 'frame')).status).toBe(200);
  const body = JSON.parse(String(http.mock.calls[0][1]?.body));
  expect(body.contents).toEqual([{ type: 'prompt', text: plan.scene }, { type: 'first_frame', url: expect.any(String) }]);
  expect((await sharp(Buffer.from(body.contents[1].url, 'base64')).metadata()).height).toBe(640);
  expect(library).not.toHaveBeenCalled();
});

it('rejects unsupported references, duplicate roles, oversize casts and forged aliases before submission', async () => {
  for (const bad of [
    { ...plan, roles: [] }, { ...plan, mode: 'frame' }, { ...plan, mode: 'refer_image' },
    { ...plan, roles: [...roles, ...roles] }, { ...plan, scene: 'override @actor_2' },
    { ...plan, roles: [roles[0], { ...roles[1], id: roles[0].id }] },
    { ...plan, roles: [roles[0], { ...roles[1], elementId: roles[0].elementId }] },
    ...[{ image: 'local' }, { elementId: 'https://example.invalid/ref' }, { elementId: 123 }, { action: '@actor_1' }]
      .map(patch => ({ ...plan, roles: [{ ...roles[0], ...patch }] })),
  ]) {
    expect(validatePlan(bad, true)).toBeTruthy();
    expect((await send({ plan: bad })).status).toBe(400);
  }
  for (const bad of [{ frame: 'data:image/png;base64,AAAA' }, { frame: 'https://example.invalid/ref' }, { contents: [] }, { aspect: '4:7' }]) {
    expect((await send(bad)).status).toBe(400);
  }
  expect(http).not.toHaveBeenCalled();
});

it('revalidates renamed, removed and foreign roles without silently switching to frame-only', async () => {
  for (const bad of [{ name: 'before-rename' }, { id: 'missing' }, { id: 'foreign' }]) {
    const response = await send({ plan: { ...plan, roles: [{ ...roles[0], ...bad }] } });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'stale' });
  }
  expect(http).not.toHaveBeenCalled();
});

it('checks operator grants, demo settings and mode confirmation before fetching a frame', async () => {
  admin.mockResolvedValueOnce(NextResponse.json({}, { status: 401 })).mockResolvedValueOnce(NextResponse.json({}, { status: 403 }));
  expect((await GET(new Request(endpoint))).status).toBe(401);
  expect((await send()).status).toBe(403);
  expect((await send({}, '')).status).toBe(409);
  expect((await send({}, 'elements', 'cross-site')).status).toBe(409);
  vi.stubEnv('MOCK_ENGINES', '1');
  expect((await send()).status).toBe(409);
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('KLING_OMNI_API_KEY', '');
  expect((await send()).status).toBe(409);
  expect(library).not.toHaveBeenCalled();
  expect(http).not.toHaveBeenCalled();
});

it('never repeats a paid create after a lost receipt and keeps upstream failures private', async () => {
  const response = await send();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: 'unconfirmed' });
  expect(http).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});
