import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CameraLanguagePicker } from '@/components/create/camera-language-picker';
import { ScriptIntentPicker } from '@/components/create/script-intent-picker';
import { CAMERA_LANGUAGE_PRESETS } from '@/lib/prompt-templates';
import { Sidebar } from '@/components/sidebar';
import { WorkbenchLabel, WorkbenchTextProvider } from '@/hooks/use-workbench-text';
import { listFailureText, workbenchStrings, workbenchText, type WorkbenchKey } from '@/lib/workbench-strings';
import { LOCALES, LOCALE_LABELS, getTranslations } from '@/lib/i18n';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/create',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/components/auth-provider', () => ({
  useAuth: () => ({
    user: { name: '试拍 1 镜', email: 'test@example.invalid', avatarUrl: '/example.png' },
    logout: vi.fn(),
  }),
}));

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('Workbench UI localization', () => {
  it.each(['desktop', 'mobile'])('applies every locale to %s navigation and shot controls without translating the creator’s name or remounting the script', async mode => {
    const wide = mode === 'desktop';
    vi.stubGlobal('matchMedia', (media: string) => Object.assign(new EventTarget(), {
      media, matches: wide && media === '(min-width: 64rem)',
    }));
    render(
      <WorkbenchTextProvider>
        <Sidebar />
        <button type="button">
          <WorkbenchLabel label="试拍 1 镜" />
        </button>
        <textarea aria-label="script" defaultValue="原文" />
      </WorkbenchTextProvider>,
    );
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '原文 / scene 2' } });
    let previous: typeof LOCALES[number] = 'zh-CN';
    for (const locale of LOCALES) {
      if (!wide) fireEvent.click(screen.getByRole('button', { name: workbenchText(previous, '展开侧边栏') }));
      const trigger = screen.getByRole('button', { name: (name) => name.startsWith(getTranslations(previous).settings.language + ' · ') });
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole('button', { name: LOCALE_LABELS[locale] }));
      const label = workbenchText(locale, '创作工坊');
      expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', '/dashboard/create');
      expect(screen.getByRole('img', { name: '试拍 1 镜' })).toBeInTheDocument();
      if (!wide) {
        fireEvent.click(screen.getByRole('button', { name: workbenchText(locale, '收起侧边栏') }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      }
      expect(screen.getByRole('button', { name: workbenchText(locale, '试拍 1 镜') })).toBeEnabled();
      expect(screen.getByRole('textbox')).toBe(input);
      expect(input).toHaveValue('原文 / scene 2');
      previous = locale;
    }
  });

  it.each(['en', 'ko', 'ru'])('translates registry labels in %s and keeps the original request IDs', locale => {
    localStorage.setItem('qfmj-locale', locale);
    const camera = vi.fn();
    const change = vi.fn();
    const { container } = render(
      <WorkbenchTextProvider>
        <CameraLanguagePicker onChange={camera} />
        <ScriptIntentPicker mode="auto" change={change} seconds={5} drafts={1} />
      </WorkbenchTextProvider>,
    );
    const movements = container.querySelectorAll('button[role=radio]');
    const intents = container.querySelectorAll('input[name=script-intent]');
    expect(movements.length).toBe(CAMERA_LANGUAGE_PRESETS.length);
    expect(intents.length).toBe(4);
    for (const button of Array.from(movements)) {
      expect(button.textContent?.trim()).toBeTruthy();
      expect(button.textContent).not.toMatch(/\p{Script=Han}/u);
      expect(button.getAttribute('title')).not.toMatch(/\p{Script=Han}/u);
    }
    for (const option of Array.from(intents)) {
      expect(option.closest('label')?.textContent).not.toMatch(/\p{Script=Han}/u);
    }
    fireEvent.click(movements[0]);
    fireEvent.click(intents[1]);
    expect(camera).toHaveBeenCalledWith(CAMERA_LANGUAGE_PRESETS[0].id);
    expect(change).toHaveBeenCalledWith('preserve');
  });

  it('localizes known list failures while retaining the status and original external errors', () => {
    const en = (key: WorkbenchKey) => workbenchText('en', key);
    expect(listFailureText('接口返回的格式不对', en)).toBe('Unexpected response format');
    expect(listFailureText('服务端出错(503)', en)).toBe('Server error (503)');
    expect(listFailureText('外部服务 $1', en)).toBe('外部服务 $1');
  });

  it('has five complete translations per source key with the same interpolation fields', () => {
    const fields = (value: string) => value.match(/\{[a-zA-Z_][a-zA-Z_0-9]*\}/g)?.sort() ?? [];
    // Keep the exact chapter, page break and end-card examples understood by the importer.
    const parserExamples = ['第X章', '[[分页]]', '△ 片尾：提示内容'];
    const invalid: string[] = [];
    for (const key of Object.keys(workbenchStrings) as WorkbenchKey[]) {
      for (const locale of LOCALES) {
        const value = workbenchText(locale, key);
        const examples = parserExamples.filter(token => key.includes(token));
        const display = examples.reduce((text, token) => text.replaceAll(token, ''), value);
        if (
          examples.some(token => !value.includes(token)) ||
          !value?.trim() ||
          String(fields(key)) !== String(fields(value)) ||
          (['en', 'ko', 'ru'].includes(locale) && /\p{Script=Han}/u.test(display))
        ) {
          invalid.push(locale + ' / ' + key);
        }
      }
    }
    expect(invalid).toEqual([]);
    expect(LOCALES.map((locale) => workbenchText(locale, '3D 模型'))).toEqual([
      '3D 模型', '3D 模型', '3D Models', '3D モデル', '3D 모델', '3D-модели',
    ]);
    expect(LOCALES.map((locale) => workbenchText(locale, '创作产出'))).toEqual([
      '创作产出', '創作產出', 'Creations', '制作物', '창작물', 'Работы',
    ]);
    expect(workbenchText('ko', '保存')).toBe('저장');
    expect(workbenchText('ru', '保存')).toBe('Сохранить');
    expect(workbenchText('en', '试拍 1 镜')).toBe('Test one shot');
  });

  it('keeps raw Chinese JSX text and static display attributes out of page entry points', () => {
    const offenders: string[] = [];
    const files = readdirSync('app', { recursive: true, encoding: 'utf8' }).filter(
      (f) => path.basename(f) === 'page.tsx',
    );
    expect(files).toContain(path.join('dashboard', 'create', 'page.tsx'));
    for (const file of files) {
      const input = readFileSync(path.join('app', file), 'utf8');
      const source = ts.createSourceFile(file, input, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      function visit(n: ts.Node) {
        const raw = ts.isJsxText(n)
          ? n.text
          : ts.isJsxAttribute(n) &&
              n.initializer &&
              ts.isStringLiteral(n.initializer) &&
              n.parent.parent.tagName.getText(source) !== 'WorkbenchLabel' &&
              /^(alt|aria-label|title|label|placeholder|what|notes?|prefix|hint|description)$/.test(
                n.name.getText(source),
              )
            ? n.initializer.text
            : '';
        if (/\p{Script=Han}/u.test(raw)) {
          const line = source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1;
          offenders.push(file + ':' + line + ' ' + raw.trim().slice(0, 40));
        }
        ts.forEachChild(n, visit);
      }
      visit(source);
    }
    expect(offenders).toEqual([]);
  }, 30000);
});
