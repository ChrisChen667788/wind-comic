import bcrypt from 'bcryptjs';
import { getDbDriver } from './db-driver';

// 固定 ID 标识由本服务创建的演示用户，避免轮换同名注册用户的密码。
const id = 'wind-comic-pg-demo';
const email = 'demo@qfmanju.ai';

export async function seedPgDemo(driver = getDbDriver()) {
  const password = process.env.DEMO_PASSWORD;
  if (driver.dialect !== 'postgres' || !password || process.env.SEED_DEMO_USER === '0') return;
  const demo = await driver.get<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = ? AND email = ?', [id, email],
  );
  if (demo) {
    if (!await bcrypt.compare(password, demo.password_hash)) {
      await driver.run('UPDATE users SET password_hash = ? WHERE id = ? AND email = ? AND password_hash = ?',
        [await bcrypt.hash(password, 10), id, email, demo.password_hash]);
    }
    return;
  }
  if (await driver.get('SELECT 1 FROM users LIMIT 1')) return;
  await driver.run(
    `INSERT INTO users (id, email, password_hash, name, role, locale, created_at)
     SELECT ?, ?, ?, ?, 'member', 'zh', ? WHERE NOT EXISTS (SELECT 1 FROM users)
     ON CONFLICT DO NOTHING`,
    [id, email, await bcrypt.hash(password, 10), '青枫漫剧 Demo', new Date().toISOString()],
  );
}
