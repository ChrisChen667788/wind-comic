/**
 * v13.20 · MiniMax image-01 的参考图张数:注册表声明的 = 真发出去的。
 *
 * PR #94 用真调确认了 image-01 的 `subject_reference` 带两张及以上会被拒(2013「传入参数异常」),
 * 只带一张才出图,于是把 `MinimaxService.generateImageWithRefs` 改成只发第一张,内置选路(`decideImageRoute`)
 * 也跟着改了。但出图还有第二条路 —— 插件注册表(`PLUGIN_CHAIN_MODE=primary`,或启用了自定义 provider 时走):
 * 那里的 `minimax-multi` 仍声明 `maxRefImages: 4`。分派层按「refCount > maxRefImages → 排除」选路,
 * 于是 2~4 张参考图的请求照旧交给它,它再悄悄只发第一张 —— 多角色镜头丢掉其余角色的参考,不报错。
 *
 * 这里把两个数钉在一起:声明的上限必须等于服务真实发出的张数。哪边改了另一边没跟,这条就红。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listImageProviders, selectProviders } from '@/lib/image-providers/registry';
import '@/lib/image-providers/builtins';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const minimaxMulti = () => {
  const p = listImageProviders().find((x) => x.id === 'minimax-multi');
  if (!p) throw new Error('minimax-multi 没有注册 —— 这份测试就什么都没测');
  return p;
};
const declaredMax = () => minimaxMulti().maxRefImages;
/**
 * 注册表里它的 available() 是 try { require('@/services/minimax.service') } catch { return false } ——
 * vitest 的 ESM 环境里那个 require 解析不到,恒为 false。不把它顶成 true,「两张以上不选它」那条
 * 会因为它整个不可用而空过(下面留了一条正面用例专门防这个)。
 */
const makeAvailable = () => { vi.spyOn(minimaxMulti(), 'available').mockReturnValue(true); };

const REFS = [1, 2, 3, 4].map((n) => `https://cdn.example.com/char-${n}.png`);

/** 服务真发给 MiniMax 的 subject_reference 条数 */
async function sentRefCount(refs: string[]): Promise<number> {
  const bodies: Array<{ subject_reference?: unknown[] }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return { ok: true, status: 200, json: async () => ({ data: { image_urls: ['https://minimax.out/img.png'] }, base_resp: { status_code: 0 } }) };
  }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const { MinimaxService } = await import('@/services/minimax.service');
  const svc = new MinimaxService() as unknown as {
    baseURL: string; apiKey: string; imageEndpointAvailable: boolean;
    generateImageWithRefs: (p: string, r: string[], o?: { aspectRatio?: string }) => Promise<string>;
  };
  svc.baseURL = 'https://api.minimaxi.com'; svc.apiKey = 'test-key'; svc.imageEndpointAvailable = true;
  await svc.generateImageWithRefs('a portrait', refs, { aspectRatio: '9:16' });
  expect(bodies).toHaveLength(1);
  return bodies[0].subject_reference?.length ?? 0;
}

describe('v13.20 · MiniMax 参考图上限:声明 = 实发', () => {
  it('给四张不同的参考图,服务实发的张数 = 注册表声明的 maxRefImages', async () => {
    const declared = declaredMax();
    expect(declared).toBeTypeOf('number');
    expect(await sentRefCount(REFS)).toBe(declared);
  });

  it('实发的那一张是调用方排在最前的(角色身份优先)', async () => {
    const bodies: Array<{ subject_reference: Array<{ image_file: string }> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ data: { image_urls: ['https://minimax.out/img.png'] }, base_resp: { status_code: 0 } }) };
    }));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { MinimaxService } = await import('@/services/minimax.service');
    const svc = new MinimaxService() as unknown as {
      baseURL: string; apiKey: string; imageEndpointAvailable: boolean;
      generateImageWithRefs: (p: string, r: string[]) => Promise<string>;
    };
    svc.baseURL = 'https://api.minimaxi.com'; svc.apiKey = 'test-key'; svc.imageEndpointAvailable = true;
    await svc.generateImageWithRefs('a portrait', REFS);
    expect(bodies[0].subject_reference.map((s) => s.image_file)).toEqual([REFS[0]]);
  });

  it('分派层:两张及以上参考图的请求不再交给 minimax-multi(它接不下,交给它就是悄悄丢图)', () => {
    makeAvailable();
    for (const refCount of [2, 3, 4]) {
      const ids = selectProviders({ refCount }).map((p) => p.id);
      expect(ids, `refCount=${refCount}`).not.toContain('minimax-multi');
    }
  });

  it('分派层:恰好一张参考图时 minimax-multi 仍在候选里(正面用例 —— 上面那条不是因为它整个不可用才绿)', () => {
    makeAvailable();
    expect(selectProviders({ refCount: 1 }).map((p) => p.id)).toContain('minimax-multi');
  });

  it('对外文档的内置 provider 表写的张数与注册表一致', () => {
    const declared = declaredMax();
    const doc = readFileSync(join(process.cwd(), 'docs/image-providers.md'), 'utf8');
    const row = doc.split('\n').find((l) => l.startsWith('| `minimax-multi` |'));
    expect(row, 'docs/image-providers.md 里应有 minimax-multi 那一行').toBeTruthy();
    expect(row).toContain(`yes (${declared})`);
  });
});
