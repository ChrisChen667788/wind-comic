import { afterEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/runtime/readiness/route';
afterEach(() => vi.unstubAllEnvs());

it.each([['1','primary','demo'],['0','off','legacy'],['0','shadow','legacy'],['0','','seedance-ark']])('视频优先级 mock=%s mode=%s',async (mock,mode,expected) => {
  vi.stubEnv('MOCK_ENGINES',mock);
  vi.stubEnv('PLUGIN_CHAIN_MODE',mode);
  vi.stubEnv('SEEDANCE_ARK_API_KEY','fake-value-not-for-output');
  const payload = await (await GET()).json();
  expect(payload.videoPriority).toBe(expected);
  if (expected === 'seedance-ark') expect(payload.videoOrder[0]).toBe('Seedance（方舟）');
  else expect(payload.videoOrder).toEqual([]);
  expect(JSON.stringify(payload)).not.toContain('fake-value-not-for-output');
});
