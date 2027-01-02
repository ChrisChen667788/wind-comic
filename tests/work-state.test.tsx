// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { WorkState, jobStateCue } from '@/components/ui/work-state';
import { WorkbenchTextProvider } from '@/hooks/use-workbench-text';
const locale = vi.hoisted(() => ({ value: 'zh-CN' }));
vi.mock('@/hooks/use-locale', () => ({ useLocale: () => ({ locale: locale.value }) }));
afterEach(cleanup);

it('任务暂停与订单待核对分开，结束后不再沿用旧阶段', () => {
  expect(jobStateCue({ state: 'running', step: 'video-paused' })).toBe('paused');
  expect(jobStateCue({ state: 'running', step: 'video-review' })).toBe('review');
  expect(jobStateCue({ state: 'running', step: 'video' })).toBe('running');
  expect(jobStateCue({ state: 'done', step: 'video-review' })).toBe('done');
  expect(jobStateCue({ state: 'failed', step: 'video-paused' })).toBe('failed');
});
it.each(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'ru'])('关闭动画后仍保留文字和状态图形 %s', (lang) => {
  locale.value = lang;
  const states = [
    'queued',
    'running',
    'review',
    'paused',
    'failed',
    'done',
    'loading',
    'pending',
    'active',
  ] as const;
  const { container } = render(
    <WorkbenchTextProvider>
      {states.map((state) => (
        <WorkState key={state} state={state} />
      ))}
    </WorkbenchTextProvider>,
  );
  const pills = Array.from(container.querySelectorAll('[data-work-state]'));
  expect(pills.map((p) => p.getAttribute('data-work-state'))).toEqual(states);
  expect(new Set(pills.map((p) => p.textContent)).size).toBe(states.length);
  expect(new Set(pills.slice(0, 7).map((p) => p.querySelector('svg')?.innerHTML)).size).toBe(7);
  for (const p of pills) {
    expect(p.textContent?.trim()).toBeTruthy();
    expect(p.querySelector('svg[aria-hidden=true]')).toBeTruthy();
    expect(p.outerHTML).not.toContain('animate-');
  }
  if (lang === 'en') expect(container.textContent).toContain('Check required');
});
