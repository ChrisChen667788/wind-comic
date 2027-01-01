import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { openDemoDb } from './helpers/demo-db';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';

/**
 * v13.35 — 3D 模型素材库 + 模型摆进导演台,真浏览器走一遍(GLTFLoader / WebGL 在 jsdom 里跑不了)。
 *   推荐 → 摆上台 → 3D 里真的画出来 → 上传自己的 → 再传一次不重复存 → 给人物换模型 → 保存 → 重开还在 → 草图画出白模。
 */
const SECRET = process.env.JWT_SECRET || 'e2e-fixture-secret-not-for-prod';

async function seed(request: APIRequestContext) {
  const pid = `e2e-models-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const { db, user: u } = await openDemoDb(request);
  const token = jwt.sign({ sub: u.id, role: u.role }, SECRET, { expiresIn: '1h' });
  const ts = new Date().toISOString();
  db.prepare(`INSERT INTO projects (id, user_id, title, status, aspect, created_at, updated_at) VALUES (?, ?, 'e2e 模型素材库', 'completed', '16:9', ?, ?)`).run(pid, u.id, ts, ts);
  db.prepare(`INSERT INTO project_assets (id, project_id, type, name, data, media_urls, persistent_url, shot_number, version, created_at, updated_at)
              VALUES (?, ?, 'storyboard', '镜头 1', ?, '[]', NULL, 1, 1, ?, ?)`)
    .run(`${pid}-sb-1`, pid, JSON.stringify({ description: '深夜的客厅,林晚坐在沙发边,身后的书架落满灰尘' }), ts, ts);
  const cleanup = () => {
    db.prepare(`DELETE FROM stage_models WHERE user_id = ? AND name LIKE 'e2e%'`).run(u.id);
    db.prepare(`DELETE FROM stage_model_jobs WHERE user_id = ? AND prompt LIKE 'e2e%'`).run(u.id);
    db.prepare('DELETE FROM project_assets WHERE project_id = ?').run(pid);
    db.prepare('DELETE FROM projects WHERE id = ?').run(pid);
    db.close();
  };
  const full = db.prepare('SELECT id, email, name, role, avatar_url, locale FROM users WHERE id = ?').get(u.id) as Record<string, string>;
  const user = { id: full.id, email: full.email, name: full.name, role: full.role, avatarUrl: full.avatar_url, locale: full.locale };
  return { pid, token, user, cleanup };
}

/** 登录态:工作台的页面还要看 qfmj-user,只有令牌会被带去登录页 */
async function signIn(page: Page, token: string, user: object) {
  await page.addInitScript(([t, u]) => { localStorage.setItem('qfmj-token', t); localStorage.setItem('qfmj-user', u); }, [token, JSON.stringify(user)]);
  await page.context().addCookies([{ name: 'qfmj-session', value: token, url: process.env.E2E_BASE_URL || 'http://localhost:3000' }]);
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // localhost:1234 是多人协作服务(npm run dev:ws),走查不起它,连不上是预期的
    if (m.type() === 'error' && !/Failed to load resource|favicon|\[HMR\]|webpack-hmr|_next\/static|ws:\/\/localhost:1234\//.test(m.text())) errors.push(`console.error: ${m.text()}`);
  });
  return errors;
}

async function openStage(page: Page, pid: string) {
  await page.goto(`/projects/${pid}`);
  await page.getByRole('tab', { name: /分镜/ }).click({ timeout: 120_000 });
  await page.getByTitle('导演台 — 拖人摆位、定机位、实时构图体检').first().click({ timeout: 60_000 });
}

/**
 * 一个只有三角面的最小 GLB:每次内容不同(尺寸带随机数),免得撞上库里已有的文件。
 * 手写而不放固定夹具:去重靠内容哈希,固定文件第二次跑就不是「新上传」了。
 */
function tinyGlb(height: number): Buffer {
  const v = [[-0.3, 0, -0.2], [0.3, 0, -0.2], [0.3, 0, 0.2], [-0.3, 0, 0.2], [0, height, 0]];
  const tri = [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4, 0, 2, 1, 0, 3, 2];
  const bin = Buffer.alloc(tri.length * 12);
  tri.forEach((i, k) => v[i].forEach((c, a) => bin.writeFloatLE(c, k * 12 + a * 4)));
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteLength: bin.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: tri.length, type: 'VEC3', min: [-0.3, 0, -0.2], max: [0.3, Math.fround(height), 0.2] }],
  }));
  const pad = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + pad.length + bin.length, 8); head.writeUInt32LE(pad.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(bin.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, pad, mid, bin]);
}

const canvasPng = (page: Page) => page.locator('[data-stage3d-view] canvas').screenshot();
/** 两张画布截图的平均差异(0–255) */
async function diff(a: Buffer, b: Buffer) {
  const [x, y] = await Promise.all([a, b].map((p) => sharp(p).removeAlpha().resize(200, 112, { fit: 'fill' }).raw().toBuffer()));
  let s = 0;
  for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
  return s / x.length;
}

test.describe('3D 模型素材库', () => {
  // 页面跟随浏览器语言。这里用中文可访问名称定位控件。
  test.use({ locale: 'zh-CN' });
  test.setTimeout(240_000);
  test.use({ actionTimeout: 30_000 });   // 找不到按钮就早点红,别等满整条用例的时限
  test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', '桌面验收'); });

  test('推荐 → 摆上台 → 上传与去重 → 换人物模型 → 保存重开 → 草图', async ({ page, request }, testInfo) => {
    const { pid, token, user, cleanup } = await seed(request);
    const errors = watchErrors(page);
    const shot = (n: string) => page.screenshot({ path: testInfo.outputPath(`${n}.png`) });
    try {
      await signIn(page, token, user);
      await openStage(page, pid);
      const view = page.locator('[data-stage3d-view]');
      await expect(view.locator('canvas')).toBeVisible({ timeout: 60_000 });
      await expect.poll(async () => Math.max(...(await sharp(await canvasPng(page)).stats()).channels.slice(0, 3).map((c) => c.stdev)), { timeout: 30_000 }).toBeGreaterThan(8);
      const empty = await canvasPng(page);

      // ① 按这一镜的描述推荐:客厅 → 房间,沙发、书架
      await page.getByRole('button', { name: '从素材库加模型' }).click();
      const suggested = page.locator('[data-suggested]');
      await expect(suggested.getByRole('button', { name: '把沙发摆上台' })).toBeVisible();
      await expect(suggested.getByRole('button', { name: '把书架摆上台' })).toBeVisible();
      await suggested.getByRole('button', { name: '把房间摆上台' }).click();
      await suggested.getByRole('button', { name: '把沙发摆上台' }).click();
      await suggested.getByRole('button', { name: '把书架摆上台' }).click();
      await expect(page.locator('[data-prop-row]')).toHaveCount(3);

      // ② 3D 里真的读到并画出来
      await expect(view).toHaveAttribute('data-models-ready', '3/3', { timeout: 60_000 });
      await expect.poll(async () => diff(empty, await canvasPng(page)), { timeout: 30_000, message: '模型摆上去了,3D 画面却没变' }).toBeGreaterThan(12);
      await shot('01-props-3d');

      // 改缩放:白模还是白模(不发黑),只是变大
      const middle = async () => { const { data, info } = await sharp(await canvasPng(page)).greyscale().raw().toBuffer({ resolveWithObject: true }); let s = 0, n = 0; for (let y = Math.floor(info.height * 0.55); y < info.height * 0.95; y++) for (let x = Math.floor(info.width * 0.3); x < info.width * 0.7; x++) { s += data[y * info.width + x]; n++; } return s / n; };
      const sofaBefore = await canvasPng(page), lightBefore = await middle();
      await page.getByLabel('沙发 的缩放').fill('1.6');
      await expect.poll(async () => diff(sofaBefore, await canvasPng(page)), { timeout: 15_000, message: '改了缩放,3D 没变' }).toBeGreaterThan(1);
      expect(Math.abs((await middle()) - lightBefore), '改缩放后模型的亮度不该大变').toBeLessThan(30);
      await page.getByLabel('沙发 的缩放').fill('1');

      // ③ 上传自己的模型:当前分类 = 角色;入库后弹出编辑
      const library = page.locator('[data-stage-model-library="pick"]');
      await library.getByRole('button', { name: '角色', exact: true }).click();
      const glb = tinyGlb(0.9 + Math.random() / 10);
      const file = { name: 'e2e 角色.glb', mimeType: 'model/gltf-binary', buffer: glb };
      const input = library.getByLabel('选择 GLB 文件');
      const preview = library.getByRole('group', { name: '模型导入预览' });
      const editor = page.locator('[data-model-editor]');
      let uploads = 0;
      page.on('request', (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/stage-models') uploads++;
      });

      // 选择文件只在浏览器里读尺寸，取消后同一文件还能重新选择。
      await input.setInputFiles(file);
      await expect(preview).toContainText(file.name);
      await expect(editor).toHaveCount(0);
      await preview.getByRole('button', { name: '取消导入' }).click();
      await expect(preview).toHaveCount(0);
      expect(uploads).toBe(0);

      await input.setInputFiles(file);
      await preview.getByLabel('文件单位').selectOption('m');
      await expect(preview).toContainText('宽 0.6 米');
      expect(uploads).toBe(0);
      await preview.getByRole('button', { name: '确认入库' }).click();
      await expect(editor).toBeVisible({ timeout: 60_000 });
      await expect(preview).toHaveCount(0);
      expect(uploads).toBe(1);
      await editor.getByRole('textbox', { name: '名字' }).fill('e2e 女主');
      await editor.getByLabel('标签').fill('雨夜、旅客');
      await editor.getByLabel('模型精细度').selectOption('rough');
      await editor.getByRole('spinbutton', { name: /实际高/ }).fill('1.675');
      await expect(editor.getByLabel('校准尺寸')).toContainText('高 1.675');
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await expect(editor).toHaveCount(0);
      await expect(library.getByRole('button', { name: '把e2e 女主摆上台' })).toBeVisible();

      // ④ 同一个文件再传一次:不重复存,直接用原来那件
      await input.setInputFiles({ ...file, name: '换个文件名.glb' });
      await expect(preview).toContainText('换个文件名.glb');
      expect(uploads).toBe(1);
      await preview.getByRole('button', { name: '确认入库' }).click();
      await expect(page.getByText('库里已经有这个文件(「e2e 女主」)')).toBeVisible({ timeout: 30_000 });
      expect(uploads).toBe(2);
      await editor.getByRole('button', { name: '取消' }).click();
      await expect(library.locator('[data-model-card]:not([data-model-card^="builtin:"])').filter({ hasText: 'e2e 女主' })).toHaveCount(1);

      // ⑤ 角色模型换掉人偶
      await library.getByRole('button', { name: '把e2e 女主摆上台' }).click();
      await expect(page.locator('[data-stand-in]')).toContainText('e2e 女主');
      await expect(view).toHaveAttribute('data-models-ready', '4/4', { timeout: 60_000 });
      await shot('02-stand-in');
      await page.getByRole('button', { name: '收起素材库' }).click();

      // 选中态看得出来:弹窗挂在 <body> 下,主题变量必须全局有值(v13.35 前两者都是白边)
      const edge = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((b) => getComputedStyle(b).borderTopColor);
      expect(await edge('35mm')).toBe('rgb(201, 163, 94)');
      expect(await edge('85mm')).not.toBe(await edge('35mm'));

      // ⑥ 键盘挪道具,3D 跟着动
      const beforeMove = await canvasPng(page);
      await page.getByRole('button', { name: /^沙发:方向键移动/ }).focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
      await expect.poll(async () => diff(beforeMove, await canvasPng(page)), { timeout: 15_000, message: '道具挪了,3D 没跟着动' }).toBeGreaterThan(1);

      // ⑦ 布局草图(服务端画):比只有人形的草图丰富得多
      await page.getByRole('button', { name: '渲布局草图' }).click();
      const sketch = page.locator('[data-sketch-mode="stage"] img');
      await expect(sketch).toBeVisible({ timeout: 60_000 });
      const png = await (await request.get((await sketch.getAttribute('src'))!)).body();
      const raw = await sharp(png).removeAlpha().greyscale().raw().toBuffer();
      const grey = raw.filter((v) => v >= 160 && v <= 240).length / raw.length;
      expect(grey, '草图里看不到白模的灰面').toBeGreaterThan(0.4);
      await sketch.scrollIntoViewIfNeeded();
      await shot('03-sketch');

      // ⑧ 保存后重开:模型、人物模型都在,提示词里有道具
      await page.locator('button[aria-label="关闭"]').click();
      await openStage(page, pid);
      await expect(page.locator('[data-prop-row]')).toHaveCount(3);
      await expect(page.locator('[data-stand-in]')).toContainText('e2e 女主');
      await page.getByText('会进提示词的那句(英文)').click();
      await expect(page.locator('code', { hasText: 'Set pieces:' })).toContainText('sofa');
      await page.locator('button[aria-label="关闭"]').click();

      // ⑨ 素材库页也看得到,并记着用过一次
      await page.goto('/dashboard/assets');
      await page.getByRole('tab', { name: '3D 模型' }).click();
      const card = page.locator('[data-model-card]').filter({ hasText: 'e2e 女主' });
      await expect(card).toContainText('用过 1 镜', { timeout: 60_000 });
      const thumb = card.locator('img');
      await expect.poll(() => thumb.evaluate((i: HTMLImageElement) => i.naturalWidth), { message: '缩略图没加载出来' }).toBeGreaterThan(0);
      const manager = page.locator('[data-stage-model-library="manage"]');
      await manager.getByRole('button', { name: '角色', exact: true }).click();
      await manager.getByLabel('精细度', { exact: true }).selectOption('rough');
      await manager.getByLabel('同时包含标签').fill('旅客，雪地');
      await expect(card).toHaveCount(0);
      await manager.getByLabel('同时包含标签').fill('旅客，雨夜');
      await expect(card).toHaveCount(1);
      await card.getByRole('button', { name: '编辑e2e 女主' }).click();
      await expect(page.getByRole('spinbutton', { name: /实际高/ })).toHaveValue('1.675');
      await page.locator('[data-model-editor]').getByRole('button', { name: '取消' }).click();
      await shot('04-library');
      expect(errors, errors.join('\n')).toEqual([]);
    } finally { cleanup(); }
  });

  test('生成(演示模式):先给库里已有的,确认后走完「提交 → 轮询 → 下载 → 入库」', async ({ page, request }, testInfo) => {
    const { token, user, cleanup } = await seed(request);
    const errors = watchErrors(page);
    try {
      await signIn(page, token, user);
      await page.goto('/dashboard/assets');
      await page.getByRole('tab', { name: '3D 模型' }).click();
      await page.getByRole('searchbox', { name: '搜索模型' }).fill('e2e 复古的汽车');
      await page.getByRole('button', { name: '生成模型' }).click();
      const panel = page.locator('[data-model-generator]');
      await expect(panel.getByLabel('要什么样的模型'), '搜索框里的字带过来').toHaveValue('e2e 复古的汽车');
      await panel.getByRole('button', { name: /^生成\(/ }).click();
      await expect(panel.locator('[data-generate-matches] [data-model-card="builtin:car"]')).toBeVisible();
      await panel.getByRole('button', { name: /^都不合适/ }).click();
      await expect(page.getByText(/「e2e 复古的汽车」生成好了,已入库/)).toBeVisible({ timeout: 60_000 });
      const card = page.locator('[data-model-card]:not([data-model-card^="builtin:"])').filter({ hasText: 'e2e 复古的汽车' });
      await expect(card).toHaveCount(1);
      await page.screenshot({ path: testInfo.outputPath('05-generated.png') });
      expect(errors, errors.join('\n')).toEqual([]);
    } finally { cleanup(); }
  });

  test('模型文件没了:画成线框、说明是哪一件,3D 视口不崩', async ({ page, request }) => {
    const { pid, token, user, cleanup } = await seed(request);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const missing = { id: 'm0', modelId: 'gone', url: `/api/serve-file?key=${'0'.repeat(31)}a`, name: '丢了的柜子', size: { w: 1, h: 2, d: 0.5 }, category: 'prop', x: 1, z: 5, yawDeg: 180 };
      const r = await request.post(`/api/projects/${pid}/stage`, { headers, data: { shotNumber: 1, camera: { x: 0, z: 0, yawDeg: 0 }, actors: [{ id: 'a0', name: '林晚', x: 0, z: 5 }], props: [missing] } });
      expect(r.ok(), await r.text()).toBe(true);
      await signIn(page, token, user);
      await openStage(page, pid);
      await expect(page.getByText('丢了的柜子 的模型文件读不出来')).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('[data-stage3d-view] canvas')).toBeVisible();
      await expect(page.locator('[data-stage3d-label]').filter({ hasText: '林晚' })).toBeVisible();
    } finally { cleanup(); }
  });
});

test.describe('English stage entry points', () => {
  test.use({ locale: 'en-US' });
  test('follows the browser language for storyboard and model search', async ({ page, request }) => {
    const { pid, token, user, cleanup } = await seed(request);
    try {
      await signIn(page, token, user);
      await page.goto(`/projects/${pid}`);
      const storyboard = page.getByRole('tab', { name: /Storyboard/ });
      await expect(storyboard).toBeVisible({ timeout: 60_000 });
      await storyboard.click();
      await expect(page.getByTitle(/^Director's desk/).first()).toBeVisible();
      await page.goto('/dashboard/assets');
      await expect(page.getByRole('tab', { name: 'Creations' })).toBeVisible();
      await page.getByRole('tab', { name: '3D Models' }).click();
      await expect(page.getByRole('searchbox', { name: 'Search Model' })).toBeVisible();
    } finally {
      cleanup();
    }
  });
});
