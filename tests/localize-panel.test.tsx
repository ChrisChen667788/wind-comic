// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FilmVersionsPanel } from '@/components/project/film-versions-panel';
import { localizeMessages } from '@/components/project/localize-messages';
import type { FilmVersion } from '@/lib/film-version';
import { LOCALES } from '@/lib/i18n';

const draft: FilmVersion = {
  id: 'saved-en', title: 'Rain', language: 'en', status: 'draft', stale: false,
  createdAt: '2026-07-06T12:00:00Z', updatedAt: '2026-07-06T12:00:00Z',
  lines: [{ shotNumber: 3, source: '要下雨了。', text: 'It will rain.' }],
};
const ready: FilmVersion = { ...draft, status: 'ready', voiceover: 1, finalVideoUrl: '/api/serve-file?path=film.mp4' };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const request = vi.fn<typeof fetch>();
const postBodies = () => request.mock.calls.flatMap(([, init]) => init?.method === 'POST' ? [JSON.parse(String(init.body))] : []);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const show = (versions: FilmVersion[] = []) => {
  request.mockResolvedValueOnce(json({ versions }));
  return render(<FilmVersionsPanel projectId="p/1" />);
};

beforeEach(() => {
  localStorage.setItem('qfmj-locale', 'en');
  vi.stubGlobal('fetch', request);
});
afterEach(() => { request.mockReset(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('Localized film delivery', () => {
  it('translates once, reviews side by side and dubs the saved version only after confirmation', async () => {
    show();
    await screen.findByText(localizeMessages.en.empty);
    expect(request.mock.calls[0][0]).toBe('/api/projects/p%2F1/film-versions');
    const languages = screen.getByRole('combobox') as HTMLSelectElement;
    expect([...languages.options].map((o) => o.value)).toEqual(['en', 'ja', 'ko', 'es', 'fr', 'ru', 'de', 'pt']);
    request.mockResolvedValueOnce(json({ ok: true, version: draft, applied: false }));
    click('Translate script');
    expect(await screen.findByText('It will rain.')).toHaveAttribute('lang', 'en');
    expect(screen.getByText('要下雨了。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and dub' })).toBeDisabled();
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.change(languages, { target: { value: 'ja' } });
    fireEvent.click(screen.getByRole('checkbox'));
    let finish!: (value: Response) => void;
    request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    click('Confirm and dub');
    expect(screen.getByRole('status')).toHaveTextContent('Dubbing and rendering');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: 'Confirm and dub' })).toBeDisabled();
    finish(json({ ok: true, version: ready, applied: true }));
    expect(await screen.findByRole('link', { name: 'Download film' })).toHaveAttribute('href', ready.finalVideoUrl);
    expect(screen.getByLabelText('Play film')).toHaveAttribute('src', ready.finalVideoUrl);
    expect(postBodies()).toEqual([{ language: 'en', apply: false }, { language: 'en', apply: true, versionId: 'saved-en' }]);
  });

  it('keeps the reviewed version available on partial failure and retries without translating again', async () => {
    show([draft]);
    fireEvent.click(await screen.findByRole('checkbox'));
    request.mockResolvedValueOnce(json({ ok: false, code: 'DUBBING_FAILED', message: 'raw error',
      version: { ...draft, status: 'failed', failedShots: [3], error: 'DUBBING_FAILED' } }, 502));
    click('Confirm and dub');
    expect(await screen.findByRole('alert')).toHaveTextContent(localizeMessages.en.errors.DUBBING_FAILED);
    expect(screen.getByText('Failed shots · 3')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    request.mockResolvedValueOnce(json({ ok: true, version: { ...ready, musicDropped: true }, applied: true }));
    click('Retry with this translation');
    await screen.findByRole('link');
    expect(screen.getByText(localizeMessages.en.music)).toBeInTheDocument();
    expect(postBodies()).toEqual(Array(2).fill({ language: 'en', apply: true, versionId: 'saved-en' }));
  });

  it.each([
    { voiceover: 0 }, { finalVideoUrl: '' }, { finalVideoUrl: 'javascript:alert(1)' },
    { failedShots: [3] }, { status: 'draft' }, { id: 'wrong-version' }, { language: 'ja' },
  ])('does not mistake a 200 response for success with %j', async (override) => {
    show([draft]);
    fireEvent.click(await screen.findByRole('checkbox'));
    request.mockResolvedValueOnce(json({ ok: true, applied: true, version: { ...ready, ...override } }));
    click('Confirm and dub');
    expect(await screen.findByRole('alert')).toHaveTextContent(localizeMessages.en.errors.OUTPUT_MISSING);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByLabelText('Play film')).toBeNull();
    expect(screen.getByRole('status')).not.toHaveTextContent('Film ready');
  });

  it('only lets stale versions play when already rendered and never carries approvals across drafts', async () => {
    show([draft, { ...draft, id: 'outdated', stale: true }, { ...ready, id: 'old', stale: true, language: 'ja' }]);
    fireEvent.click(await screen.findByRole('checkbox'));
    click(/^V2 · English · Awaiting review/);
    expect(screen.getByRole('alert')).toHaveTextContent(localizeMessages.en.errors.STALE_SOURCE);
    expect(screen.queryByRole('checkbox')).toBeNull();
    click(/^V1 · 日本語 · Film ready/);
    expect(screen.getByRole('link')).toHaveAttribute('download', 'ja-old.mp4');
    fireEvent.error(screen.getByLabelText('Play film'));
    expect(screen.getByRole('alert')).toHaveTextContent(localizeMessages.en.playback);
    click(/^V3 · English · Awaiting review/);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.queryByRole('link')).toBeNull();
    expect(postBodies()).toEqual([]);
  });

  it('refreshes a running job and never auto-starts another paid request', async () => {
    show([{ ...draft, status: 'rendering' }]);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Dubbing and rendering'));
    expect(screen.queryByRole('checkbox')).toBeNull();
    request.mockResolvedValueOnce(json({ versions: [ready] }));
    click('Refresh');
    await screen.findByRole('link');
    expect(postBodies()).toEqual([]);
  });

  it('distinguishes a failed load from an empty list and lets the user recover', async () => {
    request.mockRejectedValueOnce(new TypeError('offline'));
    render(<FilmVersionsPanel projectId="p" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(localizeMessages.en.errors.LOAD_FAILED);
    expect(screen.queryByText(localizeMessages.en.empty)).toBeNull();
    request.mockResolvedValueOnce(json({ versions: [draft] }));
    click('Refresh');
    await screen.findByRole('checkbox');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([401, 403])('clears private versions and approval after HTTP %i, including a non-JSON denial', async (status) => {
    show([draft, { ...ready, id: 'older' }]);
    fireEvent.click(await screen.findByRole('checkbox'));
    request.mockResolvedValueOnce(new Response('Denied', { status }));
    click('Refresh');
    expect(await screen.findByRole('alert')).toHaveTextContent(localizeMessages.en.errors.FORBIDDEN);
    expect(screen.queryByText('It will rain.')).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByRole('button', { name: 'Translate script' })).toBeDisabled();
    request.mockResolvedValueOnce(json({ versions: [{ ...draft, id: 'new' }, draft] }));
    click('Refresh');
    expect(await screen.findByRole('checkbox')).not.toBeChecked();
    expect(screen.getByRole('button', { name: /^V2/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([true, false])('polls after a concurrent claim (409 with version = %s), without reposting', async (withVersion) => {
    show([draft]);
    fireEvent.click(await screen.findByRole('checkbox'));
    vi.useFakeTimers();
    request.mockResolvedValueOnce(json({ ok: false, code: 'BUSY',
      version: withVersion ? { ...draft, status: 'rendering' } : undefined }, 409));
    await act(async () => { click('Confirm and dub'); });
    expect(screen.getByRole('status')).toHaveTextContent('Dubbing and rendering');
    expect(screen.queryByRole('checkbox')).toBeNull();
    request.mockResolvedValueOnce(json({ versions: [ready] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('link')).toHaveAttribute('href', ready.finalVideoUrl);
    expect(postBodies()).toHaveLength(1);
  });

  it.each(LOCALES)('uses %s UI copy and error messages without switching the dub language', async (locale) => {
    const text = localizeMessages[locale];
    localStorage.setItem('qfmj-locale', locale);
    show([draft]);
    fireEvent.click(await screen.findByRole('checkbox', { name: text.reviewed }));
    expect(screen.getByRole('heading', { name: text.title })).toBeInTheDocument();
    expect(screen.getByText(text.charges)).toHaveTextContent(/LLM.*TTS/);
    expect(screen.getByRole('combobox')).toHaveValue('en');
    request.mockResolvedValueOnce(json({ ok: false, code: 'NO_VIDEO', message: 'debug text' }, 422));
    click(text.render);
    expect(await screen.findByRole('alert')).toHaveTextContent(text.errors.NO_VIDEO);
    expect(screen.queryByText('debug text')).toBeNull();
  });
});
