import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { preview } from '../scripts/media-preview.mjs';

it('requires an authenticated local port and never accepts an arbitrary address', async () => {
  const request = vi.fn();
  await expect(preview({}, request)).rejects.toThrow(/CRON_SECRET/);
  await expect(preview({ secret: randomUUID(), port: '3000@example.invalid' }, request)).rejects.toThrow(/PORT/);
  expect(request).not.toHaveBeenCalled();
});
it('uses dryRun only, highlights protected directories and excludes raw errors', async () => {
  const secret = randomUUID();
  const row = { removed: 2, skippedReferenced: 3, freedMB: 5 };
  const request = vi.fn(async () => Response.json({
    dryRun: true, referenceLookup: '3 protected', composed: row, exports: row,
    media: { ...row, refused: true }, storage: { ...row, aborted: secret },
  }));
  const rows = await preview({ secret }, request);
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:3000/api/cron/cleanup-media?dryRun=1',
    expect.objectContaining({ headers: { Authorization: 'Bearer ' + secret }, redirect: 'error' }));
  expect(rows.map(r => r.状态)).toEqual(['仅预览', '仅预览', '没有检测到引用，已拒绝', '引用检查未通过']);
  expect(JSON.stringify(rows)).not.toContain(secret);
});
it('requires a dry run acknowledgement', async () => {
  await expect(preview({ secret: randomUUID() }, async () => Response.json({}))).rejects.toThrow(/预览模式/);
});
