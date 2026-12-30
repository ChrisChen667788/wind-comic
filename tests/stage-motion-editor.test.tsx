import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DirectorStageModal } from '@/components/project/director-stage-modal';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps the preview time inside the path after shortening and expanding it again', () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ models: [] })));
  const camera = { x: 0, z: 0, yawDeg: 0 };
  const cameraPath = {
    start: camera, hold: { ...camera, x: 1 }, end: { ...camera, x: 2 },
    durationMs: 5000, pauseMs: 1000, easing: 'linear' as const,
  };
  render(<DirectorStageModal initialScene={{ camera, cameraPath, actors: [{ id: 'a', x: 0, z: 4 }] }}
    projectId="sample" shotNumber={1} onClose={() => {}} />);
  fireEvent.click(screen.getByText(/运镜关键帧 ·/));
  const cursor = screen.getByLabelText('运镜预览时间');
  const duration = screen.getByLabelText(/总时长/);
  fireEvent.change(cursor, { target: { value: '4500' } });
  fireEvent.change(duration, { target: { value: '1000' } });
  expect(cursor).toHaveValue('1000');
  expect(cursor.closest('label')).toHaveTextContent('1.000 秒');
  fireEvent.change(duration, { target: { value: '4000' } });
  expect(cursor).toHaveValue('1000');
});
