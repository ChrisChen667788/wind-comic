import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { API_CONFIG } from '@/lib/config';
import { orderedEditRefs } from '@/lib/image-providers/edit-refs';
import { dispatchImageGenerate, listImageProviders, selectProviders } from '@/lib/image-providers/registry';
import { inspectStoryboardRefs } from '@/lib/storyboard-reference-receipt';
import '@/lib/image-providers/builtins';

const base = API_CONFIG.minimax.baseURL, key = API_CONFIG.minimax.apiKey;
const h3 = listImageProviders().find(p => p.id === 'minimax-h3-edit')!;
const gemini = listImageProviders().find(p => p.id === 'gemini-image')!;
const a = 'data:image/png;base64,QUJD', b = 'data:image/webp;base64,REVG', c = 'https://example.invalid/shot.png';
const input = { prompt: 'Combine image 1 with image 2', referenceImages: [b, a, b], cref: a, sref: b };
const transport = vi.fn<typeof fetch>();

beforeEach(() => {
  API_CONFIG.minimax.baseURL = 'https://api.minimax.io';
  API_CONFIG.minimax.apiKey = 'fixture';
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('GEMINI_IMAGE_ENABLED', '1');
  vi.stubEnv('GEMINI_API_KEY', 'fixture');
  vi.stubEnv('MINIMAX_IMAGE_MODEL', 'MiniMax-H3-Image');
  vi.stubEnv('MINIMAX_H3_IMAGE_EDIT', '1');
  vi.stubEnv('PLUGIN_CHAIN_MODE', 'primary');
  vi.stubGlobal('fetch', transport.mockReset());
});
afterEach(() => {
  API_CONFIG.minimax.baseURL = base;
  API_CONFIG.minimax.apiKey = key;
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

it('gates the billed edit separately, excludes unverified hosts and keeps text-only and single-subject providers separate', () => {
  vi.stubEnv('MINIMAX_H3_IMAGE_EDIT', '0');
  expect(h3.available()).toBe(false);
  vi.stubEnv('MINIMAX_H3_IMAGE_EDIT', '1');
  expect(h3.available()).toBe(true);
  expect(selectProviders({ refCount: 0 })).not.toContain(h3);
  for (const count of [1, 2, 8]) expect(selectProviders({ refCount: count, inlineRefs: true })).toContain(h3);
  expect(selectProviders({ refCount: 9 })).not.toContain(h3);
  const ids = selectProviders({ refCount: 2 }).map(p => p.id);
  expect(ids).not.toContain('minimax-h3');
  expect(ids).not.toContain('minimax-multi');
  API_CONFIG.minimax.baseURL = 'https://example.invalid';
  expect(h3.available()).toBe(false);
});

it.each(['https://api.minimax.io','https://api.minimax.cn'])('preserves mixed reference order for %s edits', async origin => {
  API_CONFIG.minimax.baseURL = origin;
  transport.mockResolvedValue(Response.json({ data: [{ url: c }], request_id: 'ack' }));
  const result = await dispatchImageGenerate({ ...input, sref: c, aspectRatio: '2.35:1' },
    { refCount: 3, inlineRefs: true, refsRequired: true, prefer: h3.id });
  expect(result.result).toMatchObject({ provider: h3.id, upstreamId: 'ack', imageUrl: c });
  expect(transport).toHaveBeenCalledTimes(1);
  const [url, init] = transport.mock.calls[0];
  expect(url).toBe(origin + '/v1/images/edits');
  expect(JSON.parse(String(init?.body))).toEqual({ prompt: input.prompt, model: 'MiniMax-H3-Image',
    n: 1, aspect_ratio: '47:20', response_format: 'url', images: [b, a, c].map(image_url => ({ image_url })) });
});

it('uses the same order for Gemini even when roles duplicate the explicit inputs', async () => {
  transport.mockResolvedValue(Response.json({ candidates: [{ content: { parts: [{ inlineData: { data: 'QUJD' } }] } }] }));
  await gemini.generate(input);
  const parts = JSON.parse(String(transport.mock.calls[0][1]?.body)).contents[0].parts;
  expect(parts.slice(0, 2)).toEqual([{ inlineData: { mimeType: 'image/webp', data: 'REVG' } },
    { inlineData: { mimeType: 'image/png', data: 'QUJD' } }]);
  expect(parts[2].text).toContain(input.prompt);
});

it('does not submit shortened or empty edits and gives alternatives without disclosing a path', async () => {
  for (const ref of ['/local/private', 'data:image/svg+xml;base64,QUJD', 'data:image/png;base64,', 'data:image/png;base64,?bad', 'httpjunk']) {
    const refs = { referenceImages: [a, ref] };
    expect(() => orderedEditRefs(refs, 3)).toThrow('PNG');
    expect(selectProviders({ refCount: 2 }, refs)).not.toContain(h3);
    await expect(h3.generate({ prompt: 'edit', ...refs })).rejects.toThrow('PNG');
    await expect(gemini.generate({ prompt: 'edit', ...refs })).rejects.toThrow('PNG');
  }
  await expect(h3.generate({ prompt: 'edit' })).rejects.toThrow('1 至 8');
  await expect(h3.generate({ ...input, prompt: ' ' })).rejects.toThrow('32,000');
  const many = Array.from({ length: 9 }, (_, i) => c + '?i=' + i);
  await expect(h3.generate({ ...input, referenceImages: many })).rejects.toThrow('8 张');
  expect(transport).not.toHaveBeenCalled();
});

it('blocks a masked upstream error without retrying or including the remote body', async () => {
  transport.mockResolvedValue(Response.json({ error: { message: 'private body' } }, { status: 400 }));
  await expect(h3.generate(input)).rejects.toThrow(/^MiniMax H3 图片编辑未成功 \(HTTP 400\)，请先核对上游记录和参考图。$/);
  expect(transport).toHaveBeenCalledTimes(1);
});

it('shows the same read-only format choices as the dispatcher and keeps addresses private', async () => {
  const opts = { projectId: 'test', shotNumber: 1 };
  const inspect = async () => (await inspectStoryboardRefs({ referenceImages: [c, c + '?other'] }, opts)).receipt;
  const first = await inspect();
  expect(first.orderedEdits).toEqual(['gemini', 'h3']);
  expect(JSON.stringify(first)).not.toContain('example.invalid');
  vi.stubEnv('MINIMAX_H3_IMAGE_EDIT', '0');
  const second = await inspect();
  expect(second.orderedEdits).toEqual(['gemini']);
  expect(second.revision).not.toBe(first.revision);
  vi.stubEnv('MOCK_ENGINES', '1');
  expect((await inspect()).orderedEdits).toBeUndefined();
  expect(transport).not.toHaveBeenCalled();
});

it('abandons Gemini conversion before generation if one image in the middle is missing', async () => {
  const guard = await import('@/lib/ssrf-guard');
  const read = vi.spyOn(guard, 'safeFetch').mockResolvedValue(new Response(null, { status: 404 }));
  await expect(gemini.generate({ prompt: 'edit', referenceImages: [a, c, b] })).rejects.toThrow('第 2 张');
  expect(read).toHaveBeenCalledTimes(1);
  expect(transport).not.toHaveBeenCalled();
});

it('refuses an oversized Gemini response before consuming its reference body', async () => {
  const guard = await import('@/lib/ssrf-guard');
  const image = new Response(Uint8Array.of(1, 2, 3), {
    headers: { 'content-type': 'image/png', 'content-length': String(12 * 1024 * 1024 + 1) },
  });
  const read = vi.spyOn(guard, 'safeFetch').mockResolvedValue(image);
  try {
    await expect(gemini.generate({ prompt: 'edit', referenceImages: [a, c] })).rejects.toThrow('第 2 张');
    expect(image.bodyUsed).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  } finally { read.mockRestore(); }
});

it('keeps upstream image edits and signed addresses out of Gemini failure details', async () => {
  transport.mockResolvedValueOnce(new Response('private-fixture-echo', { status: 429 }));
  await expect(gemini.generate(input)).rejects.toThrow(/^gemini-image 429$/);
  expect(transport).toHaveBeenCalledOnce();
  expect(transport.mock.calls[0][1]?.redirect).toBe('error');
});

it('prevents a redirected H3 edit from forwarding reference contents', async () => {
  transport.mockResolvedValueOnce(Response.json({ data: [{ url: c }] }));
  await h3.generate(input);
  expect(transport.mock.calls[0][1]?.redirect).toBe('error');
});

it('caps the aggregate Gemini request even when both embedded images individually fit', async () => {
  const block = 'A'.repeat(10 * 1024 * 1024);
  const prefix = 'data:image/png;base64,';
  await expect(gemini.generate({ prompt: 'edit', referenceImages: [prefix + block, prefix + block + 'BBBB'] }))
    .rejects.toThrow('20 MiB');
  expect(transport).not.toHaveBeenCalled();
});

it('does not relay transport failures containing private reference links', async () => {
  for (const provider of [gemini, h3]) {
    transport.mockRejectedValueOnce(Error('private-fixture-echo'));
    await expect(provider.generate(input)).rejects.toThrow(/请求未确认，请先核对上游记录。$/);
  }
  expect(transport).toHaveBeenCalledTimes(2);
});
