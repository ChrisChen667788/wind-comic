/**
 * v12.175 — Kling Elements 多图端点。v13.30:这条接口和它专属的 kling-v1-6 都已被可灵下线
 * (2026-12-16 零成本探测,接口原样返回 1203),这里锁的是「不再去调它」。
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';

describe('v12.175 · Kling Elements(已下线)', () => {
  it('service:不再请求 multi-image2video、不再写 kling-v1-6;调到就直接说明已下线,不发请求', async () => {
    const s = fs.readFileSync('services/kling.service.ts', 'utf-8');
    expect(s).not.toContain("'/v1/videos/multi-image2video");
    expect(s).not.toMatch(/['"]kling-v1-6['"]/);
    const { KlingService } = await vi.importActual<typeof import('@/services/kling.service')>('@/services/kling.service');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      await expect(new KlingService().generateVideoWithElements(['https://cdn.example/a.png'], 'p')).rejects.toThrow(/已被可灵下线/);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it('主管线:整片和单镜重生仍走同一个函数(它现在总是交回单图 i2v)', () => {
    const o = fs.readFileSync('services/hybrid-orchestrator.ts', 'utf-8');
    expect(o.match(/await klingWithCharacters\(/g)).toHaveLength(2);
    expect(o).not.toContain('generateVideoWithElements(');
  });
});
