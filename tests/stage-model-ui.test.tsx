/**
 * v13.35 —— 素材库与台上模型面板的界面行为。真浏览器那条路在 e2e/stage-models.spec.ts,
 * 这里补它不容易造的情形:读不到自己的模型、传错文件、多个人物时给谁换、没动过的字段不送。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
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
    expect(within(card('builtin:sofa') as HTMLElement).queryByRole('button')).toBeNull();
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
    expect(calls).toHaveLength(1);
  });

  it('上传被拒(比如 Draco 压缩):把服务端说的原因显示出来', async () => {
    serve((url, init) => (init?.method === 'POST' ? { status: 400, body: { error: '用了 Draco 网格压缩,这里打不开 —— 导出时请关掉压缩' } } : { body: { models: [] } }));
    render(<StageModelLibrary />);
    fireEvent.change(screen.getByLabelText('选择 GLB 文件'), { target: { files: [new File(['x'], 'a.glb')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Draco/);
  });

  it('只改名字:不送尺寸(界面只显示两位小数,送回去会把 1.6789 改成 1.68)', async () => {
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
