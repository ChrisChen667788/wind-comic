import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StoryboardRegenModal } from '@/components/project/storyboard-regen-modal';
import { inspectStoryboardRefs } from '@/lib/storyboard-reference-receipt';
import { storyboardCrefs } from '@/lib/character-refs';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('counts extra cast, unreadable images, duplicate roles and truncation when layout is included', async () => {
  vi.stubEnv('MOCK_ENGINES', '1');
  const names = ['阿季', '小安', '小曼', '大林'];
  const urls = names.map((_, i) => 'https://example.invalid/c' + i);
  const style = 'https://example.invalid/style';
  const upload = 'https://example.invalid/upload';
  const sketch = 'https://example.invalid/sketch';
  const cast = { designed: new Map(names.map((n, i) => [n, urls[i]])) };
  const refs = storyboardCrefs(names, cast);
  const { receipt } = await inspectStoryboardRefs(
    {
      cref: refs.cref,
      sref: upload,
      referenceImages: [upload, style, refs.cref!, ...refs.extras, style, '/api/serve-file?key=missing'],
    },
    { projectId: 'p', shotNumber: 3, cast, names, uploaded: upload, style, sketchLock: true, sketch },
  );
  expect(receipt).toMatchObject({
    mode: 'demo',
    characters: 3,
    unique: 5,
    inline: 0,
    remote: 5,
    upload: 1,
    style: 1,
    missing: 1,
    missingCast: 0,
    overLimit: 1,
    layout: 'separate',
    layoutDropped: 2,
  });
  expect(JSON.stringify(receipt)).not.toMatch(/https|invalid|serve-file|阿季/);
});

const mount = () =>
  render(
    <StoryboardRegenModal
      projectId="p"
      shotNumber={3}
      currentPrompt="夜空里有很多的流星"
      onCancel={() => {}}
      onComplete={() => {}}
    />,
  );
const summary = {
  revision: 'x'.repeat(43),
  textFallback: false,
  mode: 'fallback',
  unique: 1,
  inline: 1,
  remote: 0,
  characters: 1,
  style: 0,
  upload: 0,
  missing: 0,
  missingCast: 0,
  overLimit: 0,
  layout: 'off',
  layoutDropped: 0,
};
it('waits for review, retries failed reads, handles 409 and never automatically sends a generation', async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_: string, opts: RequestInit) => {
      const body = JSON.parse(String(opts.body));
      bodies.push(body);
      if (bodies.length === 1) return new Response('fail', { status: 503 });
      if (body.previewReferences) return Response.json(summary);
      return new Response('stale', { status: 409 });
    }),
  );
  mount();
  const roll = screen.getByText('重生这一镜') as HTMLButtonElement;
  expect(roll.disabled).toBe(true);
  fireEvent.click(await screen.findByText('重新核对'));
  await screen.findByText(/没有可用插件/);
  expect(bodies.every((b) => b.previewReferences && !b.customPrompt)).toBe(true);
  fireEvent.click(roll);
  await screen.findByText(/参考图可用情况已变/);
  await waitFor(() => expect(bodies.length).toBe(4));
  expect(bodies.filter((b) => !b.previewReferences)).toEqual([
    expect.objectContaining({ referenceReview: summary }),
  ]);
});

it('discards a late result after toggling cast', async () => {
  let resolve!: (r: Response) => void;
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (++calls === 1)
        return new Promise<Response>((r) => {
          resolve = r;
        });
      return Response.json({ ...summary, unique: 0, inline: 0, characters: 0 });
    }),
  );
  mount();
  await waitFor(() => expect(calls).toBe(1));
  fireEvent.click(screen.getByText(/使用本镜出场角色/));
  await screen.findByText(/参考图去重后 0/);
  resolve(Response.json(summary));
  await new Promise((r) => setTimeout(r, 30));
  expect(screen.getByText(/参考图去重后 0/)).toBeTruthy();
});

it('previews text fallback and invalidates changes to private plugin order', async () => {
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('PLUGIN_CHAIN_MODE', 'primary');
  vi.stubEnv('IMAGE_PROVIDERS_DIR', '');
  await import('@/lib/image-providers/builtins');
  const { clearImageProviders, registerImageProvider, listImageProviders, dispatchImageGenerate } =
    await import('@/lib/image-providers/registry');
  const prior = listImageProviders();
  const generate = vi.fn(async () => ({
    imageUrl: 'https://example.invalid/fixture',
    provider: 'hidden-alias',
  }));
  const plugin = {
    name: 'private',
    maxRefImages: 0,
    supportsRefs: false,
    priority: 1,
    available: () => true,
    generate,
  };
  const scope = { projectId: 'local-project', shotNumber: 4 };
  const style = 'https://example.invalid/sample';
  try {
    clearImageProviders();
    registerImageProvider({ ...plugin, id: 'private-text' });
    const { receipt } = await inspectStoryboardRefs({ sref: style }, scope);
    expect(receipt).toMatchObject({ mode: 'fallback', textFallback: true, unique: 1 });
    expect((await inspectStoryboardRefs({ cref: style }, scope)).receipt.textFallback).toBe(false);
    expect(generate).not.toHaveBeenCalled();
    const result = await dispatchImageGenerate(
      { prompt: 'fixture', sref: style },
      { refCount: 1, inlineRefs: false },
    );
    expect(result.result?.refsIgnored).toBe(true);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ sref: undefined, referenceImages: [] }));
    async function order(a: string, b: string) {
      clearImageProviders();
      for (const [i, id] of [a, b].entries())
        registerImageProvider({ ...plugin, id, priority: i, maxRefImages: 1, supportsRefs: true });
      return (await inspectStoryboardRefs({ sref: style }, scope)).receipt;
    }
    const first = await order('private-a', 'private-b');
    const other = await order('private-b', 'private-a');
    expect(first.mode).toBe('plugin');
    expect(first.revision).not.toEqual(other.revision);
    expect(JSON.stringify(first)).not.toMatch(/example|private|local-project/);
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    clearImageProviders();
    for (const provider of prior) registerImageProvider(provider);
  }
});

it('will not submit with an incomplete review', async () => {
  const count = vi.fn(async () => Response.json({ ...summary, revision: undefined }));
  vi.stubGlobal('fetch', count);
  mount();
  await screen.findByText('重新核对');
  const roll = screen.getByText('重生这一镜') as HTMLButtonElement;
  expect(roll.disabled).toBe(true);
  fireEvent.click(roll);
  expect(count).toHaveBeenCalledTimes(1);
});
