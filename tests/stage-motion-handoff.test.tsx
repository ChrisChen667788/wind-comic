import { it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { cameraAt, parseCameraPath } from '@/lib/stage-motion';
import { motionHandoff } from '@/lib/stage-motion-handoff';
import { StageMotionExport } from '@/components/project/stage-motion-export';

const start = { x:-2, z:1, yawDeg:179, name:'private', url:'secret' };
const hold = { x:0, z:2, yawDeg:-179, pitchDeg:30, heightM:2.4, lens:'anamorphic' };
const end = { x:1, z:3, yawDeg:90, lens:'85' };
const input = { start,hold,end,durationMs:5001,pauseMs:1000,easing:'smooth', projectId:'private' };
const path = parseCameraPath(input)!;

it('preserves exact arrival and departure times even between milliseconds', () => {
  const brief = motionHandoff(3,input)!;
  expect(brief.marks.map(m=>[m.atMs,m.untilMs])).toEqual([[0,0],[2000.5,3000.5],[5001,5001]]);
  for (const mark of brief.marks) {
    expect(mark).toMatchObject(cameraAt(path,mark.atMs));
    expect(mark).toMatchObject(cameraAt(path,mark.untilMs));
    expect(Math.hypot(...Object.values(mark.forward))).toBeCloseTo(1);
  }
  expect(brief.marks.map(m=>m.focalLengthMm)).toEqual([35,40,85]);
  expect(brief.marks[1].forward.y).toBeCloseTo(.5);
  expect(brief.marks[2].forward.x).toBeCloseTo(1);
  expect(brief.moves[0].yawDeltaDeg).toBe(2);
  expect(brief.moves[1].yawDeltaDeg).toBe(-91);
  expect(brief.delivery.brief).toContain('停顿 1000 ms');
  expect(brief.delivery.brief).toContain('变形宽银幕');
  expect(brief.delivery.mode).toBe('reference-only');
  expect(brief.delivery.unmapped).toContain('焦段切换');
  expect(JSON.stringify(brief)).not.toMatch(/private|secret/);
});
it('identifies stills and rejects invalid exports', () => {
  const result = motionHandoff(1,{...input,start,hold:start,end:start,pauseMs:0});
  expect(result?.moves[0].description).toBe('固定机位');
  expect(result?.delivery.brief).not.toContain('停顿');
  expect(motionHandoff(0,input)).toBeNull();
  expect(motionHandoff(1,{...input,end:{...end,lens:'other'}})).toBeNull();
});
it('uses the edited path, downloads only safe fields and exposes no stale link on error', () => {
  const {rerender} = render(<StageMotionExport shotNumber={8} path={path} />);
  const data = () => {
    const link = screen.getByText('下载运镜 JSON') as HTMLAnchorElement;
    expect(link.download).toBe('shot-8-camera.json');
    return JSON.parse(decodeURIComponent(link.href.split(',')[1]));
  };
  expect(data()).toEqual(motionHandoff(8,input));
  rerender(<StageMotionExport shotNumber={8} path={{...path,pauseMs:900}} />);
  expect(data().pauseMs).toBe(900);
  rerender(<StageMotionExport shotNumber={8} path={{...path,pauseMs:8000}} />);
  expect(screen.queryByText('下载运镜 JSON')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('请核对');
});

it('updates the downloaded framing when only the shot aspect changes', () => {
  const { rerender } = render(<StageMotionExport shotNumber={4} path={path} aspect="16:9" />);
  const download = () => {
    const link = screen.getByText('下载运镜 JSON') as HTMLAnchorElement;
    return JSON.parse(decodeURIComponent(link.href.split(',')[1]));
  };
  const landscape = download();
  rerender(<StageMotionExport shotNumber={4} path={path} aspect="9:16" />);
  const portrait = download();
  expect(portrait.framing).toEqual({ sensorWidthMm: 20.25, sensorHeightMm: 36 });
  expect(landscape.framing).toEqual({ sensorWidthMm: 36, sensorHeightMm: 20.25 });
  const focalLengths = [35, 40, 85];
  focalLengths.forEach((mm, i) => {
    const { horizontalFovDeg, verticalFovDeg } = portrait.marks[i];
    expect(horizontalFovDeg).toBeCloseTo(2 * Math.atan(20.25 / (2 * mm)) * 180 / Math.PI);
    expect(verticalFovDeg).toBeCloseTo(2 * Math.atan(36 / (2 * mm)) * 180 / Math.PI);
    expect(landscape.marks[i].verticalFovDeg).toBeCloseTo(horizontalFovDeg);
  });
  expect(motionHandoff(4, input, 'private')).toEqual(motionHandoff(4, input));
});
