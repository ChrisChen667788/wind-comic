import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StageLensBoard } from '@/components/project/stage-lens-board';
import { projectScene, validateStagePayload, type StageScene } from '@/lib/stage-blocking';
import { compareLens } from '@/lib/stage-lens-board';

const scene: StageScene = {
  actors:[{id:'main',name:'甲',x:0.2,z:6},{id:'far',name:'乙',x:1,z:9}],
  camera:{x:0,z:3,yawDeg:2,pitchDeg:-8,heightM:1.55,lens:'35'},
};
afterEach(cleanup);

it.each(['16:9','9:16','1:1'])('preserves head, feet and horizontal position at %s, with real background parallax',aspect=>{
  const base={...scene,aspect};
  const [main,far]=projectScene(base);
  for(const lens of ['24','50','85'] as const){
    const camera=compareLens(base,lens,'main')!;
    expect(camera.lens).toBe(lens);
    expect(validateStagePayload({...base,camera},()=>false).ok).toBe(true);
    const [subject,background]=projectScene({...base,camera});
    expect(subject.screenX).toBeCloseTo(main.screenX,3);
    expect(subject.screenTop).toBeCloseTo(main.screenTop,3);
    expect(subject.screenBottom).toBeCloseTo(main.screenBottom,3);
    expect(Math.abs(background.screenX-far.screenX)).toBeGreaterThan(0.01);
    expect(Math.abs(background.screenTop-background.screenBottom-(far.screenTop-far.screenBottom))).toBeGreaterThan(0.02);
    expect(compareLens(base,lens)).toEqual({...base.camera,lens});
  }
});

it('rejects off-stage and behind-camera compensation, without mutating the current scene',()=>{
  const input=structuredClone(scene);
  expect(compareLens(scene,'85','unknown')).toBeNull();
  expect(compareLens({...scene,camera:{...scene.camera,z:8}},'24','main')).toBeNull();
  expect(compareLens({...scene,camera:{...scene.camera,z:0}},'85','main')).toBeNull();
  expect(scene).toEqual(input);
});

it('renders the board lazily and applies or restores only by explicit action',async()=>{
  const change=vi.fn();
  render(<StageLensBoard scene={scene} change={change}/>);
  expect(screen.queryByText('采用 24 mm')).toBeNull();
  fireEvent.click(screen.getByText('焦段对照板'));
  fireEvent.click(await screen.findByLabelText('锁定主体大小'));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('采用 24 mm'));
  expect(change).toHaveBeenCalledWith(compareLens(scene,'24','main'));
  fireEvent.click(screen.getByText('恢复对照前机位'));
  expect(change).toHaveBeenLastCalledWith(scene.camera);
});

it('keeps the pinned subject on reorder and pauses a comparison if that subject leaves', async () => {
  const change = vi.fn();
  const show = (actors: StageScene['actors']) => <StageLensBoard scene={{...scene, actors}} change={change} />;
  const { rerender } = render(show(scene.actors));
  fireEvent.click(screen.getByText('焦段对照板'));
  fireEvent.click(await screen.findByLabelText('锁定主体大小'));
  rerender(show([...scene.actors].reverse()));
  expect(screen.getByLabelText('对照主体')).toHaveValue('main');
  rerender(show(scene.actors.slice(1)));
  expect(screen.getByLabelText('对照主体')).toHaveDisplayValue('原主体已移除，请重新选择');
  expect(screen.queryByText('采用 35 mm')).toBeNull();
  expect(change).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('对照主体'), { target: { value: scene.actors[1].id } });
  expect(screen.getByText('采用 35 mm')).toBeEnabled();
});
