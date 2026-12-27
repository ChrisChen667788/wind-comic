import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import DiffPanel from '@/components/polish/DiffPanel';
import { acceptChanges, diffLines, reviewFits } from '@/lib/text-diff';
import { isPrimaryScript } from '@/lib/script-asset';
import { scriptAssetRevision } from '@/lib/polish-revision';
import { PATCH } from '@/app/api/projects/[id]/route';
import { GET } from '@/app/api/assets/route';
import { signToken } from '@/app/api/auth/lib';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { nanoid } from 'nanoid';
import { createAsset, updateAssetDataInProject } from '@/lib/repos/asset-repo';
afterEach(cleanup);

it('accepts two replacements around an identical repeated line by position', () => {
  const original = '旧一\r\n等我。\r\n旧二\r\n等我。\r\n旧三\r\n';
  const rewrite = '新一\n等我。\n新二\n等我。\n新三\n';
  const result = acceptChanges(diffLines(original, rewrite), new Set([0, 4]), original);
  expect(result).toBe('新一\r\n等我。\r\n旧二\r\n等我。\r\n新三\r\n');
});
it.each([
  ['甲\n乙\n丙', '甲\n丙\n丁'],
  ['', '全新'],
  ['整段', ''],
  ['旧\n\n新', '新\n\n旧'],
  ['甲\n乙\n甲', '甲\n甲\n乙\n丙'],
])('round trips unselected and fully selected rows %#', (a, b) => {
  const rows = diffLines(a, b);
  expect(acceptChanges(rows, new Set(), a)).toBe(a);
  expect(acceptChanges(rows, new Set(rows.map((_, i) => i)), a)).toBe(b);
});
it('selects additions independently of deletions, leaving all unchecked rows unchanged', () => {
  const a = '开场\n保留\n结尾',
    b = '保留\n结尾\n新句';
  const rows = diffLines(a, b);
  expect(acceptChanges(rows, new Set([rows.findIndex((r) => r.kind === 'add')]), a)).toBe(a + '\n新句');
  expect(acceptChanges(rows, new Set([rows.findIndex((r) => r.kind === 'del')]), a)).toBe('保留\n结尾');
});
it('does not allocate a quadratic table for pasted line floods', () => {
  const text = '\n'.repeat(12000);
  expect(reviewFits(text, text)).toBe(false);
  render(<DiffPanel before={text} after={text} />);
  expect(screen.getByRole('alert')).toHaveTextContent('分段');
});
it('requires a second step to accept and blocks accidental empty text', () => {
  const apply = vi.fn();
  function Wrapper({ after }: { after: string }) {
    const [selected, select] = useState(new Set<number>());
    return <DiffPanel before={'一\n二\n三'} after={after} review={{ selected, select, apply }} />;
  }
  const view = render(<Wrapper after={'甲\n乙\n丙'} />);
  fireEvent.click(screen.getByLabelText(/第 1 行/));
  fireEvent.click(screen.getByLabelText(/第 3 行/));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('仅采用所选改动'));
  expect(apply).toHaveBeenCalledWith('甲\n二\n丙');
  fireEvent.click(screen.getByText('取消选择'));
  view.rerender(<Wrapper after="" />);
  fireEvent.click(screen.getByText('全选改动'));
  expect(screen.getByText('仅采用所选改动')).toBeDisabled();
});
it('saves a selective version through the real project API, reopens on SQLite, and rejects stale writes', async () => {
  const u = nanoid(),
    other = nanoid(),
    id = nanoid();
  for (const name of [u, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
    ).run(name, name + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'review','active',?,?)",
  ).run(id, u, now(), now());
  const shots = [{ shotNumber: 1, dialogue: 'Original text' }];
  const history = Array.from({ length: 10 }, (_, i) => ({ polished: 'Previous ' + i }));
  const asset = await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots, polishHistory: history },
  });
  const headers = (user: string) =>
    user ? { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) } : new Headers();
  const read = async () =>
    (
      await (
        await GET(
          new NextRequest('http://localhost/api/assets?projectId=' + id + '&type=script', {
            headers: headers(u),
          }),
        )
      ).json()
    ).find((row: { name: string }) => isPrimaryScript(row.name));
  const ctx = { params: Promise.resolve({ id }) };
  const base = await read();
  expect(base.readerId).toBe(u);
  const polished = acceptChanges(diffLines('一\n二\n三', '甲\n乙\n丙'), new Set([0, 2]), '一\n二\n三');
  const patch = (user: string, polishRevision: string, body = polished, assetId = asset.id) =>
    PATCH(
      new Request('http://localhost/', {
        method: 'PATCH',
        headers: headers(user),
        body: JSON.stringify({
          assetId,
          polishRevision,
          polishEntry: { polished: body },
          data: { shots: [] },
        }),
      }),
      ctx,
    );
  expect((await patch('', base.scriptRevision)).status).toBe(401);
  expect((await patch(other, base.scriptRevision)).status).toBe(403);
  expect((await patch(u, base.scriptRevision, '   ')).status).toBe(400);
  expect((await patch(u, base.scriptRevision, 'A'.repeat(32001))).status).toBe(400);
  for (const name of ['script-original', 'script-en']) {
    const copy = await createAsset({ projectId: id, type: 'script', name, data: { shots } });
    expect((await patch(u, scriptAssetRevision(JSON.stringify({ shots })), polished, copy.id)).status).toBe(409);
  }
  const saved = await patch(u, base.scriptRevision);
  expect(saved.status).toBe(200);
  const fresh = await read();
  expect(fresh.scriptRevision).toBe((await saved.json()).scriptRevision);
  expect(fresh.scriptRevision).toBe(scriptAssetRevision(JSON.stringify(fresh.data)));
  expect(fresh.data.shots).toEqual(shots);
  expect(fresh.data.latestPolish.polished).toBe('甲\n二\n丙');
  expect(fresh.data.polishHistory).toEqual([{ polished }, ...history.slice(0, 9)]);
  expect((await patch(u, base.scriptRevision)).status).toBe(409);
  expect(await updateAssetDataInProject(asset.id, id, {}, JSON.stringify(base.data))).toBe(false);
  expect(await read()).toEqual(fresh);
});
