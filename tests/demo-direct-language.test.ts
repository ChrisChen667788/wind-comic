import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { callLLMWithFallback } from '@/lib/llm-client';
import { extractCharacterTraits, traitsFromFace } from '@/lib/character-traits';
import { extractCharacterDna } from '@/lib/character-dna';
import { scoreFinalVideo } from '@/lib/editor-score';
import { scoreCameoImage } from '@/lib/cameo-vision';
import { auditShotStyle } from '@/lib/style-audit';
import { scoreShotStyle } from '@/lib/shot-quality-gate';
import { auditShotVsScript } from '@/lib/vision-audit';
import { GET } from '@/app/api/test-llm/route';
import { POST } from '@/app/api/polish-script/route';

const outbound = vi.hoisted(() => vi.fn(() => { throw new Error('forbidden outbound'); }));
vi.mock('openai', () => ({ default: class { constructor() { outbound(); } } }));
vi.mock('@/lib/config', () => ({ API_CONFIG: { openai: { apiKey: 'fixture-present' } } }));
vi.mock('@/lib/paid-endpoint-guard', () => ({ guardPaidEndpoint: async () => ({ ok: true, userId: 'demo' }) }));
beforeEach(() => { vi.stubEnv('MOCK_ENGINES', '1'); vi.stubGlobal('fetch', outbound); });
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  expect(outbound).not.toHaveBeenCalled();
});

it('skips language retries, debug prompts and polishing with credentials configured', async () => {
  expect(await callLLMWithFallback({ system: 'role', user: 'input' })).toMatchObject({ ok: false, attemptsTried: [] });
  expect((await GET(new NextRequest('http://localhost/api/test-llm'))).status).toBe(404);
  expect((await POST(new NextRequest('http://localhost/api/polish-script', { method: 'POST', body: '{"script":"abc"}' }))).status).toBe(403);
  expect(await extractCharacterTraits('Script', ['Example'])).toBeNull();
});
it('skips remote vision and local media sampling before loading an image for external scoring', async () => {
  const image = 'https://example.invalid/image.png';
  expect(await Promise.all([
    traitsFromFace(image), extractCharacterDna('test', image), scoreCameoImage(image),
    auditShotStyle(image, image), scoreShotStyle(image), auditShotVsScript(image, { shotNumber: 1 }),
    scoreFinalVideo('https://example.invalid/preview.mp4'),
  ])).toEqual([null, null, null, null, null, null, null]);
});
