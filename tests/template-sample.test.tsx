import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TemplateInputsForm } from '@/components/create/template-inputs';
import { runTemplateSample, type SampleReadiness } from '@/lib/template-sample';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const settings = { duration: '5s', aspect: '9:16', style: 'Cinematic' };
const ready: SampleReadiness = {
  engines: [{kind:'llm',ready:true},{kind:'image',ready:true},{kind:'tts',ready:true}],
  videoPriority: 'registry',
  shotCapabilities: { '5s': { first: ['A','B'], subject: [], last: [], subjectLast: [] } },
};

it('uses real script splitting and supplies no private input or generated asset', () => {
  const result = runTemplateSample(settings, ready);
  expect(result.seconds).toBe(10);
  expect(result.shots).toEqual(['风吹动一张蓝色的纸。','看，第一班车来了。']);
  expect(result.candidates).toEqual(['A','B']);
  expect(result.missing).toEqual([]);
});
it('selects duration alternatives only from matching first frame capabilities', () => {
  const result = runTemplateSample({ ...settings, duration: '8s' }, { ...ready, engines: [] });
  expect(result.missing).toHaveLength(4);
  expect(result.suggestions.join('')).toContain('5s');
  expect(result.suggestions.join('')).not.toContain('3s');
  expect(result.candidates).toEqual([]);
  expect(() => runTemplateSample({ ...settings, aspect: 'invalid' }, ready)).toThrow();
});
it('treats demo and unavailable reports separately', () => {
  expect(runTemplateSample(settings, { ...ready, mockEngines:true })).toMatchObject({demo:true, candidates:[]});
  expect(runTemplateSample(settings, {}).missing).toHaveLength(4);
  expect(runTemplateSample(settings, {videoPriority:'legacy'}).candidates).toEqual([]);
});
it('requests only local readiness and discards stale results after settings change', async () => {
  const fetch = vi.fn(async () => Response.json(ready));
  vi.stubGlobal('fetch', fetch);
  const apply = vi.fn();
  render(<TemplateInputsForm style="Cinematic" apply={apply}/>);
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'私人台词'}});
  fireEvent.click(screen.getByText(/合成剧本/));
  expect(await screen.findByText(/首帧视频候选/)).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith('/api/runtime/readiness', expect.objectContaining({cache:'no-store'}));
  expect(JSON.stringify(fetch.mock.calls)).not.toContain('私人台词');
  fireEvent.change(screen.getByRole('combobox',{name:/单镜/}), {target:{value:'8s'}});
  expect(screen.queryByText(/首帧视频候选/)).toBeNull();
  expect(apply).not.toHaveBeenCalled();
});
it('reports failed readiness without creating a task', async () => {
  const apply = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {status: 503})));
  render(<TemplateInputsForm apply={apply}/>);
  fireEvent.click(screen.getByText(/合成剧本/));
  expect((await screen.findByRole('alert')).textContent).toContain('没有提交');
  expect(apply).not.toHaveBeenCalled();
});
it('can adopt an available duration without submitting, rechecking or changing the script', async () => {
  const fetch = vi.fn(async () => Response.json({
    ...ready, shotCapabilities: { ...ready.shotCapabilities, '3s': { first: ['  '] } },
  }));
  vi.stubGlobal('fetch', fetch);
  const apply = vi.fn();
  render(<TemplateInputsForm apply={apply}/>);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '原稿的内容应该保留在这里。' } });
  const duration = screen.getByRole('combobox', { name: /单镜/ }) as HTMLSelectElement;
  fireEvent.change(duration, { target: { value: '8s' } });
  fireEvent.click(screen.getByText(/合成剧本/));
  const alternate = await screen.findByRole('button', { name: '改为 5s 单镜' });
  expect(screen.queryByRole('button', { name: '改为 3s 单镜' })).toBeNull();
  expect(duration.value).toBe('8s');
  fireEvent.click(alternate);
  expect(duration.value).toBe('5s');
  expect(screen.queryByText(/没有可核实的候选/)).toBeNull();
  expect(screen.getByDisplayValue('原稿的内容应该保留在这里。')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(apply).not.toHaveBeenCalled();
});
