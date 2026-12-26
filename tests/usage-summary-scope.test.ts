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
