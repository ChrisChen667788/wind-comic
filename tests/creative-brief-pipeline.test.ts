import { it, expect, vi, afterEach } from 'vitest';
import type { CreatePipelineInput } from '@/lib/create-pipeline';
import type { NextRequest } from 'next/server';
import { POST } from '@/app/api/create-stream/route';
const capture = vi.hoisted(() => ({ run: vi.fn(), budget: vi.fn(async () => ({ allow: true })) }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'brief-owner' }) }));
vi.mock('@/lib/budget-enforce', () => ({ assertBudget: capture.budget }));
vi.mock('@/lib/create-pipeline', () => ({ runCreatePipeline: capture.run, activeOrchestrators: new Map() }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
const idea = 'A weary traveller returns home to find the old station transformed into a library.';
function post(creativeBrief: unknown) {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  vi.stubEnv('MOCK_ENGINES', '1');
  return POST(
    new Request('http://localhost/api/create-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idea, creativeBrief, duration: '5s' }),
    }) as NextRequest,
  );
}
it('rejects leaked fields before budget or model work', async () => {
  const r = await post({ kind: 'ad', fields: { location: 'other client' } });
  expect(r.status).toBe(400);
  expect(capture.budget).not.toHaveBeenCalled();
  expect(capture.run).not.toHaveBeenCalled();
});
it('passes validated notes separately and does not confuse total length with shot length', async () => {
  const brief = {
    kind: 'travel',
    fields: { seconds: '45', location: '旧城南站', reconstruction: '只复原月台' },
  };
  const r = await post(brief);
  expect(r.status).toBe(200);
  await r.text();
  expect(capture.run).toHaveBeenCalledTimes(1);
  const input = capture.run.mock.calls[0][0] as CreatePipelineInput;
  expect(input.requirements).toMatchObject({ creativeBrief: brief, defaultShotSeconds: 5 });
  expect(input.requirements?.minSeconds).toBeUndefined();
  expect(input.idea).not.toMatch(/旧城南站|简报/);
});

async function sendScript(idea: string, scriptIntent: unknown) {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  vi.stubEnv('MOCK_ENGINES', '1');
  return POST(
    new Request('http://localhost/api/create-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idea, scriptIntent, duration: '5s' }),
    }) as NextRequest,
  );
}
it('skips idea expansion for a short locked script and hands the exact original to the job', async () => {
  const idea = '甲：你去哪？\n乙：我回家。';
  const r = await sendScript(idea, 'split');
  expect(r.status).toBe(200);
  await r.text();
  expect(capture.run.mock.calls[0][0]).toMatchObject({ idea, scriptIntent: 'split' });
});
it.each([
  ['甲：说了又说。\n我没有说话人。', 'split'],
  ['甲：这个编号不能原样保留 ' + '1'.repeat(16), 'preserve'],
  ['分镜输入必须拒绝任意对象。', {}],
  ['不能继承原型字段的模式名。', 'constructor'],
])('rejects invalid or redacted original before running a job %#', async (idea, mode) => {
  const r = await sendScript(String(idea), mode);
  expect(r.status).toBe(400);
  expect(capture.run).not.toHaveBeenCalled();
});

it('charges the request estimate for known shots before creating the job, without invoking a model', async () => {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  vi.stubEnv('MOCK_ENGINES', '0');
  const { estimatePipelineCostCny } = await import('@/lib/budget-estimate');
  const idea = '甲：等一下。\n△ 风吹过站牌。\n乙：好。';
  const r = await POST(
    new Request('http://localhost/api/create-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idea, scriptIntent: 'split', duration: '5s', videoProvider: 'minimax' }),
    }) as NextRequest,
  );
  expect(r.status).toBe(200);
  await r.text();
  expect(capture.budget).toHaveBeenCalledWith(
    expect.objectContaining({
      pendingCostCny: estimatePipelineCostCny({ shotCount: 3, secondsPerShot: 5, videoProvider: 'minimax' }),
    }),
  );
});
