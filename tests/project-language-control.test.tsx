// @vitest-environment jsdom
/**
 * 项目页顶部的「剧本语言」一项:看、改,没记时按台词给建议(issue #2 第二部分)。
 * 断言的是用户看到的字和真正发出去的请求,不是组件内部状态。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import fs from 'node:fs';
import { ProjectLanguageControl } from '@/components/project/project-language-control';
import { ScriptDraftsCompare } from '@/components/create/script-drafts-compare';
import { LanguagePicker } from '@/components/create/language-picker';

type Call = { url: string; method: string; body: Record<string, unknown> | null };

/** get:GET 返回的建议;post:POST 的状态和响应 */
function stubFetch(opts: { suggestion?: unknown; post?: { status: number; json: unknown } | 'network-error' } = {}): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(init.body) : null });
    if (method === 'GET') return new Response(JSON.stringify({ language: null, suggestion: opts.suggestion ?? null }), { status: 200 });
    if (opts.post === 'network-error') throw new TypeError('Failed to fetch');
    const p = opts.post ?? { status: 200, json: { ok: true } };
    return new Response(JSON.stringify(p.json), { status: p.status });
  }));
  return calls;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('查看', () => {
  it('记着语言 → 显示母语名,不去要建议', async () => {
    const calls = stubFetch();
    render(<ProjectLanguageControl canEdit projectId="p1" language="ru" />);
    expect(screen.getByTestId('project-language-value').textContent).toBe('Русский');
    await Promise.resolve();
    expect(calls).toEqual([]);
    expect(screen.queryByTestId('project-language-suggestion')).toBeNull();
  });

  it('没记、有建议 → 显示「未记录」和建议;判成英文时提醒西法德葡', async () => {
    stubFetch({ suggestion: { language: 'ja', confident: true } });
    const { unmount } = render(<ProjectLanguageControl canEdit projectId="p1" language={null} />);
    expect(screen.getByTestId('project-language-value').textContent).toBe('未记录');
    const s = await screen.findByTestId('project-language-suggestion');
    expect(s.textContent).toContain('按台词看像是 日本語');
    expect(s.textContent).not.toContain('西 / 法');
    unmount();
    stubFetch({ suggestion: { language: 'en', confident: false } });
    render(<ProjectLanguageControl canEdit projectId="p2" language={null} />);
    expect((await screen.findByTestId('project-language-suggestion')).textContent).toContain('西 / 法 / 德 / 葡文也会被认成英文');
  });

  it('只读协作者(canEdit = false):只看,没有「修改」和「采用」,也不去要建议', async () => {
    const calls = stubFetch({ suggestion: { language: 'ja', confident: true } });
    render(<ProjectLanguageControl canEdit={false} projectId="p1" language={null} />);
    expect(screen.getByTestId('project-language-value').textContent).toBe('未记录');
    await Promise.resolve();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('没记、没有建议(或建议不是认得的语种)→ 只显示「未记录」', async () => {
    const calls = stubFetch({ suggestion: { language: 'klingon' } });
    render(<ProjectLanguageControl canEdit projectId="p1" language={undefined} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    await Promise.resolve();
    expect(screen.queryByTestId('project-language-suggestion')).toBeNull();
    expect(screen.getByTestId('project-language-value').textContent).toBe('未记录');
  });
});

describe('采用建议、手动修改', () => {
  it('点「采用」才保存:发出建议的语种,通知页面,并说明只影响以后', async () => {
    const calls = stubFetch({ suggestion: { language: 'ja', confident: true } });
    const onSaved = vi.fn();
    render(<ProjectLanguageControl canEdit projectId="p/1" language={null} onSaved={onSaved} />);
    await screen.findByTestId('project-language-suggestion');
    expect(calls.filter((c) => c.method === 'POST'), '没点之前不保存').toEqual([]);
    fireEvent.click(screen.getByText('采用'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith('ja'));
    expect(calls.at(-1)).toEqual({ url: '/api/projects/p%2F1/language', method: 'POST', body: { language: 'ja' } });
    const note = screen.getByTestId('project-language-note').textContent ?? '';
    expect(note).toContain('已有的剧本和成片不会被翻译');
    expect(note).toContain('出海多语版');
  });

  it('手动改:列出九种语言(没有「自动」);没换之前「保存」点不了;换了才发请求', async () => {
    const calls = stubFetch();
    const onSaved = vi.fn();
    render(<ProjectLanguageControl canEdit projectId="p1" language="zh" onSaved={onSaved} />);
    fireEvent.click(screen.getByText('修改'));
    const select = screen.getByLabelText('剧本语言') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['zh', 'en', 'ja', 'ko', 'es', 'fr', 'ru', 'de', 'pt']);
    expect((screen.getByText('保存') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(select, { target: { value: 'ru' } });
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('ru'));
    expect(calls).toEqual([{ url: '/api/projects/p1/language', method: 'POST', body: { language: 'ru' } }]);
    expect(screen.queryByLabelText('剧本语言'), '保存后收起').toBeNull();
  });

  it('没记语言时点「修改」,默认选中建议的那个,可以直接保存', async () => {
    const calls = stubFetch({ suggestion: { language: 'ko', confident: true } });
    render(<ProjectLanguageControl canEdit projectId="p1" language={null} />);
    await screen.findByTestId('project-language-suggestion');
    fireEvent.click(screen.getByText('修改'));
    expect((screen.getByLabelText('剧本语言') as HTMLSelectElement).value).toBe('ko');
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { language: 'ko' } }));
  });

  it('取消:收起,不发请求,下次打开仍是项目现在的语言', () => {
    const calls = stubFetch();
    render(<ProjectLanguageControl canEdit projectId="p1" language="zh" />);
    fireEvent.click(screen.getByText('修改'));
    fireEvent.change(screen.getByLabelText('剧本语言'), { target: { value: 'ru' } });
    fireEvent.click(screen.getByText('取消'));
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByText('修改'));
    expect((screen.getByLabelText('剧本语言') as HTMLSelectElement).value).toBe('zh');
  });
});

describe('没保存成', () => {
  it('服务端说明了原因 → 原样显示,不通知页面、不显示「已生效」的说明', async () => {
    stubFetch({ post: { status: 503, json: { message: '没保存成:数据库里还没有剧本语言这一列' } } });
    const onSaved = vi.fn();
    render(<ProjectLanguageControl canEdit projectId="p1" language="zh" onSaved={onSaved} />);
    fireEvent.click(screen.getByText('修改'));
    fireEvent.change(screen.getByLabelText('剧本语言'), { target: { value: 'ru' } });
    fireEvent.click(screen.getByText('保存'));
    expect((await screen.findByRole('alert')).textContent).toContain('数据库里还没有剧本语言这一列');
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByTestId('project-language-note')).toBeNull();
  });

  it('网络断了 → 有提示,按钮能再点', async () => {
    stubFetch({ post: 'network-error' });
    render(<ProjectLanguageControl canEdit projectId="p1" language="zh" />);
    fireEvent.click(screen.getByText('修改'));
    fireEvent.change(screen.getByLabelText('剧本语言'), { target: { value: 'ru' } });
    fireEvent.click(screen.getByText('保存'));
    expect((await screen.findByRole('alert')).textContent).toContain('检查网络');
    expect((screen.getByText('保存') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('别的入口', () => {
  it('剧本草稿对比:选了语言就带给服务端;「自动」或没给就不带(服务端按创意判)', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: { body?: string }) => {
      bodies.push(JSON.parse(init?.body ?? '{}'));
      return new Response(JSON.stringify({ drafts: [] }), { status: 200 });
    }));
    const langs = ['ru', 'auto', undefined];
    for (const [i, language] of langs.entries()) {
      render(<ScriptDraftsCompare idea="一个足够长的创意" count={1} language={language} onPick={() => {}} onCancel={() => {}} />);
      await waitFor(() => expect(bodies).toHaveLength(i + 1));
      cleanup();
    }
    expect(bodies[0].language).toBe('ru');
    expect(bodies[1]).not.toHaveProperty('language');
    expect(bodies[2]).not.toHaveProperty('language');
  });

  it('创建页把自己选的语言交给草稿对比;项目页把控件接上并在保存后更新自己', () => {
    expect(fs.readFileSync('app/dashboard/create/page.tsx', 'utf-8')).toContain('language={scriptLanguage}');
    const page = fs.readFileSync('app/projects/[id]/page.tsx', 'utf-8');
    expect(page).toContain('<ProjectLanguageControl');
    expect(page).toContain('language={project.language}');
    expect(page).toContain('canEdit={!!project.canEdit}');
    expect(page).toContain('onSaved={(language) => setProject(');
    expect(fs.readFileSync('app/dashboard/polish/page.tsx', 'utf-8')).toContain('projectId: projectId || undefined');
  });

  it('选语言的地方写明「自动」分不出西法德葡', () => {
    render(<LanguagePicker value="auto" onChange={() => {}} />);
    expect(screen.getByRole('option', { name: /自动识别/ }).textContent).toContain('西 / 法 / 德 / 葡请手动选');
    expect(fs.readFileSync('app/dashboard/short-video/page.tsx', 'utf-8')).toContain('西 / 法 / 德 / 葡请手动选');
  });
});
