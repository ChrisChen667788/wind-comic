import { expect, it, vi, afterEach } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET, PATCH } from '@/app/api/series/[id]/recap/route';
import { POST } from '@/app/api/series/[id]/generate/route';
import { assembleRecap } from '@/lib/recap-review';
import { recapSources, reviewedRecap } from '@/lib/recap-sources';

const spies = vi.hoisted(() => ({
  budget: vi.fn(async () => ({ allow: true })),
  run: vi.fn(async (_v: unknown) => {}),
  queue: vi.fn(async (_v: unknown) => {}),
}));
vi.mock('@/lib/budget-enforce', () => ({ assertBudget: spies.budget }));
vi.mock('@/lib/pipeline-worker', () => ({ ensurePipelineWorker: vi.fn() }));
vi.mock('@/lib/create-pipeline', () => ({ runCreatePipeline: spies.run }));
vi.mock('@/lib/repos/pipeline-job-repo', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  enqueuePipelineJob: spies.queue,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const rows = [
  { id: 'one', episode_number: 1, description: '阿夜找到一只表。\n 她听到脚步。', title: 'one' },
  { id: 'two', episode_number: 2, description: '', title: '旧照片' },
  { id: 'three', episode_number: 3, description: '回到故乡', title: 'three' },
  { id: 'four', episode_number: 4, description: '表的主人出现', title: 'four' },
];
it('keeps source order, excludes future and current text and accepts only earlier exact fragments', () => {
  const target = rows[2];
  const { excerpts, digest } = recapSources([...rows].reverse(), target);
  expect(excerpts.map((e) => e.text)).toEqual(['阿夜找到一只表。', '她听到脚步。', '旧照片']);
  expect(excerpts[2].source).toBe('title');
  const chosen = [excerpts[2].key, excerpts[0].key];
  expect(assembleRecap(excerpts, chosen)).toBe('第1集:阿夜找到一只表。\n第2集:旧照片');
  expect(reviewedRecap(rows, { ...target, recap_review: JSON.stringify({ digest, chosen }) })).toBe(
    '第1集:阿夜找到一只表。\n第2集:旧照片',
  );
  expect(assembleRecap(excerpts, [chosen[0], chosen[0]])).toBeNull();
  expect(assembleRecap(excerpts, [rows[3].description])).toBeNull();
  expect(recapSources(rows, rows[0]).excerpts).toEqual([]);
  expect(recapSources(rows, { ...target, episode_number: null }).excerpts).toEqual([]);
});
it('checks the size including source labels and never splits a unicode character', () => {
  const { excerpts } = recapSources([{ ...rows[0], description: '🚂'.repeat(1201) }], rows[1]);
  expect(excerpts.map((e) => e.text).join('')).toBe('🚂'.repeat(1201));
  expect(
    assembleRecap(
      excerpts,
      excerpts.map((e) => e.key),
    ),
  ).toBeNull();
});
it('rejects stale and damaged approvals but ignores changes to future episodes', () => {
  const { digest, excerpts } = recapSources(rows, rows[2]);
  const target = { ...rows[2], recap_review: JSON.stringify({ digest, chosen: [excerpts[0].key] }) };
  expect(reviewedRecap([...rows.slice(0, 3), { ...rows[3], description: 'new' }], target)).toContain('找到');
  expect(reviewedRecap(rows.slice(1), target)).toBeNull();
  expect(reviewedRecap(rows, { ...target, episode_number: 2 })).toBeNull();
  expect(reviewedRecap(rows, { ...target, recap_review: '{' })).toBeNull();
});
function setup() {
  const series = nanoid(),
    owner = nanoid(),
    other = nanoid();
  const ctx = { params: Promise.resolve({ id: series }) };
  for (const id of [owner, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
    ).run(id, id + '@example.invalid', now());
  const projects = rows.map((e) => {
    const id = nanoid();
    db.prepare(
      'INSERT INTO projects(id,user_id,title,description,status,created_at,updated_at,series_id,episode_number) VALUES(?,?,?,?,?,?,?,?,?)',
    ).run(
      id,
      owner,
      e.title,
      e.description,
      e.episode_number === 3 ? 'draft' : 'completed',
      now(),
      now(),
      series,
      e.episode_number,
    );
    return id;
  });
  const project = projects[2];
  const request = (method: string, user: string, body?: object) =>
    new Request('http://localhost/?project=' + project, {
      method,
      headers: user
        ? {
            authorization: 'Bearer ' + signToken({ id: user, role: 'user' }),
            'content-type': 'application/json',
          }
        : {},
      body: JSON.stringify(body),
    });
  const get = (user = owner) => GET(request('GET', user), ctx);
  const save = (revision: string, chosen: unknown, user = owner) =>
    PATCH(request('PATCH', user, { project, revision, chosen }), ctx);
  const generate = () => POST(request('POST', owner, {}), ctx);
  return { projects, project, other, get, save, generate };
}
it('checks owners, stale saves and explicit reset', async () => {
  const { get, save, other } = setup();
  expect((await get('')).status).toBe(401);
  expect((await get(other)).status).toBe(404);
  const v = await (await get()).json();
  expect(JSON.stringify(v)).not.toContain('表的主人出现');
  expect((await save(v.revision, [], other)).status).toBe(404);
  expect((await save(v.revision, ['forged'])).status).toBe(400);
  const empty = await (await save(v.revision, [])).json();
  expect(empty.chosen).toEqual([]);
  expect((await save(v.revision, null)).status).toBe(409);
  const cleared = await (await save(empty.revision, null)).json();
  expect(cleared.chosen).toBeNull();
  expect(cleared.automatic).toContain('找到');
});
it('stops all generation before budget and status changes after edits to a prior episode', async () => {
  const { projects, project, get, save, generate } = setup();
  const v = await (await get()).json();
  expect((await save(v.revision, [v.excerpts[0].key])).status).toBe(200);
  db.prepare('UPDATE projects SET description=? WHERE id=?').run('原文变更', projects[0]);
  const stale = await (await get()).json();
  expect(stale.stale).toBe(true);
  expect(stale.chosen).toBeNull();
  expect((await generate()).status).toBe(409);
  expect(spies.budget).not.toHaveBeenCalled();
  expect(spies.queue).not.toHaveBeenCalled();
  expect(spies.run).not.toHaveBeenCalled();
  expect(db.prepare('SELECT status FROM projects WHERE id=?').get(project)).toEqual({ status: 'draft' });
});
it.each(['0', '1'])('passes only checked lines to the generation input with queue %s', async (queue) => {
  vi.stubEnv('PIPELINE_QUEUE', queue);
  const { get, save, generate } = setup();
  const v = await (await get()).json();
  expect((await save(v.revision, [v.excerpts[0].key])).status).toBe(200);
  expect((await generate()).status).toBe(200);
  const spy = queue === '1' ? spies.queue : spies.run;
  await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  const input: any = spy.mock.calls[0][0];
  const payload = queue === '1' ? input.payload : input;
  expect(payload.seriesRecap).toBe('第1集:阿夜找到一只表。');
  expect(payload.idea).toContain('回到故乡');
  expect(payload.idea).not.toMatch(/表的主人|脚步|旧照片/);
});
