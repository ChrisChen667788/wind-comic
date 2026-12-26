import { beforeAll, afterEach, afterAll, expect } from 'vitest';
import { db } from '@/lib/db';

/** Route tests must exercise real SQLite transactions and verify early returns release estimates. */
export function setupPaidUser() {
  beforeAll(() => {
    db.prepare("INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES ('test-user','video@example.invalid','test','x','creator',?)")
      .run(new Date().toISOString());
  });
  afterEach(() => {
    expect(db.prepare("SELECT id FROM budget_holds WHERE user_id = 'test-user'").all()).toEqual([]);
    db.prepare("DELETE FROM cost_log WHERE user_id = 'test-user'").run();
  });
  afterAll(() => {
    db.prepare("DELETE FROM users WHERE id = 'test-user'").run();
  });
}
