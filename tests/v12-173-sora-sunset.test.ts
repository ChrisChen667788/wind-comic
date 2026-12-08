/**
 * v12.173 — Sora 退役迁移:默认链零 sora + 示例文件不再引导 + 显式配置运行时告警。
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { isRetiredVideoModel } from '@/services/veo.service';

describe('v12.173 · Sora 退役', () => {
  it('默认 fallback 链与 .env.example 均无 sora 推荐', () => {
    const cfg = fs.readFileSync('lib/config.ts', 'utf-8');
    const defMatch = cfg.match(/VEO_FALLBACK_MODELS \|\| '([^']+)'/);
    expect(defMatch![1]).not.toMatch(/sora/i);
    const ex = fs.readFileSync('.env.example', 'utf-8');
    // v13.25:示例文件里不再出现已下线的 Sora,也不再有只为它存在的 VEO_API_FORMAT
    expect(ex).not.toMatch(/sora/i);
    expect(ex).not.toMatch(/VEO_API_FORMAT/);
  });
  it('已下线的视频型号认得出来:清单上的按清单,Sora 系按前缀', () => {
    expect(isRetiredVideoModel('sora-2')).toBe(true);
    expect(isRetiredVideoModel('Sora-2-Pro')).toBe(true);
    expect(isRetiredVideoModel('sora-turbo-hd')).toBe(true);   // 网关给它起过别的名字
    expect(isRetiredVideoModel('veo-3.1-generate-preview')).toBe(true);   // 清单里登记的 Google 预览型号
    expect(isRetiredVideoModel('veo3.1')).toBe(false);
    expect(isRetiredVideoModel('veo3.1-pro')).toBe(false);
  });
});
