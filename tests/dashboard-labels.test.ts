import { describe, expect, it } from 'vitest';
import { dashboardLabels, dashboardStatus, dashboardTimeAgo, deleteProjectPrompt, projectCountUnit } from '@/lib/dashboard-labels';
import { LOCALES } from '@/lib/i18n';
import { emptyStateLabel, metricSubLabel } from '@/lib/metric-display';
import { suggestNextStep } from '@/lib/next-step';
import { projectStatusMeta, PROJECT_STATUS_KEYS } from '@/lib/project-status';

describe('dashboard display labels', () => {
  it.each(LOCALES)('preserves user titles and raw status codes in %s', locale => {
    const label = dashboardLabels(locale);
    const title = '生成失败 {0} $& $1';
    expect(deleteProjectPrompt(locale, title)).toContain(title);
    expect(deleteProjectPrompt(locale, '')).toContain(label('未命名'));
    expect(dashboardStatus(projectStatusMeta('custom-123'), label)).toContain('custom-123');
    expect(label('constructor')).toBe('constructor');
    expect(label('__proto__')).toBe('__proto__');
    expect(label(metricSubLabel('failed', '0'))).not.toBe('0');
    expect(label(emptyStateLabel('failed', 'empty'))).not.toBe('empty');
  });

  it.each(['en', 'ko', 'ru'] as const)('translates every project status and continue action into %s', locale => {
    const label = dashboardLabels(locale);
    for (const status of PROJECT_STATUS_KEYS) {
      const meta = projectStatusMeta(status);
      expect(dashboardStatus(meta, label)).not.toMatch(/\p{Script=Han}/u);
      for (const shots of [[], [{}]]) {
        const step = suggestNextStep({ id: 'sample', status, scriptData: { shots } });
        expect(label(step.hint)).not.toMatch(/\p{Script=Han}/u);
        expect(label(step.label)).not.toMatch(/\p{Script=Han}/u);
      }
    }
    expect(label('套餐不支持此模型')).not.toMatch(/\p{Script=Han}/u);
  });

  it('formats localized dates and count nouns at the boundaries', () => {
    const now = Date.UTC(2026, 7, 29, 12);
    expect(dashboardTimeAgo('en', undefined, now)).toBe('');
    expect(dashboardTimeAgo('ja', 'bad-date', now)).toBe('');
    expect(dashboardTimeAgo('en', now + 60_000, now)).toBe('Just now');
    expect(dashboardTimeAgo('en', now - 59 * 60_000, now)).toBe('59 minutes ago');
    expect(dashboardTimeAgo('en', now - 3_600_000, now)).toBe('1 hour ago');
    const yesterday = new Date(now - 86_400_000);
    expect(dashboardTimeAgo('ko', yesterday, now)).toBe(yesterday.toLocaleDateString('ko', { month: 'short', day: 'numeric' }));
    expect([1, 2, 5, 11, 21].map(n => projectCountUnit('ru', n))).toEqual(['проект', 'проекта', 'проектов', 'проектов', 'проект']);
  });
});
