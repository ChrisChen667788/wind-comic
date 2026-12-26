import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/usage/budget/route';
import { db } from '@/lib/db';

const user = 'budget-editor';
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'budget-editor' }) }));
const update = (body: unknown) => POST(new Request('http://localhost/api/usage/budget', {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
}));
const read = async () => (await GET(new Request('http://localhost/api/usage/budget'))).json();

beforeEach(() => {
  db.prepare(`INSERT INTO users(id,email,password_hash,name,role,budget_cap_cny,budget_hard_cap_cny,created_at)
    VALUES (?, 'budget-editor@example.invalid','x','fixture','member',6,9,?)`).run(user, new Date().toISOString());
});
afterEach(() => db.prepare('DELETE FROM users WHERE id=?').run(user));

it('supports independent edits without losing the other limit', async () => {
  expect(await (await update({capCny:'6.52'})).json()).toEqual({capCny:6.52,hardCapCny:9});
  expect(await (await update({hardCapCny:10})).json()).toEqual({capCny:6.52,hardCapCny:10});
  expect(await (await update({capCny:null})).json()).toEqual({capCny:5,hardCapCny:10});
  expect(await (await update({hardCapCny:null})).json()).toEqual({capCny:5,hardCapCny:null});
});
it.each(['{', '{}','{"capCny":true}', '{"capCny":-1}', '{"hardCapCny":"oops"}','{"capCny":0.005}',
  '{"capCny":10}', '{"hardCapCny":4}'])('rejects invalid or conflicting changes %s without resetting either limit', async body => {
  expect((await update(body)).status).toBe(400);
  expect(await read()).toEqual({capCny:6, hardCapCny:9});
});
it('preserves both concurrent updates', async () => {
  const result = await Promise.all([update({ capCny: 8 }), update({ hardCapCny: 12 })]);
  expect(result.map(r=>r.status)).toEqual([200,200]);
  expect(await read()).toEqual({capCny:8,hardCapCny:12});
});
