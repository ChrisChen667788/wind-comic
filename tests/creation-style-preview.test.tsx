import { readFileSync, existsSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { CreationStylePreview, bundledPreview } from '@/components/create/creation-style-preview';

afterEach(cleanup);

it('resolves the local fallback for each shipped creation style before the manifest loads', () => {
  const entries = JSON.parse(readFileSync('public/style-previews.json', 'utf8'));
  expect(Object.keys(entries)).toContain('american-comic');
  for (const id of Object.keys(entries)) {
    const path = bundledPreview(id);
    expect(existsSync('public' + path), path).toBe(true);
    if (entries[id].startsWith('/')) expect(path).toBe(entries[id]);
  }
});

it('falls back to local artwork after a failed preview, then to the icon without retrying', () => {
  render(<CreationStylePreview id="dreamwave" preferred="/custom.jpg" icon="波" label="梦境" />);
  const current = () => screen.getByRole('img', { name: '梦境' });
  expect(current().getAttribute('src')).toBe('/custom.jpg');
  fireEvent.error(current());
  expect(current().getAttribute('src')).toBe('/look-icons/dreamwave.jpg');
  fireEvent.error(current());
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByText('波')).toBeTruthy();
});

it('does not request the same failed gallery file twice', () => {
  render(<CreationStylePreview id="american-comic" preferred="/styles/american-comic.jpg" icon="漫" label="美漫" />);
  fireEvent.error(screen.getByRole('img'));
  expect(screen.queryByRole('img')).toBeNull();
});
