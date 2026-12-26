/**
 * v13.36 —— 用 Tripo 生成模型。最要紧的是钱:先查库、不重复提交、断网不重试、只记一次账、做好了的东西不丢。
 * 对面是本机起的假 Tripo,按官方文档的格式回话;走真实 HTTP、真库、真存储。
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { getStorageDriver } from '@/lib/storage';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { realpathSync, readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';

let who = 'u-1336';
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (who ? { sub: who } : null) }));
// 出站守卫会拦本机地址;这里对面就是本机的假服务
vi.mock('@/lib/ssrf-guard', async (orig) => ({ ...(await orig<object>()), safeFetch: (u: string, i?: RequestInit) => fetch(u, i) }));

import { db, now } from '@/lib/db';
import { GET as INFO, POST } from '@/app/api/stage-models/generate/route';
import { DELETE, GET as POLL } from '@/app/api/stage-models/generate/[id]/route';
import { BUILTIN_MODELS } from '@/lib/stage-models';
import { findReusable, generationCredits, tagsFromPrompt, type GenerateJob } from '@/lib/stage-model-generate';
import { listStageModels } from '@/lib/repos/stage-model-repo';
import { buildTripoRequest, cnyPerCredit } from '@/services/tripo.service';
import { probeTripo } from '@/lib/tripo-probe';
import { boxGlb } from './helpers/make-glb';
import { multipart } from './helpers/multipart';

const KEY = 'tsk_test_do_not_leak_0123456789';
interface Seen { method: string; path: string; auth: string; body: any; raw: string }
const tripo = {
  seen: [] as Seen[],
  submit: (_s: Seen): { status?: number; body: unknown } | 'drop' => ({ body: { code: 0, data: { task_id: `task-${tripo.seen.length}` } } }),
  task: (_id: string): unknown => ({ status: 'running', progress: 40 }),
  file: null as Buffer | null,
  missing: false,
  submits: () => tripo.seen.filter((s) => s.path.startsWith('/v3/generation/')),
};
const defaults = { submit: tripo.submit, task: tripo.task };
let server: http.Server, base = '';
let seq = 0;
const freshGlb = () => boxGlb(0.6 + ++seq / 997, 0.9, 0.4);

beforeAll(async () => {
  // jsdom 换掉了 File / Blob / FormData,Node 的 fetch 不认它们(生产跑在 Node 里,不受影响)
  const form = await new Response('a=1', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }).formData();
  Object.assign(globalThis, { File: NodeFile, Blob: NodeBlob, FormData: form.constructor });
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      const raw = Buffer.concat(chunks).toString('latin1');
      let body: any = null; try { body = JSON.parse(Buffer.concat(chunks).toString('utf-8')); } catch { /* multipart */ }
      const s: Seen = { method: req.method!, path: req.url!, auth: req.headers.authorization || '', body, raw };
      tripo.seen.push(s);
      const send = (status: number, b: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
      if (s.path.startsWith('/cdn/')) { if (!tripo.file) { res.writeHead(503); return res.end(); } res.writeHead(200); return res.end(tripo.file); }
      if (s.path === '/v3/files') return send(200, { code: 0, data: { file_token: 'ft-1' } });
      if (s.path.startsWith('/v3/generation/')) { const r = tripo.submit(s); if (r === 'drop') return req.socket.destroy(); return send(r.status ?? 200, r.body); }
      // 2026-12-19 对真接口实测的原样回复
      if (s.path.startsWith('/v3/tasks/') && tripo.missing) return send(404, { code: 2001, status: 'error', message: 'The task is not found' });
      if (s.path.startsWith('/v3/tasks/')) return send(200, { code: 0, data: tripo.task(decodeURIComponent(s.path.slice(10))) });
      send(404, { code: 1001, message: 'not found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const u of ['u-1336', 'u-1336b', 'u-poor']) db.prepare(`INSERT OR IGNORE INTO users (id, email, password_hash, name, role, subscription_tier, created_at) VALUES (?, ?, 'x', ?, 'user', 'enterprise', ?)`).run(u, `${u}@test.local`, u, now());
  db.prepare(`UPDATE users SET budget_cap_cny = 0.01, budget_hard_cap_cny = 0.01 WHERE id = 'u-poor'`).run();
});
const jsdomGlobals = { File: globalThis.File, Blob: globalThis.Blob, FormData: globalThis.FormData };
afterAll(() => { Object.assign(globalThis, jsdomGlobals); server.close(); });
beforeEach(() => {
  who = 'u-1336'; tripo.seen = []; tripo.file = freshGlb(); tripo.missing = false; Object.assign(tripo, defaults);
  vi.stubEnv('TRIPO_API_KEY', KEY); vi.stubEnv('TRIPO_BASE_URL', `${base}/v3`); vi.stubEnv('MOCK_ENGINES', '');
});
afterEach(() => {
  db.prepare("DELETE FROM budget_holds WHERE user_id IN ('u-1336','u-1336b','u-poor')").run();
  db.prepare("UPDATE users SET budget_cap_cny=NULL WHERE id='u-1336'").run();
  vi.unstubAllEnvs(); db.prepare('DELETE FROM stage_model_jobs').run(); db.prepare('DELETE FROM stage_models').run(); db.prepare(`DELETE FROM cost_log WHERE engine = 'tripo-3d'`).run(); });

const post = async (fields: Record<string, string>, image?: { buf: Buffer; name: string }) => {
  const res = await POST(new Request('http://t/api/stage-models/generate', { method: 'POST', ...multipart(fields, image ? { field: 'image', ...image } : undefined) } as any) as any);
  return { status: res.status, body: await res.json() };
};
const poll = async (id: string) => { const res = await POLL(new Request('http://t/x') as any, { params: Promise.resolve({ id }) }); return { status: res.status, job: (await res.json()).job as GenerateJob }; };
const success = (over: object = {}) => () => ({ status: 'success', progress: 100, credits_consumed: 10, output: { model_url: `${base}/cdn/m.glb` }, ...over });
const costs = () => db.prepare(`SELECT cost_cny, metadata FROM cost_log WHERE engine = 'tripo-3d'`).all() as { cost_cny: number; metadata: string }[];
const ODD = '蒸汽朋克潜水头盔';   // 自带白模里肯定没有像的

describe('先查库', () => {
  it('**库里有合适的:列出来,一个请求都不发给 Tripo**', async () => {
    const r = await post({ prompt: '复古红丝绒沙发', category: 'prop', grade: 'white' });
    expect(r.status).toBe(200);
    expect(r.body.matches.map((m: any) => m.id)).toContain('builtin:sofa');
    expect(r.body.credits).toBe(10);
    expect(tripo.seen).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) n FROM stage_model_jobs').get()).toEqual({ n: 0 });
  });

  it('库里没有像的:直接提交;用户明确说「都不合适」:也提交', async () => {
    expect((await post({ prompt: ODD })).status).toBe(202);
    expect((await post({ prompt: '复古红丝绒沙发', confirmed: '1' })).status).toBe(202);
    expect(tripo.submits()).toHaveLength(2);
  });

  it('**上次生成过一模一样的:第一个给它**;精细度够的排在不够的前面', async () => {
    const a = await post({ prompt: ODD });
    tripo.task = success();
    const made = (await poll(a.body.job.id)).job.model!;
    const again = await post({ prompt: `  ${ODD} ` });
    expect(again.body.matches[0].id).toBe(made.id);
    expect(tripo.submits()).toHaveLength(1);
    const sofa = BUILTIN_MODELS.find((m) => m.id === 'builtin:sofa')!;
    const fine = { ...sofa, id: 'fine', builtin: undefined, grade: 'fine' as const, name: '沙发' };
    expect(findReusable('沙发', 'prop', 'fine', [sofa, fine]).map((m) => m.id)).toEqual(['fine', 'builtin:sofa']);
    expect(findReusable('沙发', 'scene', 'white', [sofa, fine]), '别的分类不算').toEqual([]);
  });
});

describe('提交:钱只花一次', () => {
  it('白模必须显式关掉 pbr —— 文档里它缺省为开、会强制带贴图,按贵的收', async () => {
    await post({ prompt: ODD });
    expect(tripo.submits()[0]).toMatchObject({ path: '/v3/generation/text-to-model', auth: `Bearer ${KEY}`, body: { prompt: ODD, texture: false, pbr: false, face_limit: 20000 } });
    expect(buildTripoRequest('rough', { prompt: 'x' }).body).toMatchObject({ texture: true, pbr: false, texture_quality: 'standard' });
    expect(buildTripoRequest('fine', { prompt: 'x' }).body).toMatchObject({ texture: true, pbr: true, texture_quality: 'detailed' });
    expect([generationCredits('white', false), generationCredits('rough', false), generationCredits('fine', false), generationCredits('white', true)]).toEqual([10, 20, 30, 20]);
  });

  it('**连点三下:只提交一次,拿到同一个任务**', async () => {
    const r = await Promise.all([1, 2, 3].map(() => post({ prompt: ODD, confirmed: '1' })));
    expect(new Set(r.map((x) => x.body.job.id)).size).toBe(1);
    expect(tripo.submits()).toHaveLength(1);
  });

  it('**提交时断网:只试一次,如实说不确定,不自动重来**', async () => {
    tripo.submit = () => 'drop';
    const { body } = await post({ prompt: ODD });
    expect(body.job.status).toBe('failed');
    expect(body.job.error).toMatch(/不确定 Tripo 收没收到.*后台/);
    expect(tripo.submits()).toHaveLength(1);
  });

  it('502 也算不确定;明确拒绝(余额不足)则说清楚,不说「不确定」', async () => {
    tripo.submit = () => ({ status: 502, body: { message: 'bad gateway' } });
    expect((await post({ prompt: ODD })).body.job.error).toMatch(/不确定/);
    tripo.submit = () => ({ status: 403, body: { code: 2010, message: 'Insufficient balance' } });
    const r = await post({ prompt: ODD });
    expect(r.body.job.error).toBe('Tripo 账户积分不足,充值后再生成');
    expect(costs()).toEqual([]);
  });

  it('密钥不对:告诉中国站该改哪个配置;上游把密钥回显出来也不外泄', async () => {
    tripo.submit = () => ({ status: 401, body: { code: 1002, message: 'x' } });
    expect((await post({ prompt: ODD })).body.job.error).toContain('openapi.tripo3d.com/v3');
    tripo.submit = () => ({ status: 400, body: { code: 1004, message: `bad key ${KEY}` } });
    const r = await post({ prompt: ODD });
    expect(r.body.job.error).toContain('HTTP 400');
    expect(r.body.job.error).not.toContain('bad key');
    expect(JSON.stringify(r.body)).not.toContain(KEY);
  });

  it('超预算:402,不提交', async () => {
    who = 'u-poor';
    const r = await post({ prompt: ODD });
    expect(r.status).toBe(402);
    expect(r.body.code).toBe('budget_exceeded');
    expect(tripo.seen).toEqual([]);
  });

  it('参考图:先传图、再按图生成,价格按图算;传图失败不说「不确定」', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const r = await post({ prompt: ODD }, { buf: png, name: 'x.png' });
    expect(r.body.job.credits).toBe(20);
    expect(tripo.seen.map((s) => s.path)).toEqual(['/v3/files', '/v3/generation/image-to-model']);
    expect(tripo.submits()[0].body).toMatchObject({ input: 'ft-1', texture: false, pbr: false });
    expect(tripo.submits()[0].body).not.toHaveProperty('prompt');
    expect(tripo.seen[0].raw, '图片真的传过去了').toContain('\x89PNG');
    expect((await post({ prompt: ODD }, { buf: Buffer.from('not an image at all'), name: 'x.png' })).status).toBe(400);
  });

  it('没配密钥 422、没登录 401、描述太短 400:都不发请求', async () => {
    vi.stubEnv('TRIPO_API_KEY', '');
    expect((await post({ prompt: ODD })).status).toBe(422);
    vi.stubEnv('TRIPO_API_KEY', KEY);
    expect((await post({ prompt: ' ' })).status).toBe(400);
    who = '';
    expect((await post({ prompt: ODD })).status).toBe(401);
    expect(tripo.seen).toEqual([]);
  });
});

/** 拨快这个任务的时钟:上次动它是十分钟前 */
const later = (id: string) => db.prepare('UPDATE stage_model_jobs SET updated_at = ? WHERE id = ?').run(new Date(Date.now() - 600_000).toISOString(), id);

describe('轮询与入库', () => {
  const start = async (f: Record<string, string> = {}) => (await post({ prompt: ODD, confirmed: '1', ...f })).body.job as GenerateJob;

  const reservations = () => db.prepare("SELECT id FROM budget_holds WHERE user_id='u-1336'").all();

  it('同一任务重开不另占预算，不同任务超额先拦，失败后释放', async () => {
    vi.stubEnv('TRIPO_CNY_PER_CREDIT', '0.07');
    db.prepare("UPDATE users SET budget_cap_cny=1 WHERE id='u-1336'").run();
    const first = await start();
    expect((await start()).id).toEqual(first.id);
    expect(reservations()).toHaveLength(1);
    const second = { prompt: '另一款带风扇的头盔', confirmed: '1' };
    expect((await post(second)).status).toBe(402);
    expect(tripo.submits()).toHaveLength(1);
    tripo.task = () => ({ status: 'failed' });
    expect((await poll(first.id)).job.status).toBe('failed');
    expect(reservations()).toEqual([]);
    expect((await start(second)).status).toBe('running');
    expect(tripo.submits()).toHaveLength(2);
  });

  it('记账临时失败时撤销已记标记，下次轮询只补一次，不重复生成', async () => {
    const job = await start();
    tripo.task = success();
    db.exec(`CREATE TEMP TRIGGER reject_model_cost BEFORE INSERT ON cost_log
      WHEN NEW.engine='tripo-3d' BEGIN SELECT RAISE(ABORT, 'fixture'); END`);
    try {
      expect((await poll(job.id)).job).toMatchObject({ status: 'running', error: expect.stringContaining('记账') });
      expect(db.prepare('SELECT billed FROM stage_model_jobs WHERE id=?').get(job.id)).toEqual({ billed: 0 });
      expect(reservations()).toHaveLength(1);
      expect(costs()).toEqual([]);
    } finally {
      db.exec('DROP TRIGGER reject_model_cost');
    }
    await Promise.all([poll(job.id), poll(job.id)]);
    expect(costs()).toHaveLength(1);
    expect(reservations()).toEqual([]);
    expect(tripo.submits()).toHaveLength(1);
  });

  it('生成已完成但文件过期，仍记录服务端返回的积分且不重提', async () => {
    const job = await start();
    tripo.task = success({ files_expired: true, output: {}, credits_consumed: 13 });
    await Promise.all([poll(job.id), poll(job.id)]);
    expect((await poll(job.id)).job).toMatchObject({ status: 'failed', error: expect.stringContaining('过期') });
    expect(reservations()).toEqual([]);
    expect(costs()).toHaveLength(1);
    expect(JSON.parse(costs()[0].metadata)).toMatchObject({ credits: 13, jobId: job.id });
    expect(tripo.submits()).toHaveLength(1);
  });

  it('进度 → 完成 → 入库:名字、标签、实扣积分、记账', async () => {
    const job = await start({ prompt: '带抽屉的橡木书桌' });
    expect((await poll(job.id)).job).toMatchObject({ status: 'running', progress: 40 });
    tripo.task = success({ credits_consumed: 12 });
    const { job: d } = await poll(job.id);
    expect(d).toMatchObject({ status: 'done', progress: 100, credits: 12, model: { name: '带抽屉的橡木书桌', grade: 'white', category: 'prop', tags: ['书桌'] } });
    expect((await listStageModels(who)).map((m) => m.id)).toEqual([d.model!.id]);
    expect(costs()).toHaveLength(1);
    expect(costs()[0].cost_cny).toBeCloseTo(0.84, 5);
    expect(JSON.parse(costs()[0].metadata)).toMatchObject({ credits: 12, grade: 'white' });
  });

  it('**几个标签页同时查到「完成」:只下载一次、只入库一次、只记一次账**', async () => {
    const job = await start();
    tripo.task = success();
    await Promise.all([1, 2, 3, 4].map(() => poll(job.id)));
    expect((await poll(job.id)).job.status).toBe('done');
    expect(tripo.seen.filter((s) => s.path.startsWith('/cdn/'))).toHaveLength(1);
    expect(await listStageModels(who)).toHaveLength(1);
    expect(costs()).toHaveLength(1);
  });

  it('没做出来:说不扣积分,不记账;同样的请求可以再来', async () => {
    const job = await start();
    tripo.task = () => ({ status: 'failed', error_message: 'private provider trace' });
    expect((await poll(job.id)).job).toMatchObject({ status: 'failed', error: expect.stringMatching(/不扣积分/) });
    expect(JSON.stringify(await poll(job.id))).not.toContain('private provider trace');
    expect(costs()).toEqual([]);
    expect((await start()).id).not.toBe(job.id);
  });

  it('**下载断了:任务留着,下次再下**,不当成失败', async () => {
    const job = await start();
    tripo.task = success(); tripo.file = null;
    const a = await poll(job.id);
    expect(a.job).toMatchObject({ status: 'running', error: expect.stringMatching(/取回时出了问题,会自动再试/) });
    expect(costs(), 'Tripo 已经收了钱,账要先记上').toHaveLength(1);
    tripo.file = freshGlb();
    const cdn = () => tripo.seen.filter((x) => x.path.startsWith('/cdn/')).length, n = cdn();
    expect((await poll(job.id)).job.status, '刚失败过,隔一会儿再取').toBe('running');
    expect(cdn()).toBe(n);
    later(job.id);
    expect((await poll(job.id)).job).toMatchObject({ status: 'done' });
    expect((await poll(job.id)).job.error).toBeUndefined();
    expect(costs()).toHaveLength(1);
  });

  it('**做好了但入不了库(压缩过的):原文件留给用户下载,钱照记**', async () => {
    const job = await start();
    tripo.task = success(); tripo.file = boxGlb(1, 1, 1, {}, { extensionsRequired: ['KHR_draco_mesh_compression'] });
    const { job: d } = await poll(job.id);
    expect(d).toMatchObject({ status: 'failed', error: expect.stringMatching(/入不了库.*Draco/) });
    const { resolveByKey } = await import('@/lib/asset-storage');
    expect(resolveByKey(d.fileUrl!.split('key=')[1])).not.toBeNull();
    expect(costs()).toHaveLength(1);
  });

  it('任务在 Tripo 那边不存在(换了账户 / 过了保留期):结束它,不无限查下去', async () => {
    const job = await start();
    tripo.missing = true;
    expect((await poll(job.id)).job).toMatchObject({ status: 'failed', error: expect.stringMatching(/查不到这个任务/) });
  });

  it('**没入成库的原文件:重开页面还在,点「不要了」才清掉**;别人清不了', async () => {
    const job = await start();
    tripo.task = success(); tripo.file = boxGlb(1, 1, 1, {}, { extensionsRequired: ['KHR_draco_mesh_compression'] });
    await poll(job.id);
    const jobs = async () => (await (await INFO(new Request('http://t/x') as any)).json()).jobs as GenerateJob[];
    expect((await jobs())[0]).toMatchObject({ id: job.id, status: 'failed', fileUrl: expect.stringContaining('/api/serve-file?key=') });
    const del = async () => (await DELETE(new Request('http://t/x', { method: 'DELETE' }) as any, { params: Promise.resolve({ id: job.id }) })).status;
    who = 'u-1336b'; expect(await del()).toBe(404);
    who = 'u-1336'; expect(await del()).toBe(200);
    expect(await jobs()).toEqual([]);
  });

  it('正在做的任务清不掉(清了就领不回付过钱的东西)', async () => {
    const job = await start();
    expect((await DELETE(new Request('http://t/x', { method: 'DELETE' }) as any, { params: Promise.resolve({ id: job.id }) })).status).toBe(404);
    expect((await poll(job.id)).job.status).toBe('running');
  });

  it('**存储一时不可用:账照记、任务不丢,恢复后接着入库**', async () => {
    const job = await start();
    tripo.task = success();
    // 第二次运行相同 GLB 会命中磁盘缓存，跳过 writeFileSync。直接在存储边界注入故障。
    const driver = getStorageDriver();
    expect(driver.id).toBe('local');
    const spy = vi.spyOn(driver, 'put').mockRejectedValueOnce(new Error('ENOSPC: 磁盘满了'));
    const a = await poll(job.id).finally(() => spy.mockRestore());
    expect(a.job).toMatchObject({ status: 'running', error: expect.stringMatching(/会自动再试.*ENOSPC/) });
    expect(costs()).toHaveLength(1);
    later(job.id);
    expect((await poll(job.id)).job.status).toBe('done');
    expect(costs()).toHaveLength(1);
  });

  it('查询出错:任务还在跑,只提示这次没查到', async () => {
    const job = await start();
    vi.stubEnv('TRIPO_BASE_URL', 'http://127.0.0.1:1/v3');
    expect((await poll(job.id)).job).toMatchObject({ status: 'running', error: expect.stringMatching(/没查到进度/) });
  });

  it('服务中途重启:提交到一半的标成不确定;入库到一半的放回去重做', async () => {
    const job = await start();
    const set = (status: string, min: number) => db.prepare('UPDATE stage_model_jobs SET status = ?, updated_at = ? WHERE id = ?').run(status, new Date(Date.now() - min * 60_000).toISOString(), job.id);
    tripo.task = success();
    set('saving', 1);
    expect((await poll(job.id)).job.status, '一分钟前才开始入库,别抢').toBe('saving');
    set('saving', 10);
    expect((await poll(job.id)).job.status).toBe('running');
    expect((await poll(job.id)).job.status).toBe('done');
    set('submitting', 10);
    expect((await poll(job.id)).job).toMatchObject({ status: 'failed', error: expect.stringMatching(/不确定 Tripo 收没收到/) });
  });

  it('关掉页面再回来:没做完的任务领得回来;别人的看不到', async () => {
    const job = await start();
    const info = async () => (await INFO(new Request('http://t/x') as any)).json();
    expect((await info()).jobs.map((j: GenerateJob) => j.id)).toEqual([job.id]);
    who = 'u-1336b';
    expect((await info()).jobs).toEqual([]);
    expect((await poll(job.id)).status).toBe(404);
  });
});

describe('演示模式与其他', () => {
  it('MOCK_ENGINES=1:不联网、不花钱、不记账,拿最像的自带白模走完流程', async () => {
    vi.stubEnv('MOCK_ENGINES', '1'); vi.stubEnv('TRIPO_API_KEY', '');
    const job = (await post({ prompt: '复古红丝绒沙发', confirmed: '1' })).body.job;
    const { job: d } = await poll(job.id);
    expect(d).toMatchObject({ status: 'done', credits: 0, model: { name: '复古红丝绒沙发' } });
    expect(d.model!.triangles).toBe(BUILTIN_MODELS.find((m) => m.id === 'builtin:sofa')!.triangles);
    expect(tripo.seen).toEqual([]);
    expect(costs()).toEqual([]);
  });

  it('描述里的物件词变成标签,以后按镜头描述找得到它', () => {
    expect(tagsFromPrompt('雨夜里的老路灯和长椅')).toEqual(expect.arrayContaining(['路灯', '长椅']));
    expect(tagsFromPrompt(ODD)).toEqual([]);
  });

  it('积分折算可配置;乱写的按缺省', () => {
    expect(cnyPerCredit({ TRIPO_CNY_PER_CREDIT: '0.1' })).toBe(0.1);
    expect(cnyPerCredit({ TRIPO_CNY_PER_CREDIT: 'abc' })).toBe(0.07);
    expect(cnyPerCredit({})).toBe(0.07);
  });

  it('健康探针:只认读得到的余额,余额见底要报', async () => {
    const env = { TRIPO_API_KEY: KEY, TRIPO_BASE_URL: 'https://openapi.tripo3d.com/v3' };
    const run = (httpStatus: number, body: unknown) => probeTripo(async () => ({ httpStatus, body: JSON.stringify(body) }), env);
    expect(await run(200, { code: 0, data: { balance: 612 } })).toMatchObject({ status: 'ok', detail: '余 612 积分' });
    expect((await run(200, { code: 0, data: { balance: 5 } })).status).toBe('out_of_credits');
    expect((await run(200, { hello: 1 })).status).not.toBe('ok');
    expect(JSON.stringify(await run(200, { detail: 'private-fixture' }))).not.toContain('private-fixture');
    expect((await run(401, { code: 1002 })).status).toBe('auth_error');
    expect((await probeTripo(async () => { throw new Error('不该发请求'); }, {})).status).toBe('not_configured');
  });
});

// Closed-loop fixture: the real desktop subprocess bridge, a private test HOME and no provider.
describe('本机 Tripo 路由与归档', () => {
  let home: string, config: string;
  const info = async () => (await INFO(new Request('http://t/x') as any)).json();
  const options = { prompt: ODD, desktop: 'fallback', apiCap: '10', studioCap: '20' };
  const setup = (o: object) => writeFileSync(join(home, 'fixture.json'), JSON.stringify(o));
  const calls = () => existsSync(join(home, 'calls')) ? readFileSync(join(home, 'calls'), 'utf8').trim().split('\n') : [];
  const webCosts = () => db.prepare("SELECT cost_cny,metadata FROM cost_log WHERE engine = 'tripo-studio-3d'").all() as { cost_cny: number; metadata: string }[];
  const denied = () => ({ status: 403, body: { code: 2010 } });
  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'tripo-fixture-')));
    vi.stubEnv('HOME', home);
    mkdirSync(join(home, '.config/wind-comic'), { recursive: true });
    const root = realpathSync(process.cwd());
    config = join(home, '.config/wind-comic', createHash('sha256').update(root).digest('hex') + '.tripo-owner');
    writeFileSync(config, who + '\n', { mode: 0o600 });
    mkdirSync(join(home, '.local/bin'), { recursive: true });
    mkdirSync(join(home, 'objects'));
    writeFileSync(join(home, 'objects', 'model.glb'), freshGlb());
    setup({});
    writeFileSync(join(home, '.local/bin/tripo-router'), `#!/usr/bin/env node
const fs = require('node:fs'), crypto = require('node:crypto');
const op = process.argv[2], input = JSON.parse(fs.readFileSync(0, 'utf8'));
if (process.env.TRIPO_API_KEY || process.argv.length !== 3) process.exit(1);
fs.appendFileSync('calls', op + '\\n');
const fixture = JSON.parse(fs.readFileSync('fixture.json', 'utf8'));
const limits = {per_job: 60, per_day: 200, per_project: 300};
const out = j => process.stdout.write(JSON.stringify(j));
const channel = fixture.channel || 'studio';
if (op === 'status') out({api_ready:true, studio_ready:!fixture.noStudio, api_limits:limits, studio_limits:limits, library:process.cwd()});
else if (op === 'quote') out({state:'ready',api_estimate:10,studio_estimate:fixture.price || 20});
else if (op === 'submit') {
  if (input.source !== 'wind' || input.project !== 'wind-comic' || input.studio_cap !== 20) process.exit(2);
  fs.writeFileSync('request', input.request_id);
  if (fixture.interrupt) process.exit(3);
  out({state:'running',job_id:'router-1',channel,...fixture.submit});
}
else if (op === 'archive') {
  if (fixture.offline) process.exit(7);
  if (fs.readFileSync(input.path).toString('ascii',0,4) !== 'glTF') process.exit(4);
  out({state:'done',sha256:fixture.badArchive ? undefined : crypto.createHash('sha256').update(fs.readFileSync(input.path)).digest('hex')});
}
else if (op === 'poll') {
  if (input.job_id !== 'router-1' && input.request_id !== fs.readFileSync('request','utf8')) process.exit(5);
  const path = process.cwd() + '/objects/model.glb';
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex');
  out({state:'done',job_id:'router-1',channel,path,sha256,studio_estimate:20,api_credits:9,...fixture.poll});
}
else process.exit(6);
`, { mode: 0o700 });
  });
  afterEach(() => {
    db.prepare("DELETE FROM cost_log WHERE engine = 'tripo-studio-3d'").run();
    if (home) rmSync(home, { recursive: true, force: true });
  });

  it('只有明确绑定的账号可用，不泄露本机路径，演示模式不调用本机程序', async () => {
    who = 'u-1336b';
    expect(await info()).not.toHaveProperty('desktop');
    expect((await post(options)).status).toBe(403);
    who = 'u-1336'; vi.stubEnv('MOCK_ENGINES', '1');
    expect((await post(options)).status).toBe(403);
    expect(calls()).toEqual([]);
    vi.stubEnv('MOCK_ENGINES', '');
    const body = await info();
    expect(body.desktop).toMatchObject({ api: true, studio: true, studioLimits: { per_job: 60 } });
    expect(JSON.stringify(body)).not.toContain(home);
  });

  it('本机绑定文件也不能给已删除或演示账号授予个人积分', async () => {
    who = 'removed-account';
    writeFileSync(config, who);
    expect(await info()).not.toHaveProperty('desktop');
    who = 'local-demo-binding';
    db.prepare("INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES (?,?,'x','demo','member',?)")
      .run(who,'DEMO@QFMANJU.AI',now());
    try {
      writeFileSync(config, who);
      expect((await post(options)).status).toBe(403);
      expect(calls()).toEqual([]);
    } finally { db.prepare('DELETE FROM users WHERE id=?').run(who); }
  });

  it('两种渠道同时可用时保留独立报价，网页无实扣回执仍按报价记估算', async () => {
    setup({price:17, poll:{studio_estimate:null}});
    const job = (await post({...options, desktop:'auto'})).body.job;
    expect((await poll(job.id)).job).toMatchObject({status:'done', estimated:true, credits:17, channel:'studio'});
    expect(JSON.parse(webCosts()[0].metadata)).toMatchObject({credits:17, estimated:true});
    expect(db.prepare('SELECT channel, credits, basis FROM stage_model_credit_events WHERE job_id=?').all(job.id))
      .toEqual([{channel:'studio', credits:17, basis:'estimated'}]);
    expect(costs()).toHaveLength(0);
  });

  it('收到带外部任务编号的阻止回执只查原单，另一标签页不会重复发单', async () => {
    setup({submit:{state:'blocked',task_id:'pending'}});
    const job = (await post({...options,desktop:'studio'})).body.job;
    expect(job.status).toBe('running');
    expect((await post({...options,desktop:'studio'})).body.job.id).toBe(job.id);
    expect((await poll(job.id)).job.status).toBe('done');
    expect(calls().filter(x => x === 'submit')).toHaveLength(1);
  });

  it('网页报价不能被前端篡改，报价漂移时不提交', async () => {
    expect((await post({ ...options, studioCap: '999' })).status).toBe(409);
    setup({ price: 21 });
    expect((await post({ ...options, desktop: 'studio' })).body.job.status).toBe('failed');
    expect(calls()).toEqual(['status', 'quote']);
    expect(tripo.seen).toEqual([]);
  });

  it('预算硬拦截时不会改用网页积分', async () => {
    who = 'u-poor'; writeFileSync(config, who);
    expect((await post(options)).status).toBe(402);
    expect(calls()).toEqual([]);
    expect(tripo.seen).toEqual([]);
  });

  it('精确拒绝只切换一次，不传服务端密钥，网页积分与人民币分账，重开后验文件入库', async () => {
    tripo.submit = denied;
    const list = await Promise.all([post(options), post(options), post(options)]);
    expect(tripo.submits()).toHaveLength(1);
    expect(calls()).toEqual(['status', 'quote', 'submit']);
    const id = list[0].body.job.id;
    expect((await info()).jobs[0]).toMatchObject({ id, channel: 'studio' });
    const { job } = await poll(id);
    expect(job).toMatchObject({ status: 'done', channel: 'studio', estimated: true, credits: 20, model: { name: ODD } });
    expect(costs()).toEqual([]);
    await poll(id);
    expect(webCosts()).toHaveLength(1);
    expect(webCosts()[0].cost_cny).toBe(0);
    expect(JSON.parse(webCosts()[0].metadata)).toMatchObject({ credits: 20, estimated: true, channel: 'studio' });
  });

  it.each([[502, 2010], [429, 2010], [401, 1002], [403, 2010]])('HTTP %s 带任务号、鉴权或网关异常不会跨渠道提交', async (status,code) => {
    tripo.submit = () => ({status, body: { code, ...(status === 403 ? {data:{task_id:'claimed'}} : {}) }});
    expect((await post(options)).body.job.status).toBe('failed');
    expect(calls()).toEqual([]);
  });

  it('无服务端密钥时可由本机 CLI 处理并入库', async () => {
    vi.stubEnv('TRIPO_API_KEY', '');
    setup({channel:'api'});
    expect((await info()).available).toBe(true);
    const job = (await post({ ...options, desktop: 'auto' })).body.job;
    expect((await poll(job.id)).job).toMatchObject({status:'done', credits:9, estimated:false, channel:'api'});
    expect(costs()).toHaveLength(1);
    expect(webCosts()).toHaveLength(0);
    expect(tripo.seen).toEqual([]);
  });

  it('Studio 未授权时仅本机 CLI 模式仍可使用，不授予网页额度', async () => {
    vi.stubEnv('TRIPO_API_KEY', '');
    setup({channel:'api', noStudio:true});
    const body = await info();
    expect(body.available).toBe(true);
    expect(body.desktop.studio).toBe(false);
    const job = (await post({prompt:ODD, desktop:'api', apiCap:'10'})).body.job;
    expect((await poll(job.id)).job).toMatchObject({status:'done', credits:9, channel:'api'});
    expect(webCosts()).toHaveLength(0);
    expect(tripo.seen).toEqual([]);
  });

  it('中途无回执时只按原始请求号找回，已核实实扣取代预估', async () => {
    setup({interrupt:true, poll:{studio_credits:18}});
    const job = (await post({ ...options, desktop: 'studio' })).body.job;
    expect(job.status).toBe('running');
    expect((await poll(job.id)).job).toMatchObject({status:'done', credits:18, estimated:false, channel:'studio'});
    expect(calls().filter(x => x === 'submit')).toHaveLength(1);
  });

  it('文件哈希不符不入库，只复查原任务，不重复结算', async () => {
    setup({poll:{sha256:'0'.repeat(64)}});
    const job = (await post({ ...options, desktop: 'studio' })).body.job;
    expect((await poll(job.id)).job.status).toBe('running');
    expect(await listStageModels(who)).toHaveLength(0);
    setup({}); later(job.id);
    expect((await poll(job.id)).job.status).toBe('done');
    expect(calls().filter(x => x === 'submit')).toHaveLength(1);
    expect(webCosts()).toHaveLength(1);
  });

  it.each(['expiring','quality'])('%s 模式使用原有回执时不计算二次费用', async (desktop) => {
    setup({poll:desktop === 'expiring'
      ? {source:'wind',project:'wind-comic',request_id:'wind-existing',studio_credits:20}
      : {reused:true,original_job_id:'existing',studio_credits:0}});
    const job = (await post({ ...options, desktop })).body.job;
    expect((await poll(job.id)).job).toMatchObject({status:'done', credits:0, estimated:false});
    expect(db.prepare('SELECT credits, basis FROM stage_model_credit_events WHERE job_id=?').all(job.id))
      .toEqual([{credits:0, basis:'reused'}]);
    expect(webCosts()).toHaveLength(0);
    expect(costs()).toHaveLength(0);
  });

  it('路由确认原任务未受理时停止轮询，无额外费用', async () => {
    setup({poll:{state:'blocked'}});
    const job = (await post({...options, desktop:'studio'})).body.job;
    expect((await poll(job.id)).job.status).toBe('failed');
    expect(webCosts()).toHaveLength(0);
    expect(calls().filter(x => x === 'submit')).toHaveLength(1);
  });

  it('归档回执缺失摘要时保留原件，不重扣', async () => {
    setup({badArchive:true});
    tripo.task = success();
    const job = (await post({prompt:ODD})).body.job;
    expect((await poll(job.id)).job).toMatchObject({status:'running',fileUrl:expect.any(String)});
    expect(costs()).toHaveLength(1);
    expect(tripo.submits()).toHaveLength(1);
  });

  it('归档暂时不可用时保留原件，原任务失效依然可以恢复入库', async () => {
    setup({offline:true}); tripo.task = success();
    const job = (await post(options)).body.job;
    expect((await poll(job.id)).job).toMatchObject({status:'running',fileUrl:expect.stringContaining('/api/serve-file?key=')});
    setup({}); later(job.id); tripo.missing = true; tripo.file = null;
    expect((await poll(job.id)).job).toMatchObject({status:'done'});
    expect(calls()).toEqual(['archive', 'archive']);
    expect(costs()).toHaveLength(1);
    expect(tripo.submits()).toHaveLength(1);
  });

  it('原生 API 成功也在本机归档，未启动网页生成', async () => {
    tripo.task = success();
    const job = (await post(options)).body.job;
    expect((await poll(job.id)).job.status).toBe('done');
    expect(calls()).toEqual(['archive']);
  });
});
