import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { DirectorStageModal } from '@/components/project/director-stage-modal';
import { useStagePositions } from '@/components/project/stage-position-locks';
import { BUILTIN_MODELS, placeModel } from '@/lib/stage-models';
import { cameraDraftKey } from '@/lib/stage-camera-draft';
import type { StageScene } from '@/lib/stage-blocking';

const desk = placeModel(BUILTIN_MODELS.find(m => m.id === 'builtin:table')!, []);
const room = placeModel(BUILTIN_MODELS.find(m => m.id === 'builtin:room')!, [desk]);
const base: StageScene = {
  camera: { x: 0, z: 0, yawDeg: 0, lens: '35' },
  actors: [{ id: 'a0', name: '阿南', x: 0, z: 5, facingDeg: 90 }, { id: 'a1', x: 1, z: 4 }],
  props: [desk, room],
};
function stage(shot = 1, account = 'u', project = 'film', asset = 'storyboard') {
  const view = render(<DirectorStageModal projectId={project} shotNumber={shot} initialScene={base}
    lockProjectKey={JSON.stringify([account, project])} draftKey={cameraDraftKey(account, project, shot, asset)} onClose={() => {}} />);
  fireEvent.click(screen.getByText('设置坐标锁'));
  return view;
}

const posts: StageScene[] = [];
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    if (init?.method === 'POST') posts.push(JSON.parse(init.body));
    return Response.json({ models: [] });
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); posts.length = 0; sessionStorage.clear(); });

it('protects an individual actor and set against keyboard, double-click, transforms and removal, without changing the saved schema', async () => {
  stage();
  fireEvent.click(screen.getByRole('button', {name: '1. 阿南'}));
  fireEvent.click(screen.getByText('地面与场景'));
  fireEvent.click(screen.getByText('道具摆位'));
  const actor = document.querySelector('[data-actor="a0"]')!;
  for (const key of ['ArrowRight', 'Delete', 'q']) {
    fireEvent.keyDown(actor, { key });
    fireEvent.keyDown(document.querySelector('[data-prop]')!, { key });
  }
  fireEvent.doubleClick(document.querySelector('[data-facing-handle="a0"]')!);
  expect((screen.getByLabelText('移除 阿南') as HTMLButtonElement).disabled).toBe(true);
  for (const p of [desk, room]) {
    expect((screen.getByLabelText(p.name + ' 的朝向') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('移走 ' + p.name) as HTMLButtonElement).disabled).toBe(true);
  }
  fireEvent.click(screen.getByText('保存站位'));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toEqual(JSON.parse(JSON.stringify({ shotNumber: 1, ...base })));
  expect(JSON.stringify(sessionStorage)).not.toContain('阿南');
});

it('keeps global settings across shots without leaking single shot, revision, account or project settings', () => {
  const original = stage();
  fireEvent.click(screen.getByRole('button', {name: '1. 阿南'}));
  fireEvent.click(screen.getByText('道具摆位'));
  original.unmount();
  const check = (actor: boolean, prop: boolean) => {
    expect(document.querySelector('[data-actor="a0"]')!.getAttribute('aria-disabled')).toBe(String(actor));
    expect(document.querySelector('[data-prop]')!.getAttribute('aria-disabled')).toBe(String(prop));
  };
  const other = stage(2); check(false,true); other.unmount();
  const newRevision = stage(1,'u','film','next'); check(false,true); newRevision.unmount();
  const account = stage(1,'v'); check(false,false); account.unmount();
  const project = stage(1,'u','another'); check(false,false); project.unmount();
  stage(); check(true,true);
});

it('restores a complete gesture after unlocking, preserving later lens changes, and rejects crossing a fresh lock', () => {
  const { result } = renderHook(() => useStagePositions(() => base, 'p', 's'));
  const toggle = () => act(() => result.current.toggle('project', 'cast'));
  const move = (x: number) => act(() => result.current.setScene(s => ({ ...s, actors: s.actors.map(a => ({...a, x})) })));
  toggle(); move(4);
  expect(result.current.scene).toBe(base);
  toggle();
  result.current.start(); move(1); move(3); move(8); result.current.stop();
  expect(result.current.scene.actors[0].x).toBe(8);
  act(() => result.current.setScene(s => ({ ...s, camera: { ...s.camera, lens: '50' } })));
  act(() => result.current.undo());
  expect(result.current.scene.actors).toEqual(base.actors);
  expect(result.current.scene.camera.lens).toBe('50');
  move(7); toggle(); act(() => result.current.undo());
  expect(result.current.scene.actors[0].x).toBe(7);
  expect(result.current.canUndo).toBe(false);
});

it('blocks a prop transform even through a bulk change and keeps the guard active when storage is unavailable', () => {
  const { result } = renderHook(() => useStagePositions(() => base, 'p', 's'));
  const denied = vi.fn(() => { throw new Error('unavailable'); });
  vi.stubGlobal('sessionStorage', { setItem: denied });
  act(() => result.current.toggle('project', 'ground'));
  expect(denied).toHaveBeenCalledTimes(1);
  expect(result.current.localOnly).toBe(true);
  act(() => result.current.setScene(s => ({ ...s, props: [desk, {...room, scale: 3}] })));
  expect(result.current.scene).toBe(base);
  act(() => result.current.setScene(s => ({ ...s, props: [desk] })));
  expect(result.current.scene).toBe(base);
});

it('keeps the previous placement undo when an actor is renamed or posed', () => {
  const { result } = renderHook(() => useStagePositions(() => base, 'p', 's'));
  act(() => result.current.setScene(s => ({ ...s, actors: [{ ...s.actors[0], name: '林月' }, s.actors[1]] })));
  expect(result.current.canUndo).toBe(false);
  act(() => result.current.setScene(s => ({ ...s, actors: [{ ...s.actors[0], x: 9 }, s.actors[1]] })));
  act(() => result.current.setScene(s => ({
    ...s, actors: [{ ...s.actors[0], name: '林月甲', posePreset: 'pointing' }, s.actors[1]],
  })));
  act(() => result.current.undo());
  expect(result.current.scene.actors[0]).toMatchObject({ x: 0, name: '林月甲', posePreset: 'pointing' });
  expect(result.current.canUndo).toBe(false);
});

it('restores a moved prop without resetting its later visibility edits', () => {
  const { result } = renderHook(() => useStagePositions(() => base, 'p', 's'));
  act(() => result.current.setScene(s => ({ ...s, props: [{ ...desk, x: 11 }, room] })));
  act(() => result.current.setScene(s => ({
    ...s, props: [{ ...s.props![0], hiddenNodes: [2] }, room],
  })));
  act(() => result.current.undo());
  expect(result.current.scene.props?.[0]).toEqual({ ...desk, hiddenNodes: [2] });
});

import { stagePoint, stepPosition } from '@/components/project/stage-nudge';
it('touch and keyboard share the snapped position and saved schema', async () => {
  const {unmount}=stage()
  fireEvent.click(screen.getByText(/触控微调/))
  fireEvent.click(screen.getByLabelText('吸附到 10 厘米网格'))
  fireEvent.click(screen.getByLabelText('向右微调'))
  fireEvent.click(screen.getByLabelText('大步 50 厘米'))
  fireEvent.click(screen.getByLabelText('向上微调'))
  fireEvent.click(screen.getByText('保存站位'))
  await waitFor(()=>expect(posts).toHaveLength(1))
  expect(posts[0].actors[0]).toMatchObject({x:0.1,z:5.5})
  unmount()
  sessionStorage.clear()
  stage(1,'second')
  const actor=document.querySelector('[data-actor="a0"]')!
  fireEvent.keyDown(actor,{key:'ArrowRight'})
  fireEvent.keyDown(actor,{key:'ArrowUp',shiftKey:true})
  fireEvent.click(screen.getByText('保存站位'))
  await waitFor(()=>expect(posts).toHaveLength(2))
  expect(posts[1]).toEqual(posts[0])
})
it('snap affects only the axis moved, and no movement leaves the stage',()=>{
 expect(stepPosition({x:0.04,z:5.07},'ArrowRight',false,true)).toEqual({x:0.1,z:5.07})
 expect(stepPosition({x:0.04,z:5.07},'ArrowRight',false,false)).toEqual({x:0.14,z:5.07})
 expect(stagePoint(7,-3,true)).toEqual({x:6,z:-2})
 expect(stagePoint(-8,18)).toEqual({x:-6,z:12})
 expect(stagePoint(1.13,4.86,true)).toEqual({x:1.1,z:4.9})
})
it('camera movement undo retains the lens and a locked actor cannot be nudged',()=>{
 stage()
 fireEvent.click(screen.getByText(/触控微调/))
 fireEvent.click(screen.getByRole('button',{name:'1. 阿南'}))
 expect((screen.getByLabelText('向左微调') as HTMLButtonElement).disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('摆位对象'),{target:{value:'camera'}})
 fireEvent.click(screen.getByLabelText('向左微调'))
 expect(screen.getByText(/X -0.10 米/)).toBeTruthy()
 fireEvent.click(screen.getByText('撤销上次移动'))
 expect(screen.getByText(/X 0.00 米/)).toBeTruthy()
 const {result}=renderHook(()=>useStagePositions(()=>base))
 act(()=>result.current.setScene(s=>({...s,camera:{...s.camera,x:1}})))
 act(()=>result.current.setScene(s=>({...s,camera:{...s.camera,lens:'50'}})))
 act(()=>result.current.undo())
 expect(result.current.scene.camera).toMatchObject({x:0,lens:'50'})
})
it('prop moves are individually undoable and a gesture is undone once',()=>{
 stage()
 fireEvent.click(screen.getByText(/触控微调/))
 fireEvent.change(screen.getByLabelText('摆位对象'),{target:{value:'prop/'+desk.id}})
 const initial=screen.getByText(/^X .* 米 · Z /).textContent
 fireEvent.click(screen.getByLabelText('向右微调'))
 expect(screen.getByText(/^X .* 米 · Z /).textContent).not.toEqual(initial)
 fireEvent.click(screen.getByText('撤销上次移动'))
 expect(screen.getByText(/^X .* 米 · Z /).textContent).toEqual(initial)
})
