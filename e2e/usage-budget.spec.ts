import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { openDemoDb } from './helpers/demo-db';

test('budget editor preserves limits and separates reserved funds from settled costs', async ({ page, request, baseURL }) => {
  test.skip(process.env.E2E_ISOLATED_USAGE !== '1', 'Uses a dedicated local test database and a disposable signing secret');
  if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname) || !process.env.JWT_SECRET) {
    throw new Error('Local test server required');
  }
  const { db } = await openDemoDb(request);
  const id = randomUUID();
  const user = { id, email: id + '@example.invalid', name: '预算验收', role: 'member', locale: 'zh-CN' };
  try {
    db.prepare(`INSERT INTO users(id,email,name,password_hash,role,locale,created_at,budget_cap_cny,budget_hard_cap_cny)
      VALUES (?,?,?,'x',?,?,?,5,9)`).run(id, user.email, user.name, user.role, user.locale, new Date().toISOString());
    db.prepare('INSERT INTO budget_holds VALUES (?,?,2,?)').run(id, id, new Date(Date.now() + 300000).toISOString());
    const auth = jwt.sign({ sub: id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '5m' });
    await page.context().addCookies([{ name: 'qfmj-session', value: auth, url: baseURL }]);
    await page.addInitScript(([value, data]) => {
      localStorage.setItem('qfmj-token', value);
      localStorage.setItem('qfmj-user', data);
    }, [auth, JSON.stringify(user)]);
    await page.goto('/dashboard/usage');
    const fields = page.getByRole('spinbutton');
    const save = page.locator('form').filter({ has: fields.first() }).getByRole('button');
    await expect(fields.first()).toHaveValue('5', { timeout: 30000 });
    await expect(fields.last()).toHaveValue('9');
    await expect(page.getByRole('status').filter({ hasText: '¥2.00' })).toContainText('¥7.00');
    await fields.first().fill('12');
    await save.click();
    await expect(page.locator('form [role=alert]')).toBeVisible();
    await fields.last().fill('15.50');
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: '¥2.00' })).toContainText('¥13.50');
    await page.reload();
    await expect(fields.first()).toHaveValue('12');
    await expect(fields.last()).toHaveValue('15.5');
    await fields.first().fill('10.25');
    await save.click();
    await expect.poll(() => db.prepare('SELECT budget_cap_cny, budget_hard_cap_cny FROM users WHERE id=?').get(id))
      .toEqual({ budget_cap_cny: 10.25, budget_hard_cap_cny: 15.5 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  } finally {
    db.prepare('DELETE FROM budget_holds WHERE user_id=?').run(id);
    db.prepare('DELETE FROM users WHERE id=?').run(id);
    db.close();
  }
});
