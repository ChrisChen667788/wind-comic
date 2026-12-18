/**
 * 演示模式(MOCK_ENGINES=1)一个真引擎都不碰:配乐和口型同步原来是漏网的两步。
 * 修前:同时配了真实的 MiniMax(或可灵 / Sync.so / ElevenLabs)密钥时,演示里的配乐和对口型照样去调真接口、真扣费。
 * 每条都带对照组(关掉演示模式,同样的密钥会真去请求),证明不是「本来就不会调」的假绿。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEYS = ['MOCK_ENGINES', 'MINIMAX_API_KEY', 'KELING_API_KEY', 'SYNCSO_API_KEY', 'ELEVENLABS_API_KEY', 'MUSIC_SELFHOST_URL', 'LIPSYNC_PROVIDER', 'LIPSYNC_DISABLED'] as const;
let saved: Record<string, string | undefined> = {};
let calls: string[] = [];
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  process.env.MINIMAX_API_KEY = 'real-looking-minimax-key';
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { calls.push(String(url)); return new Response('{"base_resp":{"status_code":1004,"status_msg":"stubbed"}}', { status: 500 }); }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

describe('配乐', () => {
  it('**演示模式:给本地假音轨,一个外部请求都不发**(时长按要的给,最长 30 秒)', async () => {
    process.env.MOCK_ENGINES = '1';
    await import('@/lib/music-providers-builtin');
    const { generateMusic } = await import('@/lib/music-providers');
    const r = await generateMusic({ prompt: '雨夜钢琴', durationSec: 75 });
    expect(r.provider).toBe('mock-music');
    expect(r.url).toMatch(/\/api\/mock-assets\/voice\/[0-9a-f]{8}\.wav\?d=30$/);
    expect((await generateMusic({ prompt: '雨夜钢琴', durationSec: 12 })).url).toMatch(/\?d=12$/);
    expect(calls).toEqual([]);
  });
  it('对照:关掉演示模式,同样的密钥会真去请求 MiniMax', async () => {
    await import('@/lib/music-providers-builtin');
    const { generateMusic } = await import('@/lib/music-providers');
    await generateMusic({ prompt: '雨夜钢琴', durationSec: 30 }).catch(() => {});
    expect(calls.some((u) => /minimax/i.test(u))).toBe(true);
  });
});

describe('口型同步', () => {
  it('**演示模式:报「不可用」、保持原片,一个外部请求都不发**(配了 MiniMax / 可灵 / Sync.so 也一样)', async () => {
    process.env.MOCK_ENGINES = '1';
    process.env.KELING_API_KEY = 'k'; process.env.SYNCSO_API_KEY = 's';
    const { LipSyncService } = await import('@/services/lipsync.service');
    const svc = new LipSyncService();
    expect(svc.isAvailable()).toBe(false);
    const r = await svc.syncMouthToAudio('http://localhost:3100/api/mock-assets/clip/0000abcd.mp4?d=2', 'http://localhost:3100/api/mock-assets/voice/0000abcd.wav?d=2');
    expect(r).toMatchObject({ applied: false, videoUrl: 'http://localhost:3100/api/mock-assets/clip/0000abcd.mp4?d=2' });
    expect(r.warning).toMatch(/演示模式/);
    expect(calls).toEqual([]);
  });
  it('对照:关掉演示模式,只配 MiniMax 也会真去对口型', async () => {
    const { LipSyncService } = await import('@/services/lipsync.service');
    const svc = new LipSyncService();
    expect(svc.isAvailable()).toBe(true);
    await svc.syncMouthToAudio('https://cdn.example/v.mp4', 'https://cdn.example/a.mp3').catch(() => {});
    expect(calls.length).toBeGreaterThan(0);
  });
});
