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
