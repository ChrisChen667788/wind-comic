import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { deferred } from './fixtures/deferred';
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { POST as stream } from '@/app/api/u2v/stream/route';
import { POST as sync } from '@/app/api/u2v/route';
import { POST as firstLast } from '@/app/api/u2v-flf/route';

const fx = vi.hoisted(() => ({
  signedIn: true, mini: vi.fn(), kling: vi.fn(), vidu: vi.fn(),
}));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => fx.signedIn ? { sub: 'video-owner' } : null }));
vi.mock('@/lib/config', () => ({
  API_CONFIG: { minimax: { apiKey: 'fixture' }, keling: { apiKey: 'fixture' }, vidu: { apiKey: 'fixture' } },
}));
vi.mock('@/services/minimax.service', () => ({ MinimaxService: class { generateVideo = fx.mini; } }));
vi.mock('@/services/kling.service', () => ({ KlingService: class { generateVideo = fx.kling; } }));
vi.mock('@/services/vidu.service', () => ({ ViduService: class { generateVideo = fx.vidu; } }));

const req = (duration: number) => new NextRequest('http://localhost/api/u2v', {
  method: 'POST', body: JSON.stringify({ duration, imageUrl: 'https://example.invalid/photo', prompt: 'wave gently' }),
});
const holds = () => db.prepare("SELECT amount_cny FROM budget_holds WHERE user_id = 'video-owner'").all();
const ledger = () => db.prepare("SELECT engine,duration_sec,cost_cny,metadata FROM cost_log WHERE user_id = 'video-owner'").all();
beforeEach(() => {
  vi.stubEnv('MOCK_ENGINES', '');
  vi.stubEnv('PLAN_GATE_DISABLED', '');
  fx.signedIn = true;
  fx.mini.mockReset().mockResolvedValue('https://example.invalid/result');
  fx.kling.mockReset().mockRejectedValue(new Error('private provider detail'));
  fx.vidu.mockReset().mockRejectedValue(new Error('private provider detail'));
  db.prepare(`INSERT INTO users(id,email,password_hash,name,role,created_at,subscription_tier,budget_cap_cny)
    VALUES ('video-owner','video-owner@example.invalid','x','test','creator',?,'pro',5)`).run(new Date().toISOString());
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.prepare("DELETE FROM cost_log WHERE user_id='video-owner'").run();
  db.prepare("DELETE FROM budget_holds WHERE user_id='video-owner'").run();
  db.prepare("DELETE FROM users WHERE id='video-owner'").run();
});

it('requires authentication before processing first/last frames', async () => {
  fx.signedIn = false;
  expect((await firstLast(req(5))).status).toBe(401);
  expect(holds()).toEqual([]);
});
it('uses the same plan and duration budget in both transports', async () => {
  for (const handler of [stream, sync]) {
    db.prepare("UPDATE users SET subscription_tier='free',budget_cap_cny=5 WHERE id='video-owner'").run();
    expect((await (await handler(req(10))).json()).error).toBe('plan_required');
    db.prepare("UPDATE users SET subscription_tier='pro',budget_cap_cny=3.5 WHERE id='video-owner'").run();
    expect((await (await handler(req(10))).json()).code).toBe('budget_exceeded');
    expect(holds()).toEqual([]);
  }
  expect(fx.kling).not.toHaveBeenCalled();
  expect(ledger()).toEqual([]);
});
it.each(['sync','stream'])('accounts once for a six-second fallback in %s', async mode => {
  const res = await (mode === 'sync' ? sync : stream)(req(15));
  expect(await res.text()).toContain('"duration":6');
  expect(ledger()).toEqual([{
    engine: 'video-minimax', duration_sec: 6, cost_cny: 0.9,
    metadata: JSON.stringify({ source: mode === 'sync' ? 'u2v' : 'u2v-stream', estimated: true, requestedDurationSec: 15 }),
  }]);
  expect(holds()).toEqual([]);
});
it('keeps the reservation while disconnected and records the completed video', async () => {
  const task = deferred<string>();
  fx.mini.mockReturnValueOnce(task.promise);
  const response = await stream(req(5));
  await response.body!.cancel();
  expect(holds()).toHaveLength(1);
  db.prepare("UPDATE users SET budget_cap_cny=2 WHERE id='video-owner'").run();
  expect((await sync(req(5))).status).toBe(402);
  task.resolve('https://example.invalid/result');
  await vi.waitFor(() => expect(holds()).toEqual([]));
  expect(ledger()).toHaveLength(1);
  expect(fx.mini).toHaveBeenCalledTimes(1);
});
it('hides upstream details on failure and releases capacity without an entry', async () => {
  fx.mini.mockRejectedValue(new Error('private provider detail'));
  for (const handler of [stream, sync]) {
    expect(await (await handler(req(5))).text()).not.toContain('private provider detail');
    expect(holds()).toEqual([]);
  }
  expect(ledger()).toEqual([]);
});
