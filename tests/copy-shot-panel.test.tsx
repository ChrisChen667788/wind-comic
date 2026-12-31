import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CopyShotPanel } from '@/components/project/copy-shot-panel';

it('skips ambiguous sources, resets the destination and refuses duplicate targets', () => {
  const props = {
    project: 'film', assetId: 'script', revision: 'v1', onSaved: vi.fn(),
    shots: [1, 7, 7, 9].map(shotNumber => ({ shotNumber })),
  };
  const { rerender } = render(<CopyShotPanel {...props} to={3} />);
  fireEvent.click(screen.getByText('从其他镜头复制'));
  expect(screen.getByText('已跳过镜号重复或缺失的分镜。')).toBeTruthy();
  expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('0');
  rerender(<CopyShotPanel {...props} to={0} />);
  expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('3');
  rerender(<CopyShotPanel {...props} to={1} />);
  expect(screen.getByRole('status').textContent).toContain('镜号重复或缺失');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(props.onSaved).not.toHaveBeenCalled();
});
