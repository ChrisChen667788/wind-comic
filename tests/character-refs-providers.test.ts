/**
 * 内置 provider 里谁收内嵌图(issue #2)。真注册表 + 真 provider,只截网络:声明写错一个字,角色图就会在选路时绕开它、也不报错。
 * 口径来源:Gemini 的图片走 `inlineData`(base64);MiniMax 官方「支持公网 URL 或 Base64 编码的 Data URL」。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import '@/lib/image-providers/builtins';
import { dispatchImageGenerate, listImageProviders, selectProviders } from '@/lib/image-providers/registry';

const INLINE = 'data:image/png;base64,AAAA';
const KEYS = ['GEMINI_API_KEY', 'GEMINI_IMAGE_ENABLED', 'MINIMAX_API_KEY', 'OPENAI_API_KEY', 'QINGYUNTOP_API_KEY', 'MOCK_ENGINES'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  // minimax-multi / mj 的 available() 里是 require('@/…'),vitest 解析不了、被 try 吞成 false —— 直接置可用,只测选路
  for (const p of listImageProviders()) if (['minimax-multi', 'mj'].includes(p.id)) p.available = () => true;
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; } Object.assign(process.env, { GEMINI_API_KEY: 'test', MINIMAX_API_KEY: 'test', OPENAI_API_KEY: 'test' });
});
afterEach(() => { for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; vi.unstubAllGlobals(); });

it('内嵌的角色图:选得到 Gemini 和 MiniMax,选不到只收公网地址的 MJ / 网关 FLUX', () => {
  const ids = selectProviders({ refCount: 1, inlineRefs: true }).map((p) => p.id);
  expect(ids).toEqual(expect.arrayContaining(['gemini-image', 'minimax-multi']));
  for (const no of ['mj', 'kontext']) expect(ids).not.toContain(no);
  expect(selectProviders({ refCount: 1 }).map((p) => p.id), '公网图不受影响').toEqual(expect.arrayContaining(['gemini-image', 'minimax-multi', 'mj', 'kontext']));
});

it('**演示模式:带内嵌的角色图仍选中模拟引擎**(排除它就会掉进真引擎)', async () => {
  process.env.MOCK_ENGINES = '1';
  const sel = { refCount: 1, inlineRefs: true, refsRequired: true };
  expect(selectProviders(sel)[0].id).toBe('mock-image');
  expect((await dispatchImageGenerate({ prompt: 'p', cref: INLINE }, sel)).result?.provider).toBe('mock-image');
});

it('**Gemini:图真的进了请求体**;同一张既是 cref 又在列表里只发一份', async () => {
  const bodies: any[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'QUJD' } }] } }] }), { status: 200 });
  }));
  const r = await dispatchImageGenerate({ prompt: 'p', cref: INLINE, referenceImages: [INLINE] }, { refCount: 1, inlineRefs: true, refsRequired: true, prefer: 'gemini-image' });
  expect(r.result?.provider).toBe('gemini-image');
  expect(bodies[0].contents[0].parts.filter((x: any) => x.inlineData)).toEqual([{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }]);
});
