import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocalizePanel } from '@/components/project/localize-panel';

vi.mock('@/components/project/address-terms-panel', () => ({ AddressTermsPanel: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const restore = '按当前镜序恢复工作稿';
const button = (name: string) => screen.getByRole('button', { name });

function setup(issue = '') {
  const writes: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url !== '/api/projects/demo/localize') throw Error('Unexpected URL');
    if (init?.method) {
      writes.push([init.method, JSON.parse(String(init.body))]);
      return Response.json({ edition: 'edition-1' });
    }
    return Response.json({
      masterAvailable: true, revision: writes.length ? 'new' : 'original',
      editions: [{
        id: 'edition-1', lang: 'en', created: '2026-01-02', source: 'saved',
        finalized: '2026-01-03', active: true, needsSync: !writes.length, legacy: false,
        lines: [{
          key: 's:a/dialogue', shot: 1, field: 'dialogue', source: '到了。', target: 'Here.',
          current: issue ? '还没到。' : '到了。', issue,
        }],
      }],
    });
  });
  render(<LocalizePanel projectId="demo" />);
  return writes;
}

it('requires consent to overwrite a drifted working copy and submits one revision-checked finalize', async () => {
  const writes = setup();
  fireEvent.click(await screen.findByRole('button', { name: restore }));
  expect(screen.getByText(/请先另存未归档的修改/)).toBeTruthy();
  fireEvent.click(button('取消'));
  expect(writes).toEqual([]);
  fireEvent.click(button(restore));
  fireEvent.click(button('确认覆盖工作稿'));
  await waitFor(() => expect(screen.queryByRole('button', { name: restore })).toBeNull());
  expect(writes).toEqual([
    ['PATCH', { action: 'finalize', language: 'en', revision: 'original', edition: 'edition-1' }],
  ]);
});

it('requires text review first if reordered shots also contain changed dialogue', async () => {
  const writes = setup('原句有改动');
  await screen.findByText('只看待复审');
  expect(screen.queryByRole('button', { name: restore })).toBeNull();
  expect(writes).toEqual([]);
});
