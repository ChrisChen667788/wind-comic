/**
 * v12.78 — Kling Elements 接入 dispatch 链。v13.30:可灵的多图接口和 kling-v1-6 都已下线,
 * KLING_ELEMENTS=1 不再让可灵声称支持多主体参考(原来开了它,带角色图的请求会被派给一个必然失败的组合)。
 */
import { describe, it, expect, afterEach } from 'vitest';

afterEach(() => { delete process.env.KLING_ELEMENTS; });

describe('v12.78 · kling provider Elements capability', () => {
  it('supportsSubjectReference 恒为 false,KLING_ELEMENTS=1 也一样', async () => {
    await import('@/lib/video-providers/builtins');
    const { listVideoProviders } = await import('@/lib/video-providers/registry');
    const kling = listVideoProviders().find((p) => p.id === 'kling')!;
    expect(kling).toBeTruthy();
    expect(kling.supportsSubjectReference).toBe(false);
    process.env.KLING_ELEMENTS = '1';
    expect(kling.supportsSubjectReference).toBe(false);
  });
});
