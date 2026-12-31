/**
 * 角色参考 —— 整片生成之外的入口(issue #2):重画分镜、九宫格、一致性重画、工作流真跑、MiniMax 的真请求体。
 * 真路由 + 真测试库;编排器换成记录入参的替身(它收到参考图之后怎么送进引擎,见 character-refs-delivery)。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({
  images: [] as Array<{ prompt: string; opts: any }>,
  cameo: [] as any[],
  edits: [] as Array<{ src: string; opts: any }>,
  notices: [] as string[],
  applied: {} as Record<string, unknown>,
}));
vi.mock('@/lib/auth-guard', () => ({ requireProjectAccess: vi.fn(async () => ({ ok: true, userId: 'u-crr' })) }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'u-crr' }) }));
vi.mock('@/lib/budget-enforce', () => ({ assertBudget: vi.fn(async () => ({ allow: true })) }));
vi.mock('@/services/fal-flux.service', () => ({
  hasFalFlux: () => true,
  FalFluxService: class { async editImage(src: string, _p: string, opts: any) { h.edits.push({ src, opts }); return 'https://out.test/edited.png'; } },
}));
vi.mock('@/services/hybrid-orchestrator', () => ({
  HybridOrchestrator: class {
    onProgress?: (t: string, d: unknown) => void;
    setUserStyle() {}
    setPrimaryCharacterRef(u: string) { h.applied.primary = u; }
    setLockedCharacters(a: unknown) { h.applied.locked = a; }
    setAspect(a: string) { h.applied.aspect = a; }
    setTargetLanguage() {}
    async generateImage(prompt: string, opts: any) {
      for (const n of h.notices) this.onProgress?.('status', { message: n });
      h.images.push({ prompt, opts });
      return 'https://out.test/new.png';
    }
    async cameoRetrySingleShot(input: any) {
      h.cameo.push(input);
      return { shotNumber: input.shotNumber, finalImageUrl: 'https://out.test/c.png', cameoScore: 90, firstScore: 60, cameoRetried: true, finalCw: 125, reasoning: 'ok', needsHumanReview: false };
    }
  },
}));

import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { storagePut } from '@/lib/storage';

const PNG = (tail: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from(tail)]);
const inline = (tail: string) => `data:image/png;base64,${PNG(tail).toString('base64')}`;
let LIN = ''; let LU = ''; let BASE = '';
const GRAN = 'https://cdn.example/sheet-gran.png';

const mk = async (over: { primary?: string | null; locked?: unknown; gran?: string } = {}) => {
  const id = `pr-${nanoid(6)}`;
  const locked = over.locked === undefined ? [{ name: '林晚', role: 'lead', cw: 125, imageUrl: LIN }, { name: '陆沉', role: 'antagonist', cw: 90, imageUrl: LU }] : over.locked;
  db.prepare("INSERT INTO projects (id, user_id, title, status, aspect, primary_character_ref, locked_characters, created_at, updated_at) VALUES (?, 'u-crr', 't', 'draft', '9:16', ?, ?, ?, ?)")
    .run(id, over.primary === undefined ? LIN : over.primary, JSON.stringify(locked), now(), now());
  for (const [n, u] of [['林晚', 'https://cdn.example/sheet-lin.png'], ['陆沉', 'https://cdn.example/sheet-lu.png'], ['奶奶', over.gran ?? GRAN]]) {
    await createAsset({ projectId: id, type: 'character', name: n, data: {}, mediaUrls: u ? [u] : [] });
  }
  await createAsset({ projectId: id, type: 'script', name: 's', data: { shots: [{ shotNumber: 1, characters: ['林晚'] }, { shotNumber: 2, characters: ['陆沉', '奶奶'] }, { shotNumber: 3, characters: ['奶奶'] }] } });
  for (const n of [1, 2, 3]) await createAsset({ projectId: id, type: 'storyboard', name: `Shot ${n}`, shotNumber: n, data: { description: 'a street' }, mediaUrls: [`https://cdn.example/sb${n}.png`] });
  return id;
};
let pid = '';
beforeAll(async () => {
  [LIN, LU, BASE] = await Promise.all(['r-lin', 'r-lu', 'r-base'].map(async (t) => (await storagePut(PNG(t), 'image/png', '.png')).url));
  db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES ('u-crr','crr@test.local','x','crr','user',?)").run(now());
  pid = await mk();
});
beforeEach(() => { h.images.length = 0; h.cameo.length = 0; h.edits.length = 0; h.notices.length = 0; h.applied = {}; });
afterEach(() => { vi.unstubAllGlobals(); });

const call = async (route: string, id: string, body: unknown) => {
  const { POST } = route === 'regenerate-storyboard' ? await import('@/app/api/projects/[id]/regenerate-storyboard/route')
    : route === 'candidates' ? await import('@/app/api/projects/[id]/candidates/route')
      : await import('@/app/api/projects/[id]/cameo-retry-storyboard/route');
  const res = await POST(new Request(`http://localhost/api/projects/${id}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as any, { params: Promise.resolve({ id }) });
  return { status: res.status, text: await res.text() };
};

describe('重画分镜', () => {
  const redraw = (shotNumber: number, extra = {}, id = pid) => call('regenerate-storyboard', id, { shotNumber, customPrompt: 'she turns', ...extra });
  it('**画的是谁就用谁的图;同镜的其他人也带上**(原来不管是谁都用主角那一张)', async () => {
    for (const n of [1, 2, 3]) expect((await redraw(n)).text).toContain('"type":"complete"');
    expect(h.images.map((c) => [c.opts.cref, c.opts.cw, c.opts.referenceImages])).toEqual([
      [LIN, 125, [LIN]], [LU, 90, [LU, GRAN]], [GRAN, undefined, [GRAN]],
    ]);
  });
  it('相同文件名、大小和修改时间的替换图也须重新核对', async () => {
    const {mkdtempSync, writeFileSync, utimesSync, renameSync, rmSync} = await import('node:fs');
    const {join} = await import('node:path');
    const {tmpdir} = await import('node:os');
    const {serveFilePathUrl} = await import('@/lib/serve-file-sign');
    const root = mkdtempSync(join(tmpdir(), 'ref-revision-'));
    try {
      const first = join(root,'ref.png');
      const next = join(root,'next.png');
      for (const [file, text] of [[first, 'old'],[next, 'new']]) {
        writeFileSync(file, PNG(text));
        utimesSync(file, 1560000000, 1560000000);
      }
      const ref = { referenceImageUrl: serveFilePathUrl(first) };
      const checked = await redraw(2,{...ref,previewReferences:true});
      expect(checked.status).toBe(200);
      renameSync(next,first);
      const stale = await redraw(2,{...ref,referenceReview:JSON.parse(checked.text)});
      expect(stale.status).toBe(409);
      expect(h.images).toHaveLength(0);
    } finally {
      rmSync(root,{recursive:true, force:true});
    }
  });
  it('同数量换图、换草图或跨镜复用旧核对结果时，在出图之前停下', async () => {
    const chosen = { useCref: false, referenceImageUrl: BASE, sketchUrl: LU, sketchLock: true };
    const review = JSON.parse((await redraw(2, { ...chosen, previewReferences: true })).text);
    for (const [shot, change] of [[2, {referenceImageUrl: LIN}], [2, {sketchUrl: LIN}], [3, {}]] as const) {
      const stale = await redraw(shot, { ...chosen, ...change, referenceReview: review });
      expect(stale.status).toBe(409);
      expect(h.images).toHaveLength(0);
    }
    const approved = await redraw(2, { ...chosen, referenceReview: review });
    expect(approved.status).toBe(200);
    expect(h.images).toHaveLength(1);
    expect(h.images[0].opts.sketchUrl).toBe(inline('r-lu'));
  });
  it('先核对两位角色，不出图、不泄露地址，确认后只生成一次', async () => {
    const check = await call('regenerate-storyboard', pid, {shotNumber:2,previewReferences:true});
    expect(check.status).toBe(200);
    const receipt = JSON.parse(check.text);
    expect(receipt).toMatchObject({unique:2,characters:2,inline:1,remote:1,missing:0,missingCast:0,overLimit:0});
    for (const privatePart of [LU,GRAN,'陆沉','奶奶','base64']) expect(check.text).not.toContain(privatePart);
    expect(h.images).toHaveLength(0);
    expect(h.edits).toHaveLength(0);
    expect((await redraw(2,{referenceReview:receipt,useCref:false})).status).toBe(409);
    expect(h.images).toHaveLength(0);
    expect((await redraw(2,{referenceReview:receipt})).text).toContain('"type":"complete"');
    expect(h.images).toHaveLength(1);
    expect(h.images[0].opts.referenceImages).toEqual([inline('r-lu'),GRAN]);
  });
  it('预览不落素材，缺图和关闭人物参考有不同回执', async () => {
    const missing = await mk({gran:''});
    const r = await redraw(2,{previewReferences:true},missing);
    expect(JSON.parse(r.text)).toMatchObject({unique:1,characters:1,missingCast:1});
    const off = await redraw(2,{previewReferences:true,useCref:false},missing);
    expect(JSON.parse(off.text)).toMatchObject({unique:0,characters:0,missingCast:0});
    expect(h.images).toHaveLength(0);
  });
  it('关掉角色参考就一张都不带', async () => {
    await redraw(2, { useCref: false });
    expect(h.images[0].opts.cref).toBeUndefined();
    expect(h.images[0].opts.referenceImages).toBeUndefined();
  });
  it('**用户上传的额外参考图存在本机也收**;乱写的地址照旧 400', async () => {
    expect((await redraw(1, { referenceImageUrl: BASE })).status).toBe(200);
    expect(h.images[0].opts.referenceImages).toContain(BASE);
    for (const bad of ['/etc/passwd', 'file:///x.png', 'javascript:alert(1)', '/api/other?key=1']) expect((await redraw(1, { referenceImageUrl: bad })).status, bad).toBe(400);
  });
  it('出图时的提示(比如「角色图没送到」)传得到页面', async () => {
    h.notices.push('⚠️ 角色参考图没有送到');
    expect((await redraw(1)).text).toContain('角色参考图没有送到');
  });
  it('**局部重绘:底图存在本机时也走得到**,画幅跟项目;底图读不出来就整张重画', async () => {
    const repair = { baseImageUrl: BASE, score: 70, weakestDimension: 'composition', focusHint: 'fix the hand' };
    await redraw(1, { repair });
    expect(h.edits).toHaveLength(1);
    expect(h.edits[0].src).toBe(inline('r-base'));
    expect(h.edits[0].opts).toEqual({ aspectRatio: '9:16' });
    expect(h.images).toHaveLength(0);
    await redraw(1, { repair: { ...repair, baseImageUrl: '/api/serve-file?key=abcabcabcabcabcabcabcabc' } });
    expect(h.edits).toHaveLength(1);
    expect(h.images).toHaveLength(1);
  });
  it('没锁角色的项目:用这一镜出场人物的定妆图', async () => {
    await redraw(2, {}, await mk({ primary: null, locked: [] }));
    expect(h.images[0].opts.cref).toBe('https://cdn.example/sheet-lu.png');
  });
});

describe('九宫格候选', () => {
  it('stores project-scoped source identities in the generated set and after replacement', async () => {
    const {referenceKey}=await import('@/lib/reference-trace-server');
    const {listAssetsByType}=await import('@/lib/repos/asset-repo');
    const project=await mk();
    const result=await call('candidates',project,{shotNumber:2,basePrompt:'she turns',count:4});
    const batch=(await listAssetsByType(project,'candidate_set'))[0];
    expect(result.text).toContain(batch.id);
    const trace=JSON.parse(batch.data).referenceTrace;
    expect(trace.nodes.map((n:any)=>n.key)).toEqual([referenceKey(project,LU),referenceKey(project,GRAN)]);
    expect(trace.nodes[0].roles).toContain('library');
    for (const ref of [BASE,LU]) {
      const redraw=await call('regenerate-storyboard',project,{shotNumber:2,customPrompt:'she turns',referenceImageUrl:ref});
      expect(redraw.status).toBe(200);
    }
    const boards=await listAssetsByType(project,'storyboard');
    const traces=boards.filter(b=>b.shot_number===2).map(b=>JSON.parse(b.data).referenceTrace).filter(Boolean);
    expect(traces).toHaveLength(2);
    expect(new Set(traces.map(t=>t.nodes.find((n:any)=>n.roles.includes('upload')).key)))
      .toEqual(new Set([BASE,LU].map(url=>referenceKey(project,url))));
    expect(JSON.stringify(traces)).not.toMatch(/https?:|serve-file|data:image/);
  });
  it('**每一格都用这一镜的人**', async () => {
    await call('candidates', pid, { shotNumber: 2, basePrompt: 'she turns', count: 4 });
    expect(h.images).toHaveLength(4);
    for (const c of h.images) expect([c.opts.cref, c.opts.cw, c.opts.referenceImages]).toEqual([LU, 90, [LU, GRAN]]);
  });
});

describe('一致性重画', () => {
  it('**以用户传的图为准,不是 AI 画的定妆图**;每一镜比对自己的人', async () => {
    const r = JSON.parse((await call('cameo-retry-storyboard', pid, { shotNumbers: [1, 2, 3] })).text);
    expect(r.failed).toBe(0);
    expect(h.cameo.map((c) => [c.shotNumber, c.crefUrl, c.originalCw])).toEqual([[1, LIN, 125], [2, LU, 90], [3, GRAN, 100]]);
    expect(h.applied.aspect).toBe('9:16');
  });
  it('**这一镜只有别人、他又没有图:跳过并说明,不拿主角的脸去「纠正」**', async () => {
    const r = JSON.parse((await call('cameo-retry-storyboard', await mk({ gran: '' }), { shotNumbers: [3] })).text);
    expect(h.cameo).toEqual([]);
    expect(r.details[0]).toMatchObject({ status: 'skipped', reason: expect.stringContaining('没有参考图') });
  });
  it('没锁角色的老项目照旧:按出场人物的定妆图,不知道是谁就用第 1 个角色', async () => {
    const id = await mk({ primary: null, locked: [] });
    db.prepare("DELETE FROM project_assets WHERE project_id = ? AND type = 'script'").run(id);
    await call('cameo-retry-storyboard', id, { shotNumbers: [2] });
    expect(h.cameo[0].crefUrl).toBe('https://cdn.example/sheet-lin.png');
  });
});

describe('工作流真跑', () => {
  it('**项目锁定的角色、画幅交给编排器**;没有项目号就不碰', async () => {
    const { runWorkflowReal } = await import('@/lib/workflow-real-runner');
    const fake = () => ({ setProjectId() {}, setUserStyle() {}, setTargetLanguage() {},
      setPrimaryCharacterRef(u: string) { h.applied.primary = u; }, setLockedCharacters(a: unknown) { h.applied.locked = a; }, setAspect(a: string) { h.applied.aspect = a; },
      runDirector: async () => ({}), runWriter: async () => ({}) });
    const graph = { id: 'g', name: 'g', nodes: [], edges: [] };
    await runWorkflowReal(graph as never, { idea: 'x', projectId: pid }, fake() as never);
    expect(h.applied).toMatchObject({ primary: LIN, aspect: '9:16' });
    expect((h.applied.locked as any[]).map((c) => c.name)).toEqual(['林晚', '陆沉']);
    h.applied = {};
    await runWorkflowReal(graph as never, { idea: 'x' }, fake() as never);
    expect(h.applied).toEqual({});
  });
});

describe('MiniMax 主体参考视频:真请求体', () => {
  it('**本机的角色图以内容发出去**(原来原样发 `/api/serve-file`,对方打不开,必然失败)', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ base_resp: { status_code: 1004, status_msg: 'stop here' } }), { status: 200 }); }));
    const { MinimaxService } = await vi.importActual<typeof import('@/services/minimax.service')>('@/services/minimax.service');
    const s: any = new MinimaxService();
    s.videoEndpointAvailable = true; s.apiKey = 'test';
    await s.generateVideoS2V('p', LIN, { subjectReferences: [{ type: 'character', imageUrl: LU, name: '陆沉' }], firstFrameImage: BASE }).catch(() => {});
    expect(bodies[0].subject_reference).toEqual([{ type: 'character', image: [inline('r-lu')] }]);
    expect(JSON.stringify(bodies[0])).not.toContain('/api/serve-file');
    bodies.length = 0;
    await s.generateVideoS2V('p', LIN, {}).catch(() => {});
    expect(bodies[0].subject_reference[0].image).toEqual([inline('r-lin')]);
    bodies.length = 0;
    await expect(s.generateVideoS2V('p', '/api/serve-file?key=abcabcabcabcabcabcabcabc', {})).rejects.toThrow(/角色参考图/);
    expect(bodies).toEqual([]);
  }, 30_000);
});
