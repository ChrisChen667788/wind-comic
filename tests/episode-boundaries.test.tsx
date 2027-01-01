import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { fireEvent, cleanup, screen, render } from '@testing-library/react';
import { episodeLines, divideEpisodes, defaultBoundaries } from '@/lib/episode-boundaries';
import { EpisodeBoundaries } from '@/components/series/EpisodeBoundaries';
import { signToken } from '@/app/api/auth/lib';
import { POST } from '@/app/api/series/route';
import { db, now } from '@/lib/db';
import { nanoid } from 'nanoid';
const text = '场景：车站\r\n林海：等等。\n\n△ 列车离站\r阿南：等等。\n林海：等等。\n甲：안녕';
const input = () => screen.getByLabelText('分集原稿');
const accept = () => screen.getByRole('button', { name: '填入各集梗概' });
beforeEach(() => localStorage.setItem('qfmj-locale', 'zh-CN'));
afterEach(() => {
  localStorage.removeItem('qfmj-locale');
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('retains each occurrence and its line position even with mixed line endings', () => {
  const rows = episodeLines(text);
  expect(rows.map((r) => r.line)).toEqual([1, 2, 4, 5, 6, 7]);
  expect(rows.filter((r) => r.spoken)).toHaveLength(4);
  expect(rows[0].ticks).toBe(0);
  expect(rows[2].ticks).toBe(200);
  expect(rows[5].ticks).toBeGreaterThan(25);
  for (let i = 1; i < rows.length - 1; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const result = divideEpisodes(rows, [i, j]);
      expect(result.map((x) => x.premise).join('\n')).toBe(rows.map((x) => x.text).join('\n'));
      expect(result.reduce((sum, x) => sum + x.duration, 0)).toBe(rows.reduce((sum, x) => sum + x.ticks, 0));
      expect(result.map((x) => x.end - x.start)).toEqual([i, j - i, rows.length - j]);
    }
});
it.each([[0], [2, 2], [3, 1], [1.4], [6], [10], [NaN]])(
  'rejects empty episodes and invalid cuts %#',
  (...cuts) => {
    expect(() => divideEpisodes(episodeLines(text), cuts)).toThrow();
  },
);
it('can make one or fifty episodes and never silently truncates', () => {
  expect(defaultBoundaries(1, 1)).toEqual([]);
  expect(defaultBoundaries(50, 50)).toHaveLength(49);
  for (const size of [0, 1.5, 51, NaN]) expect(() => defaultBoundaries(100, size)).toThrow();
  expect(() => episodeLines('字'.repeat(32001))).toThrow();
});
it('edits the neighboring pair only and asks before replacing an existing draft', () => {
  const apply = vi.fn(),
    remote = vi.fn();
  vi.stubGlobal('fetch', remote);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  render(<EpisodeBoundaries disabled={false} filled apply={apply} />);
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.change(screen.getByLabelText('目标集数'), { target: { value: '3' } });
  const range = screen.getByRole('slider', { name: '第 1 集结束段' }) as HTMLInputElement;
  expect(range.value).toBe('2');
  fireEvent.change(range, { target: { value: '3' } });
  expect((screen.getByRole('slider', { name: '第 2 集结束段' }) as HTMLInputElement).value).toBe('4');
  fireEvent.click(accept());
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(accept());
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(apply.mock.calls[0][0].map((e: { premise: string }) => e.premise)).toEqual([
    '场景：车站\n林海：等等。\n△ 列车离站',
    '阿南：等等。',
    '林海：等等。\n甲：안녕',
  ]);
  fireEvent.click(screen.getByText('恢复均分'));
  expect(range.value).toBe('2');
  expect(screen.getByRole('status').textContent).toContain('保留上次');
  expect(remote).not.toHaveBeenCalled();
});
it('prevents an unreviewed apply while another action is pending or the source becomes invalid', () => {
  render(<EpisodeBoundaries disabled filled={false} apply={vi.fn()} />);
  fireEvent.change(input(), { target: { value: text } });
  expect((accept() as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input(), { target: { value: '一段' } });
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByText('填入各集梗概')).toBeNull();
});
it('passes the reviewed segments through the authenticated series route to project descriptions', async () => {
  const uid = nanoid();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
  ).run(uid, uid + '@example.invalid', now());
  const episodes = divideEpisodes(episodeLines(text), [3, 4]).map(({ premise }) => ({ premise }));
  const r = await POST(
    new Request('http://localhost/api/series', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + signToken({ id: uid, role: 'user' }) },
      body: JSON.stringify({ seriesTitle: '校对', episodes }),
    }),
  );
  expect(r.status).toBe(200);
  const result = await r.json();
  expect(result.autoSplit).toBe(false);
  expect(
    db
      .prepare('SELECT description FROM projects WHERE user_id=? AND series_id=? ORDER BY episode_number')
      .all(uid, result.seriesId),
  ).toEqual(episodes.map(({ premise }) => ({ description: premise })));
});
