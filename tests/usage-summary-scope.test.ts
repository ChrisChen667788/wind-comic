import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { GET } from '@/app/api/usage/summary/route';

const session = vi.hoisted(() => ({ sub: 'usage-test-user', role: 'member' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => session }));
vi.mock('@/lib/operator-access', () => ({ operatorAccess: async () => 200 }));
vi.mock('@/lib/api-usage-tracker', () => ({ listActiveQuotaAlerts: async () => [{ provider: 'internal' }] }));
const read = async (search = '') => (await GET(new Request('http://localhost/api/usage/summary?' + search))).json();
const id = 'usage-test-user';
beforeEach(() => {
  session.role = 'member';
  db.prepare("INSERT INTO users (id,email,password_hash,name,role,budget_cap_cny,created_at) VALUES (?,?, 'x','fixture','member',5,?)")
    .run(id, 'usage-test@example.invalid', new Date().toISOString());
});
afterEach(() => {
  for (const table of ['cost_log', 'api_usage_events', 'budget_holds']) {
    db.prepare(`DELETE FROM ${table} WHERE user_id IN (?,?)`).run(id, 'usage-other');
  }
  db.prepare('DELETE FROM users WHERE id=?').run(id);
});
it('scopes failures to the report and keeps system alerts on the administrator overview', async () => {
  for (const [user, project, provider] of [[id,'a','one'],[id,'b','two'],['usage-other','a','third']]) {
    db.prepare("INSERT INTO api_usage_events(id,provider,success,user_id,project_id,created_at) VALUES (?,?,0,?,?,?)")
      .run('fixture-' + provider, provider, user, project, new Date(Date.now() - 5000).toISOString());
  }
  const mine = await read('userId=usage-other&projectId=a');
  expect(mine.activeAlerts).toEqual([]);
  expect(mine.failuresByProvider).toEqual([{ provider: 'one', failed: 1 }]);
  session.role = 'admin';
  const other = await read('userId=usage-other');
  expect(other.activeAlerts).toEqual([]);
  expect(other.failuresByProvider).toEqual([{ provider: 'third', failed: 1 }]);
  expect((await read()).activeAlerts).toHaveLength(1);
  expect((await read()).failuresByProvider).toHaveLength(3);
});

it('includes all 5,001 charges, excludes future dates and keeps the monthly account total across projects', async () => {
  const add = db.prepare(`INSERT INTO cost_log(id,user_id,project_id,engine,resolution,duration_sec,cost_cny,created_at)
    VALUES (?, ?, ?, 'video', '', 2, ?, ?)`);
  const now = new Date();
  db.transaction(() => {
    for (let i = 0; i < 5001; i++) add.run('fixture-' + i, id, 'a', 0.01, now.toISOString());
    add.run('fixture-other', id, 'b', 12, now.toISOString());
    add.run('fixture-next', id, 'a', 75, new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString());
  })();
  const report = await read('projectId=a');
  expect(report.cost.totals).toEqual({ count: 5001, costCny: 50.01 });
  expect(report.cost.byEngine).toEqual([{ engine: 'video', durationSecTotal: 10002, count: 5001, costCny: 50.01 }]);
  expect(report.cost.byProject).toEqual([{ projectId: 'a', count: 5001, costCny: 50.01 }]);
  expect(report.budget.spentCny).toBe(62.01);
});

it('separates live reservations from settled costs and the site total from the administrator budget', async () => {
  const insert = db.prepare('INSERT INTO budget_holds VALUES (?,?,?,?)');
  const future = new Date(Date.now() + 60000).toISOString();
  insert.run('held', id, 1.75, future);
  insert.run('expired', id, 4.2, new Date(0).toISOString());
  insert.run('other', 'usage-other', 4.2, future);
  expect(await read()).toMatchObject({
    reservedCny: 1.75, availableCny: 3.25, quota: { usedCny: 0 }, budget: { spentCny: 0 },
  });
  session.role = 'admin';
  const all = await read();
  expect(all).toMatchObject({ scope: 'admin:all', reservedCny: 0, availableCny: null, budget: { capCny: null } });
  expect(all.quota).toBeUndefined();
  expect(await read('scope=self&userId=usage-other')).toMatchObject({ scope: 'self', reservedCny: 1.75, availableCny: 3.25 });
});

it('keeps estimates, actuals and confirmed reuse separate across users, projects and time windows', async () => {
  const insert=db.prepare('INSERT INTO stage_model_credit_events(job_id,user_id,channel,basis,credits,created_at) VALUES (?,?,?,?,?,?)');
  const now=new Date(Date.now()-1000).toISOString();
  try {
    insert.run('one',id,'api','reported',9,now);
    insert.run('two',id,'studio','estimated',25,now);
    insert.run('three',id,'studio','reported',15,now);
    insert.run('four',id,'studio','reused',0,now);
    insert.run('five','usage-other','studio','reported',98,now);
    insert.run('six',id,'api','estimated',50,new Date(Date.now()-12*86400000).toISOString());
    insert.run('seven',id,'api','reported',90,new Date(Date.now()+86400000).toISOString());
    const mine=await read('days=7&userId=usage-other');
    expect(mine.modelCredits).toEqual({
      api:{reported:9, estimated:0, reused:0},studio:{reported:15,estimated:25,reused:1},
    });
    expect(mine.budget.spentCny).toBe(0);
    expect((await read('projectId=some-project')).modelCredits).toBeUndefined();
    expect((await read()).modelCredits.api.estimated).toBe(50);
    session.role='admin';
    expect((await read()).modelCredits.studio.reported).toBe(113);
    expect((await read('scope=self')).modelCredits.studio.reported).toBe(15);
    expect((await read('userId=usage-other')).modelCredits.studio.reported).toBe(98);
    expect((await read('userId=empty')).modelCredits).toBeUndefined();
  } finally {
    db.prepare('DELETE FROM stage_model_credit_events WHERE user_id IN (?,?)').run(id,'usage-other');
  }
});
