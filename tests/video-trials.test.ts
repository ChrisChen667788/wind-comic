import { expect, it } from 'vitest';
import { trialReport, type TrialReceipt } from '@/lib/video-trials';
import { trialReceipts } from '@/lib/repos/video-trials-repo';
import { submitVideoOnce } from '@/lib/repos/video-submission-repo';
import { db, now } from '@/lib/db';
import { randomUUID } from 'node:crypto';

const data = {
  videoPriority: 'primary',
  shotCapabilities: {
    '5s': {
      first: ['MiniMax', 'Veo', 'private-operator'],
      subject: ['MiniMax'],
      last: ['Veo'],
      subjectLast: [],
    },
  },
  videoOrder: ['private-route'],
  shotRevisions: { key: 'private-token' },
};
const receipt: TrialReceipt = {
  at: '2026-12-20T00:00:00Z',
  provider: 'MiniMax',
  shot: 917,
  elapsedMs: 12000,
  complete: true,
  cost: { source: 'receipt', cny: 1.25 },
};
it('exports only public labels and synthetic inputs without evidence or an implicit ranking', () => {
  const report = trialReport(data, [receipt], []);
  expect(report.checklist).toHaveLength(3);
  expect(report.basis).toBe('contract-only');
  expect(report.measured).toEqual([]);
  expect(JSON.stringify(report)).not.toMatch(/private-|917|2026|rank|winner/i);
  expect(
    trialReport({ ...data, videoPriority: 'demo' }, [receipt], [{ index: 0, usable: true, task: 'first' }])
      .measured,
  ).toEqual([]);
});
it('counts each matching task once and separates failed, unpriced, estimated and billed samples', () => {
  const items: TrialReceipt[] = [
    receipt,
    { ...receipt, complete: false, elapsedMs: 8000, cost: { source: 'unknown', cny: null } },
    {
      ...receipt,
      provider: 'Veo',
      elapsedMs: 3500,
      cost: { source: 'estimate', cny: 0.5, basis: 'provider' },
    },
  ];
  const report = trialReport(data, items, [
    { index: 0, task: 'last', usable: false },
    { index: 0, task: 'first', usable: true },
    { index: 0, task: 'first', usable: false },
    { index: 1, task: 'subject', usable: true },
    { index: 2, task: 'last', usable: false },
  ]);
  expect(report.measured).toHaveLength(2);
  expect(report.measured[0]).toMatchObject({
    provider: 'MiniMax',
    attempts: 2,
    usable: 1,
    meanMs: 10000,
    cost: { receipt: { cny: 1.25 }, estimate: { cny: null }, unknown: 1 },
  });
  expect(report.measured[1]).toMatchObject({
    provider: 'Veo',
    attempts: 1,
    usable: 0,
    meanMs: 3500,
    cost: { estimate: { cny: 0.5 } },
  });
  expect(JSON.stringify(report)).not.toMatch(/private-|2026|917/);
});
it('limits receipt evidence to the current owner, completed public tasks and unique upstream identifiers', async () => {
  const user = randomUUID(),
    projectId = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'fixture','owner','member',?)",
  ).run(user, user + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'private-title','active',?,?)",
  ).run(projectId, user, now(), now());
  for (const [idx, provider] of ['veo', 'veo', 'private-operator', 'minimax-video'].entries()) {
    await submitVideoOnce({ projectId, run: randomUUID(), shot: idx + 1 }, provider, 0, async () => ({
      provider,
      videoUrl: 'https://example.invalid/result',
      upstreamId: idx === 3 ? undefined : 'private-remote',
    }));
  }
  db.prepare(
    "UPDATE project_video_submissions SET submitted_at='2026-12-13T01:00:00Z', updated_at='2026-12-13T01:00:01Z' WHERE project_id=?",
  ).run(projectId);
  expect(await trialReceipts(randomUUID())).toEqual([]);
  const rows = await trialReceipts(user);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    provider: 'Veo',
    elapsedMs: 1000,
    complete: true,
    cost: { source: 'unknown', cny: null },
  });
  expect(JSON.stringify(rows)).not.toMatch(/private-|example|https?/);
  expect(JSON.stringify(rows)).not.toContain(projectId);
});

it('compares the same task across providers without merging a different task into it', () => {
  const report = trialReport(data, [
    receipt,
    { ...receipt, elapsedMs: 5000, complete: false, cost: { source: 'unknown', cny: null } },
    { ...receipt, elapsedMs: 14000, provider: 'Veo', cost: { source: 'estimate', basis: 'provider', cny: 2 } },
    { ...receipt, elapsedMs: 4000, cost: { source: 'receipt', cny: 0 } },
  ], [
    { index: 0, task: 'first', usable: true },
    { index: 1, task: 'subject', usable: true },
    { index: 2, task: 'first', usable: false },
    { index: 3, task: 'first', usable: false },
    { index: 0, task: 'subject', usable: true },
  ]);
  expect(report.measured[0].cases[0]).toMatchObject({
    task: 'first', count: 2,
    metrics: { attempts: 2, usable: 1, meanMs: 8000, cost: { receipt: { count: 2, cny: 1.25 }, unknown: 0 } },
  });
  expect(report.measured[0].cases[1]).toMatchObject({
    task: 'subject', count: 1,
    metrics: { attempts: 1, usable: 0, meanMs: 5000, cost: { receipt: { cny: null }, unknown: 1 } },
  });
  expect(report.measured[1].cases[0]).toMatchObject({
    task: 'first', count: 1,
    metrics: { attempts: 1, usable: 0, meanMs: 14000, cost: { estimate: { cny: 2 }, receipt: { count: 0 } } },
  });
  expect(JSON.stringify(report)).not.toMatch(/private-|2026|917|rank|winner/i);
});

it('keeps missing task samples distinct from an observed zero charge or zero useful shots', () => {
  const item: TrialReceipt = { ...receipt, cost: { source: 'receipt', cny: 0 } };
  const [group] = trialReport(data, [item], [{ index: 0, task: 'first', usable: false }]).measured;
  expect(group.cases[1]).toEqual({ task: 'subject', count: 0, metrics: null });
  expect(group.cases[0].metrics).toMatchObject({ usable: 0, cost: { receipt: { cny: 0 } } });
});
