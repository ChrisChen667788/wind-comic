import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LOCALES } from '@/lib/i18n';
import { checkEpisodeOrder } from '@/lib/series-continuity';
import { seriesCopy, seriesMessages } from '@/components/series/messages';
import { checkpointLabel, referenceMessage, seriesError } from '@/components/series/feedback';
import { EpisodeBoundaries } from '@/components/series/EpisodeBoundaries';
import { SeriesPilot } from '@/components/series/SeriesPilot';
import { SeriesBatch } from '@/components/series/SeriesBatch';
import { SeriesRecovery } from '@/components/series/SeriesRecovery';
import { SeriesFacts } from '@/components/series/SeriesFacts';
import { SeriesContinuity } from '@/components/series/SeriesContinuity';
import { RecapReview } from '@/components/series/RecapReview';
import { SeriesLooks } from '@/components/series/SeriesLooks';

const rows = [
  { id: 'a', episode_number: 1, title: '冬の駅', status: 'failed' },
  { id: 'b', episode_number: 2, title: '夜行列车', status: 'draft' },
];
const offer = { revision: 'r', parallel: 2, queue: false, unitCents: 135 };
const auth = () => ({});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('has non-empty translations with identical argument names in every column', () => {
  const slots = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
  for (const [key, values] of Object.entries(seriesMessages)) {
    expect(values, key).toHaveLength(LOCALES.length);
    for (const value of values) {
      expect(value.trim(), key).not.toEqual('');
      expect(slots(value), key).toEqual(slots(values[0]));
    }
    for (const index of [2, 4, 5]) expect(values[index], key).not.toMatch(/\p{Script=Han}/u);
  }
});

it.each(LOCALES)('keeps pilot approval and the selected batch budget independent of UI text in %s', locale => {
  localStorage.setItem('qfmj-locale', locale);
  const ui = seriesCopy(locale);
  const review = vi.fn(), start = vi.fn();
  const { container } = render(<>
    <SeriesPilot pilot={{ project: 'a', phase: 'review', attempt: 'p', cut: 'cut', url: '/preview.mp4' }}
      trial={null} episodes={rows} start={vi.fn()} review={review} busy={false} />
    <SeriesBatch rows={rows} offer={offer} force={false} busy={false} start={start} close={vi.fn()} />
    <SeriesContinuity seriesId="s" auth={auth} />
    <SeriesFacts seriesId="s" auth={auth} numbers={[1,2]} />
    <RecapReview seriesId="s" auth={auth} />
    <SeriesLooks seriesId="s" auth={auth} />
  </>);
  for (const key of ['continuity', 'facts', 'recap', 'looks'] as const)
    expect(screen.getByText(ui(key))).toBeInTheDocument();
  const approve = screen.getByRole('button', { name: ui('approve') });
  expect(approve).toBeDisabled();
  fireEvent.playing(container.querySelector('video')!);
  fireEvent.click(approve);
  expect(review).toHaveBeenCalledWith('approve');
  expect(start).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(ui('limit')), { target: { value: locale === 'ru' ? '1,35' : '1.35' } });
  expect(screen.getByText(ui('defer'))).toBeVisible();
  expect(screen.getByLabelText(ui('select', { n: 1 }))).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: ui('confirmGenerate') }));
  expect(start).toHaveBeenCalledWith({ ids: ['a','b'], parallel: 1, revision: 'r', limitCents: 135 });
});

it('changes the language of an open split preview without rewriting or uploading the script', () => {
  localStorage.setItem('qfmj-locale', 'zh-CN');
  const apply = vi.fn(), fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<EpisodeBoundaries disabled={false} filled={false} apply={apply} />);
  const text = '林海：再见。\nMia: See you.';
  fireEvent.change(screen.getByLabelText('分集原稿'), {target: {value: text}});
  localStorage.setItem('qfmj-locale', 'en');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'qfmj-locale' })); });
  expect(screen.getByLabelText('Source script')).toHaveValue(text);
  fireEvent.click(screen.getByText('Fill episode outlines'));
  expect(apply).toHaveBeenCalledWith(text.split('\n').map(premise => ({ title: '', premise })));
  expect(fetch).not.toHaveBeenCalled();
});

it('localizes recovery checkpoints without changing the single-episode request', async () => {
  localStorage.setItem('qfmj-locale','ru');
  const resume = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    project: 'a', stage: '分镜规划', queueStage: '分镜图', saved: '计划 / 剧本 / 角色×2 / 场景×1',
    rendered: 1, shots: 2, pending: false, canResume: true,
  })));
  render(<SeriesRecovery seriesId="s" auth={auth} offer={offer} rows={rows} held={false} busy={false} resume={resume} />);
  fireEvent.change(screen.getByRole('combobox'), { target: {value: 'a'} });
  const resumeOne = await screen.findByRole('button', {name: 'Возобновить серию 1'});
  expect(screen.getByRole('status')).toHaveTextContent('Персонажи×2');
  expect(screen.getByRole('status')).not.toHaveTextContent(/\p{Script=Han}/u);
  fireEvent.click(resumeOne);
  expect(resume).toHaveBeenCalledWith({ ids: ['a'], recover: 'a', parallel: 1, revision: 'r', limitCents: 135 });
});

it('preserves character names and provider diagnostics while translating known server messages', () => {
  const ui = seriesCopy('en');
  const name = '雨宮 $& {day}';
  const [issue] = checkEpisodeOrder([{
    project: 'a', number: 1, reviewed: false, stale: false, position: 0, unreadable: false,
    people: [], scenes: [], pictures: [], shots: [{number: 2, people: [name], location: '', lookSources: []}],
  }]);
  expect(referenceMessage(ui, issue)).toContain(name);
  expect(referenceMessage(ui, issue)).toContain('No matching character asset');
  expect(checkpointLabel(ui,'分镜图×4 / 成片')).toEqual('Storyboard frames×4 / Final video');
  expect(seriesError(ui,{error:'资料已变化，请重新读取后再保存。'},'')).toEqual(ui('changedData'));
  expect(seriesError(ui,{error:'provider-x expired'},'')).toEqual('provider-x expired');
});

it('keeps fact identifiers and unsaved input stable when a receipt changes language', async () => {
  localStorage.setItem('qfmj-locale', 'en');
  const request = vi.fn(async () => Response.json({ revision: 2, facts: [] }));
  vi.stubGlobal('fetch', request);
  render(<SeriesFacts auth={auth} seriesId="s" numbers={[1,2]} />);
  fireEvent.click(screen.getByText('Series fact sheet'));
  await screen.findByText('Latest entries loaded.');
  const id = screen.getByLabelText('Stable ID');
  fireEvent.change(id, {target: {value: '姐姐'}});
  expect(screen.getByRole('option', {name: 'Relationships'})).toHaveValue('人物关系');
  localStorage.setItem('qfmj-locale', 'ko');
  act(() => { window.dispatchEvent(new StorageEvent('storage', {key: 'qfmj-locale'})); });
  expect(screen.getByRole('status')).toHaveTextContent('최신 정보를 불러왔습니다.');
  expect(screen.getByLabelText('고정 식별자')).toHaveValue('姐姐');
  expect(screen.getByRole('option', {name: '인물 관계'})).toHaveValue('人物关系');
  expect(request).toHaveBeenCalledTimes(1);
});

it('keeps CNY budget details in the rejection message', () => {
  const ui = seriesCopy('en');
  const result = seriesError(ui, {
    code: 'budget_exceeded',
    guard: {spentCny: 15, pendingCostCny: 7.5, hardCapCny: 20},
  }, '');
  for (const amount of [15, 7.5, 20]) expect(result).toContain('CNY ' + amount);
});
