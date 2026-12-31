import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TemplateInputsForm } from '@/components/create/template-inputs';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const current = { id: 'new', version: 2, duration: '8s' as const, style: 'Neo Noir', aspect: '9:16' as const,
  shotCount: 3, seconds: 24, estimate: 37.7 };
const old = { id: 'old', version: 1, duration: '5s', style: 'Cinematic', shotCount: 4, seconds: 20, estimate: 32.2 };
const idea = '清晨的站台，末班车从远处驶来。';
it('preserves the script and applies the selected version only after confirmation', async () => {
  const apply = vi.fn(), useVersion = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ old, current })));
  render(<TemplateInputsForm style={current.style} revision={current} apply={apply} useVersion={useVersion}/>);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: idea } });
  fireEvent.click(await screen.findByRole('button', { name: /沿用旧版/ }));
  expect(screen.getByText(/多 ¥5.5/)).toBeTruthy();
  expect(useVersion).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '预填到创作页' }));
  await waitFor(() => expect(useVersion).toHaveBeenCalledWith(old.id, { idea, style: old.style, duration: old.duration }));
  expect(apply).not.toHaveBeenCalled();
});
it('keeps the current version usable if the old template is unavailable', async () => {
  const apply = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status: 404 })));
  render(<TemplateInputsForm style={current.style} revision={current} apply={apply} useVersion={vi.fn()}/>);
  await screen.findByRole('alert');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: idea } });
  fireEvent.click(screen.getByRole('button', { name: '预填到创作页' }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith({ idea, style: current.style, duration: '8s', aspect: '9:16' }));
});
