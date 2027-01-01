// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WorkbenchTextProvider } from '@/hooks/use-workbench-text';
import { ToastProvider } from '@/components/ui/toast-provider';
import { CharacterLockSection } from '@/components/create/character-lock-section';
import { CreativeBriefEditor } from '@/components/create/creative-brief-editor';
import { TemplateLibraryPicker } from '@/components/create/template-library-picker';
import { PullSheetTable } from '@/components/project/pull-sheet-table';
import { PlatformExportDropdown } from '@/components/project/platform-export-dropdown';
import { enginePreview, studioLabels } from '@/lib/studio-labels';
import { briefCommon, briefKinds, briefText } from '@/lib/creative-brief';
import { LOCALES } from '@/lib/i18n';
import { shotChainPreview } from '@/lib/shot-video-capabilities';

vi.mock('@/components/project/replicate-workbench', () => ({ ReplicateWorkbench: () => null }));
vi.mock('@/lib/story-templates', () => ({ storyTemplates: [] }));

const api = vi.fn<typeof fetch>();
function show(child: React.ReactNode) {
  render(<WorkbenchTextProvider><ToastProvider>{child}</ToastProvider></WorkbenchTextProvider>);
}
beforeEach(() => {
  localStorage.setItem('qfmj-locale', 'en');
  vi.stubGlobal('fetch', api);
});
afterEach(() => {
  api.mockReset();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Studio labels', () => {
  it.each(LOCALES)('keeps variable content literal and preserves the engine order for %s', (locale) => {
    const text = studioLabels(locale);
    const userTitle = '海 {0} $1 🎬';
    expect(text('带出「{0}」', userTitle)).toContain(userTitle);
    const preview = shotChainPreview({
      videoPriority: 'registry', storage: { driver: 'local' },
      shotCapabilities: { '5s': { first: ['MiniMax', 'Veo'], last: [], subject: [], subjectLast: [] } },
    }, '5s', false);
    const translated = enginePreview(preview.text, text);
    expect(translated).toContain('5s');
    expect(translated).toContain('MiniMax → Veo');
    expect(translated).not.toContain('{0}');
    if (locale !== 'zh-CN') expect(translated).not.toBe(preview.text);
    expect(enginePreview('Unknown warning 123', text)).toBe('Unknown warning 123');
  });

  it('translates brief labels, examples and validation without changing the submitted text', () => {
    const onChange = vi.fn();
    show(<CreativeBriefEditor onChange={onChange} />);
    const summary = screen.getByText('Creative brief');
    fireEvent.click(summary);
    const select = screen.getByRole('combobox');
    const text = studioLabels('en');
    for (const [kind, def] of Object.entries(briefKinds)) {
      fireEvent.change(select, { target: { value: kind } });
      expect(select).toHaveDisplayValue(def.label === '漫剧' ? 'Comic' : text(def.label));
      for (const [, label, hint] of [...briefCommon, ...def.fields]) {
        expect(text(label)).not.toBe(label);
        expect(text(hint)).not.toBe(hint);
        expect(screen.getByLabelText(text(label))).toHaveAttribute('placeholder', text(hint));
      }
    }
    fireEvent.change(select, { target: { value: 'comic' } });
    expect(screen.getByText('Comic details')).toBeInTheDocument();
    const seconds = screen.getByLabelText('Target runtime (seconds)');
    fireEvent.change(seconds, { target: { value: '0' } });
    expect(seconds).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(/1 to 99999/);
    fireEvent.change(seconds, { target: { value: '60' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(summary).toHaveTextContent('about 60s');
    fireEvent.change(screen.getByLabelText('Art style and panel layout'), { target: { value: '诗意水墨' } });
    const submitted = { kind: 'comic', fields: { seconds: '60', art: '诗意水墨' } } as const;
    expect(onChange).toHaveBeenLastCalledWith(submitted);
    const review = screen.getByText('Review this submission');
    fireEvent.click(review);
    expect(review.nextElementSibling?.textContent).toBe(briefText(submitted));
  });

  it('translates the platform names but sends the original aspect and subtitle values', async () => {
    api.mockResolvedValueOnce(Response.json({ url: '/file.mp4' }));
    show(<PlatformExportDropdown projectId="sample" />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('YouTube landscape 16:9')).toBeInTheDocument();
    expect(screen.getByText('Square 1:1')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Douyin vertical 9:16'));
    await screen.findByRole('link');
    expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({
      aspect: '9:16', fit: 'blur-pad', subtitlePlatform: 'douyin',
    });
  });

  it('translates the breakdown headings and leaves the original dialogue untouched', async () => {
    api.mockImplementation(async (url) => Response.json(String(url).includes('external')
      ? { sheets: [] }
      : { shots: [{ shotNumber: 1, dialogue: '诗意水墨' }], totalDurationSec: 5, shotCount: 1 }));
    show(<PullSheetTable projectId="sample" />);
    expect(await screen.findByText('Story elements')).toBeInTheDocument();
    expect(screen.getByText('Camera movement')).toBeInTheDocument();
    expect(screen.getByText('诗意水墨')).toBeInTheDocument();
    expect(screen.queryByText('Poetic mist')).toBeNull();
  });

  it('retains the role ID, reference data and name when displaying localized character controls', async () => {
    api.mockImplementation(async () => Response.json({}));
    const onChange = vi.fn();
    show(<CharacterLockSection value={[{ name: '诗意水墨', imageUrl: '/lead.jpg', role: 'lead', cw: 125,
      refs: [{ role: 'side', url: '/a.jpg' }] }]} onChange={onChange} />);
    const lead = screen.getAllByRole('option', { name: /Lead · cw=125/ })[0];
    expect(lead).toHaveValue('lead');
    expect(screen.getByDisplayValue('诗意水墨')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove angle 1' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ name: '诗意水墨', imageUrl: '/lead.jpg', role: 'lead', refs: [] }),
    ]));
  });

  it('shows translated expiration choices without making a sharing request', async () => {
    api.mockResolvedValueOnce(Response.json({ assets: [{ id: '1', name: '原始模板', metadata: {} }] }));
    show(<TemplateLibraryPicker selectedId={null} onSelect={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(await screen.findByText('7 days (recommended)')).toBeInTheDocument();
    expect(screen.getByText('No expiry ♾️')).toBeInTheDocument();
    expect(api.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });
});
