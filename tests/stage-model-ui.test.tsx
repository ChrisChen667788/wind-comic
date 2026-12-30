/**
 * v13.35 —— 素材库与台上模型面板的界面行为。真浏览器那条路在 e2e/stage-models.spec.ts,
 * 这里补它不容易造的情形:读不到自己的模型、传错文件、多个人物时给谁换、没动过的字段不送。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { boxGlb } from './helpers/make-glb';
import { useState } from 'react';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import { StageModelLibrary } from '@/components/assets/stage-model-library';
import { StagePropsPanel, standInPatch } from '@/components/project/stage-props-panel';
import { BUILTIN_MODELS, placeModel, type StageModel } from '@/lib/stage-models';
import type { StageActor, StageProp } from '@/lib/stage-blocking';

const mine = (over: Partial<StageModel> = {}): StageModel => ({
  id: 'mine1', category: 'character', grade: 'rough', name: '女主', promptEn: '', tags: [], url: `/api/serve-file?key=${'a'.repeat(32)}`, thumbnail: '/t.png',
  size: { w: 0.5, h: 1.6789, d: 0.3 }, triangles: 100, textures: 1, yawOffsetDeg: 0, solid: false, usedCount: 3, ...over,
});
const calls: { url: string; init?: RequestInit }[] = [];
function serve(reply: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = reply(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
}
const card = (id: string) => document.querySelector(`[data-model-card="${id}"]`);
beforeEach(() => { serve(() => ({ body: { models: [mine()] } })); });

describe('素材库', () => {
  it('自己的排在自带白模前面;自带的没有编辑、移除', async () => {
    render(<StageModelLibrary />);
    await waitFor(() => expect(card('mine1')).toBeTruthy());
    const cards = [...document.querySelectorAll('[data-model-card]')].map((c) => c.getAttribute('data-model-card'));
    expect(cards[0]).toBe('mine1');
    expect(cards).toHaveLength(1 + BUILTIN_MODELS.length);
    expect(card('mine1')!.textContent).toContain('用过 3 镜');
    const builtin = within(card('builtin:sofa') as HTMLElement);
    expect(builtin.getAllByRole('button')).toHaveLength(1);
    expect(builtin.getByRole('button', { name: /^查找与.*相似的模型$/ })).toBeEnabled();
    expect(builtin.queryByRole('button', { name: /编辑|移除/ })).toBeNull();
  });

  it('**读不到自己的模型时要说出来**,不能看着像「你还没有模型」;自带的照样能用', async () => {
    serve(() => ({ status: 401, body: { message: 'Unauthorized' } }));
    render(<StageModelLibrary mode="pick" onPick={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/你自己的模型没读出来/);
    expect(screen.getByRole('button', { name: '把沙发摆上台' })).toBeInTheDocument();
  });

  it('传了不是 GLB 的文件:当场说清楚,不发请求', async () => {
    render(<StageModelLibrary />);
    await waitFor(() => expect(card('mine1')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('选择 GLB 文件'), { target: { files: [new File(['x'], '椅子.fbx')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/只收 \.glb/);
    expect(calls.some((c) => c.init?.method === 'POST')).toBe(false);
  });

  it('上传被拒(比如 Draco 压缩):把服务端说的原因显示出来', async () => {
    serve((url, init) => (init?.method === 'POST' ? { status: 400, body: { error: '用了 Draco 网格压缩,这里打不开 —— 导出时请关掉压缩' } } : { body: { models: [] } }));
    render(<StageModelLibrary />);
    fireEvent.change(screen.getByLabelText('选择 GLB 文件'), { target: { files: [new File([new Uint8Array(boxGlb(1, 2, 1))], 'a.glb')] } });
    fireEvent.click(await screen.findByRole('button', { name: '确认入库' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Draco/);
  });

  it('毫米小道具可直接改组，不放大原尺寸', async () => {
    const tiny = mine({ category: 'prop', size: { w: 0.003, h: 0.005, d: 0.002 } });
    serve((url, init) => init?.method === 'PATCH'
      ? { body: { model: { ...tiny, modelGroup: '耳钉' } } }
      : { body: { models: [tiny] } });
    render(<StageModelLibrary />);
    fireEvent.click(await screen.findByRole('button', { name: '编辑女主' }));
    fireEvent.change(screen.getByLabelText('模型组'), { target: { value: '耳钉' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(card('mine1')).toHaveTextContent('耳钉'));
    const sent = JSON.parse(String(calls.find(c => c.init?.method === 'PATCH')!.init!.body));
    expect(sent.modelGroup).toBe('耳钉');
    expect(sent).not.toHaveProperty('measureM');
  });

  it('只改名字时保留原始精度，不发送尺寸', async () => {
    serve((url, init) => (init?.method === 'PATCH' ? { body: { model: mine({ name: '新名字' }) } } : { body: { models: [mine()] } }));
    render(<StageModelLibrary />);
    fireEvent.click(await screen.findByRole('button', { name: '编辑女主' }));
    fireEvent.change(screen.getByRole('textbox', { name: '名字' }), { target: { value: '新名字' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(document.querySelector('[data-model-editor]')).toBeNull());
    const sent = JSON.parse(String(calls.find((c) => c.init?.method === 'PATCH')!.init!.body));
    expect(sent.name).toBe('新名字');
    expect(sent).not.toHaveProperty('measureM');
    expect(card('mine1')!.textContent).toContain('新名字');
  });

  it('保存被拒:编辑框留着、原因在旁边', async () => {
    serve((url, init) => (init?.method === 'PATCH' ? { status: 400, body: { error: '英文名只能用英文' } } : { body: { models: [mine()] } }));
    render(<StageModelLibrary />);
    fireEvent.click(await screen.findByRole('button', { name: '编辑女主' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('英文名只能用英文');
    expect(document.querySelector('[data-model-editor]')).toBeTruthy();
  });
});

describe('生成模型', () => {
  const info = (over: object = {}) => ({ available: true, mock: false, cnyPerCredit: 0.07, jobs: [], ...over });
  const job = (over: object = {}) => ({ id: 'j1', status: 'running', progress: 30, prompt: '潜水头盔', category: 'prop', grade: 'white', credits: 10, createdAt: '', ...over });
  const open = async () => { render(<StageModelLibrary />); fireEvent.click(await screen.findByRole('button', { name: '生成模型' })); };
  const posts = () => calls.filter((c) => c.init?.method === 'POST').map((c) => Object.fromEntries((c.init!.body as FormData).entries()));

  it('只有显式选择网页积分才提交两份积分上限，会员账单不折算 API 人民币', async () => {
    const limits = { per_job: 50, per_day: 200, per_project: 350 };
    serve((url,init) => ({ body: init?.method === 'POST' ? {job: job()} : url.includes('generate') ? info({
      nativeApi: false, desktop: { api: true, studio: true, apiLimits: limits, studioLimits: limits },
    }) : { models: [] } }));
    await open();
    fireEvent.change(await screen.findByLabelText('要什么样的模型'), { target: { value: '潜水头盔' } });
    expect(screen.getByRole('button', { name: '生成(10 积分,约 ¥0.70)' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('建模渠道'), { target: { value: 'studio' } });
    fireEvent.change(screen.getByLabelText('生成的精细度'), { target: { value: 'fine' } });
    expect(screen.getByRole('button', { name: '生成(网页预计 45 分)' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('建模渠道'), { target: { value: 'auto' } });
    fireEvent.click(screen.getByRole('button', { name: '生成(开发者 30 分，余额不足时改用网页预计 45 分)' }));
    await waitFor(() => expect(posts()[0]).toMatchObject({ desktop:'auto', studioCap:'45', apiCap:'30' }));
  });

  it('价格写在按钮上;选贴图、加参考图价格跟着变', async () => {
    serve((url) => ({ body: url.includes('generate') ? info() : { models: [] } }));
    await open();
    expect(await screen.findByRole('button', { name: '生成(10 积分,约 ¥0.70)' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('要什么样的模型'), { target: { value: '潜水头盔' } });
    fireEvent.change(screen.getByLabelText('生成的精细度'), { target: { value: 'rough' } });
    expect(screen.getByRole('button', { name: '生成(20 积分,约 ¥1.40)' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('参考图'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
    expect(screen.getByRole('button', { name: '生成(30 积分,约 ¥2.10)' })).toBeEnabled();
  });

  it('**库里已有的先列出来;点了「都不合适」才带着确认再提交**;改了描述就要重新查', async () => {
    serve((url, init) => {
      if (init?.method === 'POST') return (init.body as FormData).get('confirmed') ? { status: 202, body: { job: job() } } : { body: { matches: [mine({ id: 'old', name: '旧沙发', category: 'prop' })], credits: 10 } };
      return { body: url.includes('generate') ? info() : { models: [] } };
    });
    await open();
    fireEvent.change(await screen.findByLabelText('要什么样的模型'), { target: { value: '红沙发' } });
    fireEvent.click(screen.getByRole('button', { name: /^生成\(/ }));
    expect(await screen.findByText('库里已经有这些,直接用不花钱:')).toBeInTheDocument();
    expect(card('old')).toBeTruthy();
    expect(posts()).toEqual([expect.not.objectContaining({ confirmed: '1' })]);
    fireEvent.change(screen.getByLabelText('要什么样的模型'), { target: { value: '蓝沙发' } });
    expect(screen.queryByRole('button', { name: /^都不合适/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^生成\(/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^都不合适,生成新的\(10 积分/ }));
    expect(await screen.findByText(/生成中 30%/)).toBeInTheDocument();
    expect(posts().at(-1)).toMatchObject({ prompt: '蓝沙发', confirmed: '1' });
  });

  it('没接入 Tripo:说清楚怎么配,不给生成按钮', async () => {
    serve((url) => ({ body: url.includes('generate') ? info({ available: false }) : { models: [] } }));
    await open();
    expect(await screen.findByText(/还没接入 Tripo/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^生成\(/ })).toBeNull();
  });

  it('查库还没回来时锁住表单:按精模查到的结果不会盖在白模的选择上', async () => {
    let reply!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (init?.method === 'POST' ? new Promise<Response>((res) => { reply = res; }) : Promise.resolve(new Response(JSON.stringify(url.includes('generate') ? info() : { models: [] }))))));
    await open();
    fireEvent.change(await screen.findByLabelText('要什么样的模型'), { target: { value: '红沙发' } });
    fireEvent.click(screen.getByRole('button', { name: /^生成\(/ }));
    expect(screen.getByLabelText('生成的精细度')).toBeDisabled();
    reply(new Response(JSON.stringify({ matches: [mine({ id: 'old' })], credits: 10 })));
    await waitFor(() => expect(screen.getByLabelText('生成的精细度')).toBeEnabled());
  });

  it('重开页面:没做完的接着等,做完自动进库并打开编辑', async () => {
    const made = mine({ id: 'new', name: '潜水头盔', category: 'prop' });
    serve((url) => (url.endsWith('/generate') ? { body: info({ jobs: [job()] }) } : url.includes('/generate/j1') ? { body: { job: job({ status: 'done', progress: 100, credits: 10, model: made }) } } : { body: { models: [] } }));
    render(<StageModelLibrary />);      // 不点「生成模型」也看得到:付过钱的东西不能藏在面板里
    expect(await screen.findByText(/生成中 30%/)).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[data-model-editor="new"]')).toBeTruthy(), { timeout: 6000 });
    expect(screen.getByText(/生成好了,已入库,实扣 10 积分/)).toBeInTheDocument();
    expect(document.querySelector('[data-generate-job]')).toBeNull();
  });

  it('做好了却入不了库:原因和原文件下载都在', async () => {
    serve((url, init) => (init?.method === 'POST' ? { status: 202, body: { job: job({ status: 'failed', error: '模型做好了,但入不了库:面数超过 50 万', fileUrl: '/api/serve-file?key=abc' }) } } : { body: url.includes('generate') ? info() : { models: [] } }));
    await open();
    fireEvent.change(await screen.findByLabelText('要什么样的模型'), { target: { value: '潜水头盔' } });
    fireEvent.click(screen.getByRole('button', { name: /^生成\(/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('入不了库');
    expect(screen.getByRole('link', { name: '下载原文件' })).toHaveAttribute('href', '/api/serve-file?key=abc');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: '不要了' }));
    expect(ask).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '下载原文件' })).toBeInTheDocument();
    expect(calls.some((c) => c.init?.method === 'DELETE')).toBe(false);
    ask.mockRestore();
  });
});

describe('台上的模型', () => {
  function Panel({ actors: initial, props: p0 = [] }: { actors: StageActor[]; props?: StageProp[] }) {
    const [props, setProps] = useState(p0);
    const [actors, setActors] = useState(initial);
    return (
      <>
        <StagePropsPanel props={props} actors={actors} shotText="林晚坐在沙发边" onChange={setProps}
          onStandIn={(id, m) => setActors((list) => list.map((a) => (a.id === id ? { ...a, ...standInPatch(m) } : a)))} />
        <output data-testid="state">{JSON.stringify({ props, actors })}</output>
      </>
    );
  }
  const state = () => JSON.parse(screen.getByTestId('state').textContent!);
  const two: StageActor[] = [{ id: 'a0', name: '林晚', x: 0, z: 5 }, { id: 'a1', name: '陆沉', x: 1, z: 5 }];

  it('有两个人物时,角色模型给选中的那一个;换回人偶只摘他的', async () => {
    render(<Panel actors={two} />);
    fireEvent.click(screen.getByRole('button', { name: '从素材库加模型' }));
    fireEvent.change(screen.getByLabelText('角色模型给谁'), { target: { value: 'a1' } });
    fireEvent.click(await screen.findByRole('button', { name: '把女主摆上台' }));
    expect(state().actors.map((a: StageActor) => a.standIn?.name)).toEqual([undefined, '女主']);
    expect(state().props).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '陆沉 换回人偶' }));
    expect(state().actors[1].standIn).toBeUndefined();
  });

  it('改朝向、缩放、离地高度、英文名都落到数据里;移走只移这一件', () => {
    const a = placeModel(BUILTIN_MODELS[0], []), b = placeModel(BUILTIN_MODELS[3], [a]);
    render(<Panel actors={two} props={[a, b]} />);
    fireEvent.change(screen.getByLabelText(`${a.name} 的朝向`), { target: { value: '-90' } });
    fireEvent.change(screen.getByLabelText(`${a.name} 的缩放`), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText(`${a.name} 的离地高度`), { target: { value: '0.4' } });
    fireEvent.change(screen.getByLabelText(`${a.name} 的英文名`), { target: { value: 'oak desk' } });
    expect(state().props[0]).toMatchObject({ yawDeg: 270, scale: 1.5, yM: 0.4, en: 'oak desk' });
    fireEvent.change(screen.getByLabelText(`${a.name} 的英文名`), { target: { value: '橡木桌' } });
    expect(screen.getByLabelText(`${a.name} 的英文名`)).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(screen.getByLabelText(`${a.name} 的缩放`), { target: { value: '0' } });
    expect(state().props[0].scale, '0 倍会让模型消失,不收').toBe(1.5);
    fireEvent.click(screen.getByRole('button', { name: `移走 ${a.name}` }));
    expect(state().props.map((p: StageProp) => p.id)).toEqual([b.id]);
  });

  it('缩放能一个字一个字地打进去:清空、0、0.、0.5', () => {
    const a = placeModel(BUILTIN_MODELS[0], []);
    render(<Panel actors={two} props={[a]} />);
    const box = screen.getByLabelText(`${a.name} 的缩放`) as HTMLInputElement;
    for (const typed of ['', '0', '0.5']) {
      fireEvent.change(box, { target: { value: typed } });
      expect(box.value, `打到「${typed}」时不该被弹回`).toBe(typed);
    }
    expect(state().props[0].scale).toBe(0.5);
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(box.value, '离开时恢复成实际生效的值').toBe('0.5');
  });

  it('摆满 16 件后不再加', async () => {
    let list: StageProp[] = [];
    for (let i = 0; i < 16; i++) list = [...list, placeModel(BUILTIN_MODELS[0], list)];
    render(<Panel actors={two} props={list} />);
    fireEvent.click(screen.getByRole('button', { name: '从素材库加模型' }));
    expect(screen.getByText(/最多 16 件/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '把沙发摆上台' })[0]);
    expect(state().props).toHaveLength(16);
  });
});

it('keeps millimetre values visible, previews all axes and saves only the measured axis', async () => {
  const model = mine({ size: { w: 0.5, h: 1.6789, d: 0.3 } });
  serve((_, init) => init?.method === 'PATCH' ? { body: { model } } : { body: { models: [model] } });
  render(<StageModelLibrary />);
  fireEvent.click(await screen.findByLabelText('编辑女主'));
  const field = screen.getByRole('spinbutton', { name: /实际高/ });
  expect(field).toHaveValue(1.6789);
  fireEvent.change(field, { target: { value: '3.3578' } });
  expect(screen.getByLabelText('校准尺寸')).toHaveTextContent('宽 1 × 高 3.3578 × 深 0.6 米');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(calls.some(c => c.init?.method === 'PATCH')).toBe(true));
  expect(JSON.parse(String(calls.find(c => c.init?.method === 'PATCH')?.init?.body))).toMatchObject({ measureM: 3.3578 });
});

it('intersects exact tags, category and grade for both recommendations and results', async () => {
  serve(() => ({ body: { models: [mine({ tags: ['旅客', 'Rain'] }), mine({ id: 'mine2', name: '旅客乙', tags: ['旅客'] })] } }));
  render(<StageModelLibrary mode="pick" shotText="这位旅客" />);
  await waitFor(() => expect(card('mine1')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '角色', exact: true }));
  fireEvent.change(screen.getByLabelText('精细度'), { target: { value: 'rough' } });
  fireEvent.change(screen.getByLabelText('同时包含标签'), { target: { value: 'rain，旅客' } });
  expect(card('mine1')).toBeTruthy();
  expect(card('mine2')).toBeNull();
  fireEvent.change(screen.getByLabelText('精细度'), { target: { value: 'fine' } });
  expect(card('mine1')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
  expect(card('mine2')).toBeTruthy();
});

it('标定可预览、可取消，确认前不上传', async () => {
  render(<StageModelLibrary />);
  const file = new File([new Uint8Array(boxGlb(110,180,70))], 'demo.glb');
  fireEvent.change(screen.getByLabelText('选择 GLB 文件'), { target: { files: [file] } });
  const units = await screen.findByLabelText('文件单位');
  fireEvent.change(units, {target:{value:'cm'}});
  expect(screen.getByText(/宽 1.1 米 · 高 1.8 米 · 深 0.7 米/)).toBeVisible();
  fireEvent.click(screen.getByText('取消导入'));
  expect(screen.queryByLabelText('模型导入预览')).toBeNull();
  expect(calls.filter(c=>c.init?.method==='POST')).toHaveLength(0);
});
