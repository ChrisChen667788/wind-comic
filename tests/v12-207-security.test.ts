/**
 * v12.207 — 安全可靠性批:预算护栏接线 + Sora 日期门控 + cost CSV 转义。
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';

describe('v12.207 · 安全可靠性', () => {
  it('project regenerate-shot 加预算护栏(402)', () => {
    const r = fs.readFileSync('app/api/projects/[id]/regenerate-shot/route.ts', 'utf-8');
    expect(r).toContain('assertBudget');
    expect(r).toContain("code: 'budget_exceeded'");
  });
  it('pipeline-worker create 任务前拦预算(续跑不重复计费)', () => {
    const w = fs.readFileSync('lib/pipeline-worker.ts', 'utf-8');
    expect(w).toContain('assertBudget');
    expect(w).toContain('job.attempts <= 1'); // 首次估整片，续跑仍检查已入账金额
    expect(w).toContain('预算超限,任务拦截');
  });
  it('已下线的视频型号不再靠写死的日期判断:走下线清单(行为由 v12-452 真跑)', () => {
    const v = fs.readFileSync('services/veo.service.ts', 'utf-8');
    expect(v).toContain('isRetiredVideoModel(m, today)');
    expect(v).not.toMatch(/new Date\('2026-09-24/);
  });
  it('cost CSV:BOM + 逗号/引号转义 + 附件头', () => {
    const c = fs.readFileSync('app/api/projects/[id]/cost/route.ts', 'utf-8');
    expect(c).toContain("export') === 'csv'");
    expect(c).toContain('Content-Disposition');
    expect(c).toContain('text/csv');
    expect(c).toContain('﻿'); // BOM 防 Excel 中文乱码
    expect(c).toContain('csvCell');
  });
});
