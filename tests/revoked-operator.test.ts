import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as inviteList, POST as inviteCreate } from '@/app/api/invite-codes/route';
import { GET as usage, POST as acknowledge } from '@/app/api/admin/api-usage/route';
import { GET as stats } from '@/app/api/admin/plugin-stats/route';
import { GET as applicants } from '@/app/api/waitlist/route';
import { GET as costs } from '@/app/api/usage/summary/route';

const account = vi.hoisted(() => vi.fn());
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'past-admin', role: 'admin' }) }));
vi.mock('@/lib/repos/user-repo', () => ({ findUserById: account }));
it.each(['member', null])('rejects a stale admin session after grant changes to %s', async role => {
  account.mockResolvedValue(role && { role });
  for (const read of [inviteList, usage, stats, applicants, costs]) {
    expect((await read(new NextRequest('http://localhost/?userId=other'))).status).toBe(403);
  }
  for (const write of [inviteCreate, acknowledge]) {
    expect((await write(new NextRequest('http://localhost/', { method: 'POST' }))).status).toBe(403);
  }
});
