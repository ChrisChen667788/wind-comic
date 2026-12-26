import { afterEach, expect, it, vi } from 'vitest';
import { getUserById, signToken } from '@/app/api/auth/lib';
import { GET } from '@/app/api/auth/me/route';
import * as drivers from '@/lib/db-driver';

afterEach(() => vi.restoreAllMocks());
it('刷新会话从当前驱动读取账号，只返回公开资料及套餐', async () => {
  const get = vi.fn().mockResolvedValue({ id:'driver-only', name:'demo', role:'user',
    password_hash:'hidden', subscription_tier:'pro', subscription_status:'active' });
  vi.spyOn(drivers,'getDbDriver').mockReturnValue({dialect:'postgres',get} as unknown as drivers.DbDriver);
  const token = signToken({id:'driver-only',role:'user'});
  const req = new Request('http://localhost/api/auth/me',{headers:{authorization:'Bearer '+token}});
  const res = await GET(req);
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data).toMatchObject({id:'driver-only',subscriptionTier:'pro',subscriptionStatus:'active'});
  expect(data).not.toHaveProperty('password_hash');
  expect(get).toHaveBeenCalledWith(expect.stringContaining('WHERE id = ?'), ['driver-only']);
  get.mockResolvedValue(null);
  expect(await getUserById('driver-only')).toBeNull();
  expect((await GET(req)).status).toBe(404);
});
