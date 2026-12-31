import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { resolveTemplateInputs, stageTemplate, receiveTemplate } from '@/lib/template-inputs';
import { TemplateInputsForm } from '@/components/create/template-inputs';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const idea = '  车站的钟停了，旅客走进另一段时间。\n';

it('preserves source exactly, limits fields and uses the same options as creation', () => {
  expect(resolveTemplateInputs({ idea, references: ['private'], voiceOverrides: {}, path: 'x' }, 'Film'))
    .toEqual({ ok: true, fields: { idea, style: 'Film', duration: '5s' } });
  for (const value of [null, [], {}, { idea: '  a' }, { idea, aspect: '2:1' }, { idea, duration: 5 }, { idea, duration: '100s' }]) {
    expect(resolveTemplateInputs(value).ok).toBe(false);
  }
});
it('blocks invalid form submissions, then maps chosen values', async () => {
  const apply = vi.fn(async () => {});
  const { container } = render(<TemplateInputsForm style="Film" apply={apply}/>);
  const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  fireEvent.submit(container.querySelector('form')!);
  expect(apply).not.toHaveBeenCalled();
  change(screen.getByRole('textbox'), idea);
  change(screen.getByRole('combobox', { name: /画幅/ }), '9:16');
  change(screen.getByRole('combobox', { name: /单镜/ }), '8s');
  fireEvent.click(screen.getByRole('button', { name: '预填到创作页' }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith({ idea, style: 'Film', duration: '8s', aspect: '9:16' }));
});
it('uses single-use, bounded, in-memory transfers scoped to the current user', () => {
  vi.useFakeTimers();
  const fields = { idea, duration: '3s' as const };
  const a = stageTemplate('me', fields);
  expect(receiveTemplate(a, 'other')).toBeUndefined();
  const b = stageTemplate('me', fields);
  expect(receiveTemplate(a, 'me')).toBeUndefined();
  expect(receiveTemplate(b, 'me')).toEqual(fields);
  expect(receiveTemplate(b, 'me')).toBeUndefined();
  const c = stageTemplate('me', fields);
  vi.advanceTimersByTime(60001);
  expect(receiveTemplate(c, 'me')).toBeUndefined();
});
it('keeps the local script after a load error', async () => {
  render(<TemplateInputsForm apply={async () => { throw Error('请重试'); }}/>);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: idea } });
  fireEvent.click(screen.getByRole('button', { name: '预填到创作页' }));
  expect((await screen.findByRole('alert')).textContent).toBe('请重试');
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(idea);
});
it('takes a snapshot at confirmation and rejects invalid transfers before navigation', () => {
  vi.useFakeTimers();
  const draft = { idea, duration: '5s' as const, style: 'Cinematic' };
  const id = stageTemplate('me', draft);
  draft.idea = '另一部短片的内容，不应出现在当前交接里。';
  draft.style = 'Cyber Neon';
  expect(receiveTemplate(id, 'me')).toEqual({ idea, duration: '5s', style: 'Cinematic' });
  expect(() => stageTemplate('', draft)).toThrow();
  expect(() => stageTemplate('me', { ...draft, idea: ' ' })).toThrow();
});
