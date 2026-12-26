import { it, vi, expect, beforeEach, afterEach } from 'vitest';
import { generateGlyphImage, glyphCandidates } from '@/services/qwen-glyph';
import { detectTextInFrame, routeTextInFrame } from '@/lib/text-in-frame';

const demo = vi.hoisted(() => vi.fn());
vi.mock('@/services/demo-orchestrator', () => ({ isDemoMode: demo }));
const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ssrf-guard', () => ({ safeFetch: request }));
beforeEach(() => {
  demo.mockReturnValue(false);
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('QWEN_IMAGE_WORKSPACE_ID', 'sample-space');
  vi.stubEnv('QWEN_IMAGE_API_KEY', 'example');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

it('sends exact sign text, portrait aspect and no prompt rewriting', async () => {
  const need = detectTextInFrame({ description: '招牌', onScreenText: '风雨茶馆' });
  const selected = routeTextInFrame(need, glyphCandidates(false, false));
  expect(selected.engine).toBe('qwen-image');
  expect(selected.promptSuffix).toContain('风雨茶馆');
  request.mockResolvedValueOnce(Response.json({ output: { choices: [{ message: { content: [{ image: 'https://example.org/a.png' }] } }] } }));
  expect(await generateGlyphImage(selected.promptSuffix!, '9:16')).toBe('https://example.org/a.png');
  const [url, init] = request.mock.calls[0];
  expect(new URL(url).hostname).toBe('sample-space.cn-beijing.maas.aliyuncs.com');
  expect(request.mock.calls[0][2]).toEqual({ maxRedirects: 0 });
  expect(JSON.parse(init.body)).toEqual({
    model: 'qwen-image-2.0-pro', parameters: { n: 1, size: '1536*2688', prompt_extend: false },
    input: { messages: [{ role: 'user', content: [{ text: selected.promptSuffix }] }] },
  });
});
it('keeps Seedream first and does not displace image references', () => {
  expect(glyphCandidates(true, false)).toEqual(['seedream', 'qwen-image']);
  expect(glyphCandidates(false, true)).toEqual([]);
  expect(glyphCandidates(true, true)).toEqual(['seedream']);
});
it.each(['demo', 'mock', 'missing', 'host'])('blocks %s before transport', async (mode) => {
  if (mode === 'demo') demo.mockReturnValue(true);
  if (mode === 'mock') vi.stubEnv('MOCK_ENGINES', '1');
  if (mode === 'missing') vi.stubEnv('QWEN_IMAGE_API_KEY', '');
  if (mode === 'host') vi.stubEnv('QWEN_IMAGE_WORKSPACE_ID', 'invalid.example/path');
  expect(glyphCandidates(false, false)).toEqual([]);
  await expect(generateGlyphImage('test')).rejects.toThrow('未启用');
  expect(request).not.toHaveBeenCalled();
});
it('does not propagate provider response bodies or invalid image results', async () => {
  request.mockResolvedValueOnce(new Response('private upstream message', { status: 403 }));
  await expect(generateGlyphImage('test')).rejects.toThrow(/^千问图像返回 HTTP 403$/);
  request.mockResolvedValueOnce(Response.json({ output: {} }));
  await expect(generateGlyphImage('test')).rejects.toThrow('未返回可用图片');
});
