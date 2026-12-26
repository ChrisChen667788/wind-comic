import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DirectorStageModal } from '@/components/project/director-stage-modal';
import { cameraDraftKey, saveCameraDraft } from '@/lib/stage-camera-draft';

const base = {camera:{x:0,z:0,yawDeg:0,lens:'35' as const,heightM:1.6},actors:[]};
const key = cameraDraftKey('viewer','project',3,'asset')!;
const edited = {camera:{...base.camera,lens:'50' as const},lighting:'warm' as const};
const setup = (readFailed=false) => render(<DirectorStageModal projectId="project" shotNumber={3} initialScene={base}
  readFailed={readFailed} draftKey={key} onClose={()=>{}} />);
const posts = vi.fn();
beforeEach(()=>{
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (init?.method === 'POST') {
      posts(url,JSON.parse(init.body));
      return Response.json({saved:true});
    }
    return Response.json({ models:[] });
  }));
});
afterEach(()=>{ cleanup();vi.unstubAllGlobals();posts.mockClear();sessionStorage.removeItem(key); });

it('reopening asks before applying a camera, then saves the exact accepted setup once',async()=>{
  const first=setup();
  fireEvent.click(screen.getByRole('button',{name:'50mm'}));
  fireEvent.change(screen.getByLabelText('布光'),{target:{value:'warm'}});
  fireEvent(window,new Event('pagehide'));
  first.unmount();
  expect(sessionStorage.getItem(key)).toBeTruthy();
  const second=setup();
  expect(screen.getByRole('button',{name:'35mm'}).getAttribute('aria-pressed')).toBe('true');
  expect((screen.getByText('保存站位').closest('button') as HTMLButtonElement).disabled).toBe(true);
  second.unmount();
  setup();
  fireEvent.click(screen.getByText('恢复机位与布光'));
  expect(screen.getByRole('button',{name:'50mm'}).getAttribute('aria-pressed')).toBe('true');
  expect((screen.getByLabelText('布光') as HTMLSelectElement).value).toBe('warm');
  expect(posts).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('保存站位'));
  await waitFor(()=>expect(sessionStorage.getItem(key)).toBeNull());
  expect(posts).toHaveBeenCalledTimes(1);
  expect(posts).toHaveBeenCalledWith('/api/projects/project/stage',expect.objectContaining({lighting:'warm',camera:edited.camera,actors:[]}));
});

it('discard preserves the server camera, never submits',()=>{
  saveCameraDraft(key,base,edited);
  setup();
  fireEvent.click(screen.getByText('丢弃草稿'));
  expect(screen.getByRole('button',{name:'35mm'}).getAttribute('aria-pressed')).toBe('true');
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(posts).not.toHaveBeenCalled();
});

it('a failed initial read cannot overwrite the server or erase a stored draft',()=>{
  saveCameraDraft(key,base,edited);
  setup(true);
  expect(screen.getByText(/当前仅供预览/)).toBeTruthy();
  expect(screen.queryByText('恢复机位与布光')).toBeNull();
  for (const label of ['保存站位','渲布局草图']) {
    const btn=screen.getByText(label).closest('button') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
  }
  expect(posts).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(key)).toBeTruthy();
});
