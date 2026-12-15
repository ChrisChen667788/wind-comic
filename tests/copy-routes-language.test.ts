/**
 * issue #2 第二部分:给观众看的文案跟随项目的剧本语言;项目语言的查看 / 修改接口。
 *
 * 每条路由都真跑(真测试库里建项目和剧本),只把大模型换成记录入参的替身 ——
 * 断言的是大模型**收到**的提示词、以及它交回来的外文有没有被中文字数上限丢掉或截断。
 * 每条都配中文项目(或没记语言)的对照:提示词里不能多出任何语言要求。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({
  uid: 'u-copy-language',
  access: { ok: true, userId: 'u-copy-language' } as { ok: boolean; userId?: string; status?: number; message?: string },
  accessLevels: [] as string[],
  llm: [] as Array<{ system: string; user: string }>,
  reply: '' as string,
  chatContexts: [] as Array<Record<string, unknown>>,
  openaiMessages: [] as Array<Array<{ role: string; content: string }>>,
  failLanguageRead: false,
  languageColumnMissing: false,
}));

vi.mock('@/lib/llm-client', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/llm-client')>();
  return {
    ...m,
    callLLMWithFallback: async (o: { system: string; user: string }) => {
      h.llm.push({ system: o.system, user: o.user });
      return { ok: true, content: h.reply, model: 'fake-llm' };
    },
  };
});
vi.mock('@/lib/config', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/config')>();
  return { ...m, API_CONFIG: { ...m.API_CONFIG, openai: { ...m.API_CONFIG.openai, apiKey: 'test-key', baseURL: 'https://llm.test/v1', model: 'fake-llm' } } };
});
vi.mock('@/lib/auth-guard', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/auth-guard')>();
  return { ...m, requireProjectAccess: async (_r: unknown, _id: string, level = 'view') => { h.accessLevels.push(level); return h.access; } };
});
vi.mock('@/app/api/auth/lib', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/app/api/auth/lib')>();
  return { ...m, getUserFromRequest: () => ({ sub: h.uid }) };
});
vi.mock('@/lib/paid-endpoint-guard', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/paid-endpoint-guard')>();
  return { ...m, guardPaidEndpoint: async () => ({ ok: true, userId: h.uid }) };
});
vi.mock('@/services/demo-orchestrator', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/services/demo-orchestrator')>();
  return { ...m, isDemoMode: () => false };
});
// 对话服务用真的 AgentChatService,只把 OpenAI SDK 换掉;路由交给它的 context 另外记一份
vi.mock('openai', () => ({
  default: class {
    chat = { completions: { create: async (o: { messages: Array<{ role: string; content: string }> }) => {
      h.openaiMessages.push(o.messages);
      return (async function* () { yield { choices: [{ delta: { content: '好的' } }] }; })();
    } } };
  },
}));
// 平时原样透传;只在某些用例里让读语言出错、或装作库里没有这一列
vi.mock('@/lib/repos/project-repo', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/repos/project-repo')>();
  return {
    ...m,
    getProjectLanguage: async (id: string) => {
      if (h.failLanguageRead) throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
      return m.getProjectLanguage(id);
    },
    setProjectLanguage: async (id: string, language: string | null) => (h.languageColumnMissing ? false : m.setProjectLanguage(id, language)),
  };
});

import { db, now } from '@/lib/db';
import { createProject, getProjectLanguage, setProjectLanguage } from '@/lib/repos/project-repo';
import { createAsset } from '@/lib/repos/asset-repo';

const RU = ['Он медленно открыл дверь и замер на пороге.', 'Кто здесь? Отзовитесь немедленно!'];
const JA = ['彼女はゆっくりとドアを開けた。', '東京駅前広場集合。'];
const ES = ['Abrió la puerta lentamente y se quedó inmóvil.', '¿Quién anda ahí? ¡Respondan!'];
const ZH = ['他慢慢推开门,在门口停住了。', '谁在那里?马上回答我!'];

const jsonReq = (url: string, body: unknown, method = 'POST') => new Request(url, {
  method, headers: { 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
}) as never;
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** 建项目:主稿 + 一份排在前面的翻译稿(验证取的是主稿,不是第一条) */
async function seed(opts: { language?: string; lines?: string[]; synopsis?: string; noScript?: boolean }): Promise<string> {
  const pid = (await createProject({ userId: h.uid, title: '项目', description: '一部关于咖啡的短片,清晨一杯', coverUrls: [] })).id;
  if (opts.language) await setProjectLanguage(pid, opts.language);
  if (opts.noScript) return pid;
  const shots = (lines: string[]) => lines.map((dialogue, i) => ({ shotNumber: i + 1, dialogue }));
  await createAsset({ projectId: pid, type: 'script', name: 'script-en', data: { title: 'TRANSLATED', synopsis: 'TRANSLATED SYNOPSIS of the film', shots: shots(['Translated line.']) } });
  await createAsset({ projectId: pid, type: 'script', name: '剧本', data: { title: '主稿标题', synopsis: opts.synopsis ?? '主稿梗概:清晨的第一杯冷萃', shots: shots(opts.lines ?? ZH) } });
  await createAsset({ projectId: pid, type: 'plan', name: '导演计划', data: { genre: '广告', title: '计划标题' } });
  return pid;
}

beforeAll(() => {
  db.prepare(`INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)`)
    .run(h.uid, `${h.uid}@test.local`, 'x', '文案语言', now());
});
beforeEach(() => {
  h.llm.length = 0; h.openaiMessages.length = 0; h.accessLevels.length = 0; h.reply = '';
  h.failLanguageRead = false; h.languageColumnMissing = false;
  h.access = { ok: true, userId: h.uid };
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('钩子文案', { timeout: 60_000 }, () => {
  async function hooks(pid: string, body: unknown = {}) {
    const { POST } = await import('@/app/api/projects/[id]/hook-ideas/route');
    const res = await POST(jsonReq(`http://localhost/api/projects/${pid}/hook-ideas`, body), params(pid));
    return { status: res.status, json: await res.json() as { hooks?: string[]; language?: string | null } };
  }
  const RU_HOOKS = ['Устали от холодного кофе?', 'Утро начинается здесь'];

  it('俄语项目:提示词要求用俄语;17 到 28 个字符的俄语钩子留得下', async () => {
    h.reply = JSON.stringify({ hooks: RU_HOOKS });
    const r = await hooks(await seed({ language: 'ru', lines: RU }));
    expect(h.llm).toHaveLength(1);
    expect(h.llm[0].system).toContain('Russian');
    expect(r.status).toBe(200);
    expect(r.json.hooks).toEqual(RU_HOOKS);
    expect(r.json.language).toBe('ru');
  });

  it('对照:中文项目、没记语言的项目 → 提示词没有语言要求', async () => {
    h.reply = JSON.stringify({ hooks: ['还在喝凉咖啡?'] });
    for (const language of ['zh', undefined]) {
      h.llm.length = 0;
      const r = await hooks(await seed({ language }));
      expect(r.status, String(language)).toBe(200);
      expect(h.llm[0].system, String(language)).not.toContain('输出语言');
    }
  });

  it('请求里显式给了语言 → 盖过项目的;给了不认识的 → 用项目的', async () => {
    h.reply = JSON.stringify({ hooks: RU_HOOKS });
    const pid = await seed({ language: 'ru', lines: RU });
    await hooks(pid, { language: 'ja' });
    expect(h.llm[0].system).toContain('Japanese');
    await hooks(pid, { language: 'klingon' });
    expect(h.llm[1].system).toContain('Russian');
  });

  it('取的是主稿,不是排在前面的翻译稿', async () => {
    h.reply = JSON.stringify({ hooks: ['还在喝凉咖啡?'] });
    await hooks(await seed({ language: 'zh' }));
    expect(h.llm[0].user).toContain('主稿标题');
    expect(h.llm[0].user).not.toContain('TRANSLATED');
  });
});

describe('发布文案与文案矩阵', { timeout: 60_000 }, () => {
  async function publish(pid: string, body: unknown = {}) {
    const { POST } = await import('@/app/api/projects/[id]/publish-copy/route');
    const res = await POST(jsonReq(`http://localhost/api/projects/${pid}/publish-copy`, body), params(pid));
    return { status: res.status, json: await res.json() as { copy?: { titles: string[]; coverTitle: string }; matrix?: { short: string[] } } };
  }
  const LONG_RU = 'Холодный кофе, который наконец-то по-настоящему бодрит утром'; // 58 个字符:中文上限 30,俄语 75

  it('俄语项目:要求用俄语,58 个字符的标题不被截断', async () => {
    h.reply = JSON.stringify({ titles: [LONG_RU], hashtags: ['кофе'], coverTitle: 'Бодрое утро' });
    const r = await publish(await seed({ language: 'ru', lines: RU }));
    expect(h.llm[0].system).toContain('Russian');
    expect(r.json.copy?.titles[0]).toBe(LONG_RU);
    expect(h.llm[0].user).toContain('主稿标题');
  });

  it('文案矩阵:俄语项目同样', async () => {
    const short = 'Кофе, который бодрит по-настоящему'; // 33 个字符:中文上限 20
    h.reply = JSON.stringify({ short: [short], medium: [], long: [] });
    const r = await publish(await seed({ language: 'ru', lines: RU }), { matrix: true });
    expect(h.llm[0].system).toContain('Russian');
    expect(r.json.matrix?.short[0]).toBe(short);
  });

  it('对照:中文项目没有语言要求,标题仍按 30 截', async () => {
    h.reply = JSON.stringify({ titles: ['字'.repeat(40)], hashtags: [], coverTitle: '封面' });
    const r = await publish(await seed({ language: 'zh' }));
    expect(h.llm[0].system).not.toContain('输出语言');
    expect(r.json.copy?.titles[0]).toHaveLength(30);
    h.llm.length = 0;
    h.reply = JSON.stringify({ short: ['短标题'], medium: [], long: [] });
    await publish(await seed({ language: 'zh' }), { matrix: true });
    expect(h.llm[0].system).not.toContain('输出语言');
  });
});

describe('分发包', { timeout: 60_000 }, () => {
  async function distribution(pid: string) {
    const { POST } = await import('@/app/api/projects/[id]/distribution/route');
    h.reply = JSON.stringify({ platforms: { tiktok: { titles: ['t'], tags: ['a'], hook: 'h', description: 'd', tips: '晚上发' } } });
    const res = await POST(jsonReq(`http://localhost/api/projects/${pid}/distribution`, { platforms: ['tiktok'] }), params(pid));
    return res.status;
  }

  it('俄语项目:要求用俄语,发布建议照常中文;素材取主稿', async () => {
    expect(await distribution(await seed({ language: 'ru', lines: RU }))).toBe(200);
    expect(h.llm[0].user).toContain('Russian');
    expect(h.llm[0].user).toContain('发布建议 tips 照常用中文');
    expect(h.llm[0].user).toContain('主稿标题');
    expect(h.llm[0].user).not.toContain('TRANSLATED');
  });

  it('对照:中文项目没有语言要求', async () => {
    expect(await distribution(await seed({ language: 'zh' }))).toBe(200);
    expect(h.llm[0].user).not.toContain('输出语言');
  });
});

describe('AI 拆集、剧本草稿(还没有项目)', { timeout: 60_000 }, () => {
  const EPISODES = JSON.stringify({ episodes: [{ title: 'A', premise: 'p1' }, { title: 'B', premise: 'p2' }] });

  async function split(body: Record<string, unknown>) {
    const { POST } = await import('@/app/api/series/split/route');
    h.reply = EPISODES;
    const res = await POST(jsonReq('http://localhost/api/series/split', { episodeCount: 2, ...body }));
    return res.status;
  }

  it('拆集:俄文设定 → 要求用俄语;中文设定 → 没有语言要求;显式给的优先', async () => {
    expect(await split({ premise: 'Экипаж звездолёта находит древние руины' })).toBe(200);
    expect(h.llm[0].system).toContain('Russian');
    await split({ premise: '星际飞船在深空发现远古遗迹' });
    expect(h.llm[1].system).not.toContain('输出语言');
    await split({ premise: '星际飞船在深空发现远古遗迹', language: 'ja' });
    expect(h.llm[2].system).toContain('Japanese');
  });

  it('建系列时自动拆集走同一套', async () => {
    const { POST } = await import('@/app/api/series/route');
    h.reply = EPISODES;
    const res = await POST(jsonReq('http://localhost/api/series', { seriesTitle: 's', premise: 'Экипаж звездолёта находит древние руины', episodeCount: 2 }));
    expect(res.status).toBe(200);
    expect(h.llm[0].system).toContain('Russian');
  });

  it('剧本草稿:选了俄语 → 编剧语种铁律;没选按创意判;中文创意不加', async () => {
    const { POST } = await import('@/app/api/script-drafts/route');
    const run = async (body: Record<string, unknown>) => {
      h.llm.length = 0;
      h.reply = '{}'; // 草稿解析失败也无妨:这里只看提示词
      await POST(jsonReq('http://localhost/api/script-drafts', { count: 1, ...body }));
      expect(h.llm.length).toBeGreaterThan(0);
      return h.llm[0].system;
    };
    expect(await run({ idea: '星际飞船在深空发现远古遗迹', language: 'ru' })).toContain('OUTPUT LANGUAGE = RUSSIAN');
    expect(await run({ idea: '彼女はゆっくりとドアを開けて、立ち止まった。' })).toContain('OUTPUT LANGUAGE = JAPANESE');
    expect(await run({ idea: '星际飞船在深空发现远古遗迹' })).not.toContain('OUTPUT LANGUAGE');
  });
});

describe('对话改片', { timeout: 60_000 }, () => {
  async function chat(pid: string) {
    const { POST } = await import('@/app/api/projects/[id]/chat/route');
    const res = await POST(jsonReq(`http://localhost/api/projects/${pid}/chat`, { agentRole: 'writer', message: '第二镜的台词再短一点' }), params(pid));
    const text = await (res as Response).text();
    return { status: (res as Response).status, text, system: h.openaiMessages[0]?.[0]?.content ?? '' };
  }

  it('俄语项目:系统提示要求剧本文字用俄语、和创作者说话用中文', async () => {
    const r = await chat(await seed({ language: 'ru', lines: RU }));
    expect(r.status).toBe(200);
    expect(r.system).toContain('Russian');
    expect(r.system).toContain('和创作者交流的解释、建议照常用中文');
  });

  it('对照:中文项目、没记语言 → 系统提示没有多出语言要求', async () => {
    const zh = await chat(await seed({ language: 'zh' }));
    expect(zh.system.length).toBeGreaterThan(20);
    expect(zh.system).not.toContain('输出语言');
    expect(zh.system).not.toContain('照常用中文');
    h.openaiMessages.length = 0;
    const none = await chat(await seed({}));
    expect(none.system).toBe(zh.system);
  });

  it('读项目语言出错:对话照常进行,只是不带语言', async () => {
    const pid = await seed({ language: 'ru', lines: RU });
    h.failLanguageRead = true;
    const r = await chat(pid);
    expect(r.status).toBe(200);
    expect(r.text).toContain('好的');
    expect(r.system).not.toContain('Russian');
  });
});

describe('剧本润色', { timeout: 60_000 }, () => {
  async function polish(body: Record<string, unknown>) {
    const sent: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: { body?: string }) => {
      const b = JSON.parse(init?.body || '{}') as { messages?: Array<{ role: string; content: string }> };
      sent.push(b.messages?.find((m) => m.role === 'system')?.content ?? '');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"polished":"ok"}' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    const { POST } = await import('@/app/api/polish-script/route');
    const res = await POST(jsonReq('http://localhost/api/polish-script', body)) as Response;
    await res.text().catch(() => '');
    expect(sent.length, '确实调到了大模型').toBeGreaterThan(0);
    return sent[0];
  }
  const long = (lines: string[]) => Array.from({ length: 6 }, () => lines.join('\n')).join('\n');

  it('从项目进来:按项目语言(西班牙文按字母判不出,要靠项目)', async () => {
    const pid = await seed({ language: 'es', lines: ES });
    expect(await polish({ script: long(ES), projectId: pid })).toContain('Spanish');
    expect(h.accessLevels).toContain('view');
  });

  it('没有项目:俄文稿保持原文语言;中文稿提示词不变', async () => {
    const ru = await polish({ script: long(RU) });
    expect(ru).toContain('保持原文的语言');
    expect(await polish({ script: long(ZH) })).not.toContain('输出语言');
  });

  it('对那个项目没有权限 → 不读它的语言,按原文判(不泄露,也不报错)', async () => {
    const pid = await seed({ language: 'es', lines: ES });
    h.access = { ok: false, status: 403, message: 'Forbidden' };
    const s = await polish({ script: long(ES), projectId: pid });
    expect(s).not.toContain('Spanish');
    expect(s).toContain('保持原文的语言');
  });

  it('读项目语言出错 → 照常润色,按原文判,留一行日志', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const pid = await seed({ language: 'es', lines: ES });
      h.failLanguageRead = true;
      expect(await polish({ script: long(ES), projectId: pid })).toContain('保持原文的语言');
      expect(warn.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('读项目的剧本语言失败'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('项目语言接口', { timeout: 60_000 }, () => {
  const url = (pid: string) => `http://localhost/api/projects/${pid}/language`;
  async function read(pid: string) {
    const { GET } = await import('@/app/api/projects/[id]/language/route');
    const res = await GET(jsonReq(url(pid), null, 'GET'), params(pid));
    return { status: res.status, json: await res.json() as { language?: string | null; suggestion?: unknown } };
  }
  async function write(pid: string, body: unknown) {
    const { POST } = await import('@/app/api/projects/[id]/language/route');
    const res = await POST(jsonReq(url(pid), body), params(pid));
    return { status: res.status, json: await res.json() as { ok?: boolean; language?: string; message?: string } };
  }

  it('没记语言、主稿是日文:给建议日文;不自动写进去', async () => {
    const pid = await seed({ lines: JA });
    expect((await read(pid)).json).toEqual({ language: null, suggestion: { language: 'ja', confident: true } });
    expect(await getProjectLanguage(pid), '只是建议').toBeNull();
  });

  it('没记语言、主稿是西班牙文:建议英文但标明不确定;按主稿判,不看排在前面的翻译稿', async () => {
    expect((await read(await seed({ lines: ES }))).json.suggestion).toEqual({ language: 'en', confident: false });
    expect((await read(await seed({ lines: RU }))).json.suggestion).toEqual({ language: 'ru', confident: true });
  });

  it('记着语言 → 返回它,不给建议;没有剧本 → 没有建议', async () => {
    expect((await read(await seed({ language: 'ru', lines: JA }))).json).toEqual({ language: 'ru', suggestion: null });
    expect((await read(await seed({ noScript: true }))).json).toEqual({ language: null, suggestion: null });
  });

  it('保存:语种码和别名都认,存进去的是语种码;要 edit 权限', async () => {
    const pid = await seed({ lines: JA });
    expect(await write(pid, { language: 'ja' })).toEqual({ status: 200, json: { ok: true, language: 'ja' } });
    expect(await getProjectLanguage(pid)).toBe('ja');
    expect((await write(pid, { language: 'Русский' })).json.language).toBe('ru');
    expect(await getProjectLanguage(pid)).toBe('ru');
    expect(h.accessLevels).toEqual(['edit', 'edit']);
  });

  it('不认识的、auto、空、不是字符串 → 400,不动原来的', async () => {
    const pid = await seed({ language: 'ru', lines: RU });
    for (const language of ['klingon', 'auto', '', 5, null, undefined]) {
      expect((await write(pid, { language })).status, String(language)).toBe(400);
    }
    expect(await getProjectLanguage(pid)).toBe('ru');
  });

  it('没有权限 → 原样返回 401 / 403,不写', async () => {
    const pid = await seed({ language: 'ru', lines: RU });
    h.access = { ok: false, status: 403, message: 'Forbidden' };
    expect((await read(pid)).status).toBe(403);
    expect((await write(pid, { language: 'ja' })).status).toBe(403);
    expect(await getProjectLanguage(pid)).toBe('ru');
  });

  it('库里没有这一列(PG 升级后没跑迁移)→ 503,说清楚该跑什么', async () => {
    const pid = await seed({ lines: JA });
    h.languageColumnMissing = true;
    const r = await write(pid, { language: 'ja' });
    expect(r.status).toBe(503);
    expect(r.json.message).toContain('pg:migrate');
  });
});
