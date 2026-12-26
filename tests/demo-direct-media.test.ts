import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MinimaxService } from '@/services/minimax.service';
import { KlingService } from '@/services/kling.service';
import { VeoService } from '@/services/veo.service';
import { SeedanceArkService } from '@/services/seedance-ark.service';
import { FalFluxService } from '@/services/fal-flux.service';
import { TTSService } from '@/services/tts.service';
import { cloneVoice, hasVoiceClone } from '@/services/voice-clone.service';
import { submitTripo, queryTripo } from '@/services/tripo.service';
import { generateOpenRouterImage } from '@/lib/image-providers/openrouter-image';
import { requireLiveEngine } from '@/lib/engine-access';

const network = vi.fn(async (): Promise<never> => { throw Error('network call'); });
beforeEach(() => {
  vi.stubEnv('MOCK_ENGINES', '1');
  for (const k of ['MINIMAX_API_KEY', 'KELING_API_KEY', 'VEO_API_KEY', 'SEEDANCE_ARK_API_KEY', 'TRIPO_API_KEY', 'OPENROUTER_API_KEY']) {
    vi.stubEnv(k, 'fixture-only');
  }
  vi.stubGlobal('fetch', network);
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  expect(network).not.toHaveBeenCalled();
});

it('prevents direct generation, 4K and voice sample upload even when service instances exist', async () => {
  const mini = new MinimaxService();
  const kling = new KlingService();
  const calls = [
    () => mini.generateMusic('example'),
    () => mini.generateSpeech('example'),
    () => mini.generateImage('example'),
    () => mini.generateVideo('', 'example'),
    () => kling.regenerateShotAt4K('https://example.invalid/frame', 'example'),
    () => new SeedanceArkService().generateVideo('example'),
    () => new VeoService().generateExtended('', 'example', 16),
    () => new FalFluxService().generateImage('example'),
    () => new TTSService().generateVoiceover('example'),
    () => cloneVoice({ sampleUrl: 'https://example.invalid/sample', voiceId: 'actor' }),
  ];
  for (const call of calls) await expect(call()).rejects.toThrow(/MOCK_ENGINES/);
  expect(hasVoiceClone()).toBe(false);
  expect(await generateOpenRouterImage('x')).toBe('');
});
it('prevents lookups for real Tripo jobs while allowing local placeholders', async () => {
  const job = await submitTripo('white', 'example');
  expect(await queryTripo(job)).toMatchObject({ status: 'success', credits: 0 });
  await expect(queryTripo('real-job')).rejects.toThrow(/MOCK_ENGINES/);
});
it('keeps live engines available in normal mode', () => {
  vi.stubEnv('MOCK_ENGINES', '0');
  expect(() => requireLiveEngine()).not.toThrow();
});
