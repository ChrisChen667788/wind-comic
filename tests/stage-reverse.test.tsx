import { afterEach, expect, it } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { projectScene, validateStagePayload, type StageScene } from '@/lib/stage-blocking';
import { axisDistance, reversePair } from '@/lib/stage-reverse';
import { StageReversePair } from '@/components/project/stage-reverse-pair';

const actors = [{id:'a', name:'晨', x:-1, z:5}, {id:'b', name:'晚', x:1, z:5}];
const scene: StageScene = { actors, camera:{x:0,z:0,yawDeg:0,lens:'35'} };
afterEach(cleanup);

it.each(['16:9','9:16','1:1'])('preserves the eye line and screen order on either side of a rotated axis at %s', aspect => {
  for (const lens of ['18','35','85'] as const) {
    for (const angle of [0, 0.68, Math.PI / 2, 3.14, 4.7]) {
      const cast = actors.map((a,i)=>({...a,x:(i ? 1 : -1)*Math.cos(angle),z:5+(i ? 1 : -1)*Math.sin(angle)}));
      for (const side of [-1,1]) {
        const input = { actors:cast, aspect, camera:{x:-side*Math.sin(angle), z:5+side*Math.cos(angle),lens,yawDeg:0} };
        const result = reversePair(input,'a','b');
        if (!result.cameras) throw Error(result.error);
        const swapped = reversePair(input,'b','a');
        expect(swapped.cameras).toEqual([...result.cameras].reverse());
        result.cameras.forEach((camera,i)=>{
          expect(Math.sign(axisDistance(cast[0],cast[1],camera)!)).toBe(side);
          const frame = projectScene({ ...input, camera });
          expect(frame[i].inFrame).toBe(true);
          expect(Math.sign(frame[0].screenX)).toBe(side);
          expect(Math.sign(frame[1].screenX)).toBe(-side);
          expect(validateStagePayload({ actors:cast, camera },()=>false).ok).toBe(true);
        });
      }
    }
  }
});

it('uses one physical side when starting on the line and refuses coincident or invalid marks', () => {
  const input = {...scene,camera:{...scene.camera,z:5}};
  const pair = reversePair(input,'a','b').cameras!;
  expect(reversePair(input,'b','a').cameras).toEqual([pair[1],pair[0]]);
  expect(reversePair(input,'a','a').error).toBeTruthy();
  expect(reversePair(input,'a','missing').error).toBeTruthy();
  expect(reversePair({...scene,actors:[actors[0],{...actors[1],x:-0.9}]},'a','b').error).toMatch(/太近/);
  expect(reversePair({...scene,actors:[{...actors[0],x:-6},actors[1]]},'a','b').error).toMatch(/空间/);
});

it('keeps edits on each side independently and restores even after marks change', () => {
  function Test(){
    const [camera, change] = useState(scene.camera);
    const [cast,setCast] = useState(actors);
    return <>
      <StageReversePair scene={{camera,actors:cast}} change={change}/>
      <button onClick={()=>change({...camera,lens:'85'})}>改焦段</button>
      <button onClick={()=>setCast(actors.map(x=>({...x,z:4})))}>移动</button>
      <output>{JSON.stringify(camera)}</output>
    </>;
  }
  render(<Test/>);
  const read = () => JSON.parse(document.querySelector('output')!.textContent!);
  fireEvent.click(screen.getByText('预览机位对'));
  fireEvent.click(screen.getByText('改焦段'));
  const edited = read();
  fireEvent.click(screen.getByText('切到反打'));
  expect(read().lens).toBe('35');
  expect(read().x).toBeLessThan(edited.x);
  fireEvent.click(screen.getByText('切回正打'));
  expect(read()).toEqual(edited);
  fireEvent.click(screen.getByText('移动'));
  expect((screen.getByText('切到反打') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('还原原机位'));
  expect(read()).toEqual(scene.camera);
});

it('keeps the two actors through roster reordering and invalidates the pair on aspect changes', () => {
  const panel = (input: StageScene) => <StageReversePair scene={input} change={() => {}} />;
  const { rerender } = render(panel({ ...scene, aspect: '16:9' }));
  fireEvent.click(screen.getByText('预览机位对'));
  rerender(panel({ ...scene, aspect: '16:9', actors: [actors[1], actors[0]] }));
  expect(screen.getByLabelText('正打主角')).toHaveValue('a');
  expect(screen.getByLabelText('反打主角')).toHaveValue('b');
  expect(screen.getByText('切到反打')).toBeEnabled();
  rerender(panel({ ...scene, aspect: '9:16' }));
  expect(screen.getByText('切到反打')).toBeDisabled();
  expect(screen.getByText(/画幅有变化/)).toBeInTheDocument();
});

it('never substitutes a third actor in an existing pair when one actor is removed', () => {
  const extra = { id: 'c', x: 4, z: 5 };
  const panel = (cast: StageScene['actors']) => <StageReversePair scene={{ ...scene, actors: cast }} change={() => {}} />;
  const { rerender } = render(panel([...actors, extra]));
  fireEvent.click(screen.getByText('预览机位对'));
  rerender(panel([actors[0], extra]));
  expect(screen.getByLabelText('反打主角')).toHaveDisplayValue('原角色已移除');
  expect(screen.getByText('切到反打')).toBeDisabled();
  fireEvent.click(screen.getByText('保留当前机位'));
  expect(screen.getByLabelText('反打主角')).toHaveValue('c');
});
