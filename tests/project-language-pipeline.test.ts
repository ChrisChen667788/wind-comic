import { pipelineUserId } from './helpers/pipeline-user';
/**
 * 创建管线:定下这次出片的语言、告诉编排器、写进项目行(issue #2)。
 *
 * 修前:只有显式选了语言才调 `setTargetLanguage`,没选就等编排器在导演环节拿创意自己判;
 * 项目行不记语言。续跑和拉片复刻不走导演环节 —— 编排器手里的创意是空的,判出来恒为中文。
 *
 * 这里用**真的编排器**,只把导演换成不调 LLM 的替身、把编剧之后截断(同 v12-468 的搭法):
 * 断言的是编排器身上真正生效的语言(`_targetLanguage`)和库里那一列,不是源码里出现过哪个函数名。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({
  instances: [] as Array<Record<string, unknown>>,
  directorIdeas: [] as string[],
  gates: [] as string[],
  cp: null as null | { plan: unknown; styleBibleUrl: string },
  /** 设了就让编剧交出这份剧本、截断点后移到剧本审核;不设 = 编剧处截断 */
  script: null as null | { title: string; synopsis: string; shots: Array<{ shotNumber: number; dialogue: string }> },
  failLanguageWrite: false,
}));

// 平时原样透传;只在某条用例里让「写 script_language」那一条语句报库连不上(在驱动这一层拦,仓库层内部的调用也拦得到)
vi.mock('@/lib/db-driver', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/db-driver')>();
  return {
    ...m,
    getDbDriver: () => {
      const real = m.getDbDriver();
      if (!h.failLanguageWrite) return real;
      const flaky = Object.create(real) as typeof real;
      flaky.run = async (sql: string, args?: unknown[]) => {
        if (/SET script_language/.test(sql)) throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
        return real.run(sql, args as never);
      };
      return flaky;
    },
  };
});

vi.mock('@/services/hybrid-orchestrator', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/services/hybrid-orchestrator')>();
  class HybridOrchestrator extends real.HybridOrchestrator {
    constructor() {
      super();
      const self = this as unknown as Record<string, unknown>;
      h.instances.push(self);
      self.generateImage = async () => 'https://img.test/bible.png';
    }
    // 导演:不调 LLM;真 runDirector 也是在这里记下 originalIdea
    async runDirector(idea: string) {
      const self = this as unknown as Record<string, unknown>;
      h.directorIdeas.push(idea);
      self.genre = '科幻';
      self.originalIdea = idea;
      self.styleKeywords = 'cinematic anime, rim light';
      return { title: 't', genre: '科幻', characters: [], scenes: [], storyStructure: { totalShots: 3 } } as never;
    }
    async runWriter() {
      if (!h.script) throw new Error('STOP_AFTER_STYLE_BIBLE');
      return JSON.parse(JSON.stringify(h.script)) as never;
    }
    // 角色设计异常会被管线降级处理。改在剧本审核处终止，避免继续制图、合成和下载测试域名。
    async waitForGate(gateId: string): Promise<never> {
      h.gates.push(gateId);
      throw new Error('STOP_AFTER_WRITER');
    }
  }
  return { ...real, HybridOrchestrator };
});

vi.mock('@/lib/pipeline-checkpoints', async (orig) => {
  const m = await orig<typeof import('@/lib/pipeline-checkpoints')>();
  return { ...m, loadCheckpoints: async () => ({ ...m.emptyCheckpoints(), ...(h.cp ?? {}) }) };
});

import { runCreatePipeline } from '@/lib/create-pipeline';
import { getProjectLanguage, insertProjectFull, setProjectLanguage } from '@/lib/repos/project-repo';
import { db, now } from '@/lib/db';
import { readCreationRequirements } from '@/lib/creation-requirements';

const ZH_IDEA = '星际飞船在深空发现远古遗迹,船员因恐惧产生分歧';
const EN_IDEA = 'A starship crew discovers an ancient ruin in deep space and turns on each other';
const RU_IDEA = 'Экипаж звездолёта находит древние руины в глубоком космосе';

async function run(opts: { style?: string; idea: string; language?: unknown; projectId?: string; resume?: boolean; replicaScript?: unknown; requirements?: unknown; references?: unknown }) {
  h.instances.length = 0;
  h.directorIdeas.length = 0;
  h.gates.length = 0;
  const stopAfterScript = Boolean(h.script || opts.replicaScript);
  const steps: string[] = [];
  const projectId = opts.projectId ?? `plp-${nanoid(8)}`;
  const statuses: string[] = [];
  const scripts: Array<{ shots: Array<{ dialogue?: string }> }> = [];
  await runCreatePipeline(
    { actorId: await pipelineUserId(),
      idea: opts.idea, projectId, style: opts.style, enableGates: stopAfterScript,
      ...(opts.language !== undefined ? { language: opts.language } : {}),
      ...(opts.replicaScript ? { replicaScript: opts.replicaScript } : {}),
      ...(opts.requirements ? { requirements: opts.requirements } : {}),
      ...(opts.references ? { references: opts.references } : {}),
    } as never,
    (type, data) => {
      if (type === 'step') steps.push((data as { step: string }).step);
      if (type === 'status') statuses.push(String((data as { message?: string })?.message ?? ''));
      if (type === 'script') scripts.push(JSON.parse(JSON.stringify(data)));
    },
    opts.resume ? { resume: true } : undefined,
  );
  if (stopAfterScript) {
    expect(h.gates).toEqual(['after-script']);
    expect(steps).not.toContain('design');
  }
  return {
    projectId,
    stored: await getProjectLanguage(projectId),
    used: h.instances[0]?._targetLanguage as string | null | undefined,
    directorIdeas: [...h.directorIdeas],
    languageNotes: statuses.filter((s) => s.includes('剧本语言')),
    lastLine: scripts.at(-1)?.shots.at(-1)?.dialogue,
  };
}

function seedProjectRow(language?: string): Promise<string> {
  const projectId = `plp-${nanoid(8)}`;
  const userId = `u-${nanoid(8)}`;
  db.prepare(`INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)`)
    .run(userId, `${userId}@test.local`, 'x', userId, now());
  return insertProjectFull({ id: projectId, userId, title: '已有项目', description: '', coverUrls: [], status: 'active', language }).then(() => projectId);
}

beforeEach(() => { h.cp = null; h.script = null; h.failLanguageWrite = false; });

describe('多参元素存在本机时也用得上(issue #2)', { timeout: 60_000 }, () => {
  it('**角色元素锁成主角、风格元素锚定画风、场景元素挂上**;占位图和乱写的地址照旧不收', async () => {
    const local = (k: string) => `/api/serve-file?key=${k.repeat(16).slice(0, 32)}`;
    const el = (elementRole: string, url: string) => ({ type: 'image', elementRole, url });
    await run({ idea: ZH_IDEA, references: [el('character', local('aa')), el('style', local('bb')), el('scene', local('cc'))] });
    expect(h.instances[0]).toMatchObject({ primaryCharacterRef: local('aa'), primaryCharacterRefLocked: true, previewSeedImage: local('bb'), sceneRefImages: [local('cc')] });
    await run({ idea: ZH_IDEA, references: [el('character', 'data:image/svg+xml;utf8,x'), el('style', '/etc/passwd')] });
    expect(h.instances[0].primaryCharacterRefLocked).toBe(false);
    expect(h.instances[0].previewSeedImage || '').toBe('');
  });
});

describe('创建管线定语言并写进项目行', { timeout: 60_000 }, () => {
  it('显式选俄语:编排器用俄语,项目行记 ru,并告诉用户', async () => {
    const r = await run({ idea: ZH_IDEA, language: 'ru' });
    expect(r.used).toBe('ru');
    expect(r.stored).toBe('ru');
    expect(r.languageNotes).toHaveLength(1);
    expect(r.languageNotes[0]).toContain('Русский');
    expect(r.languageNotes[0]).not.toContain('沿用项目设置');
  });

  it('显式选的是别名(母语名)→ 记下来的是语种码', async () => {
    const r = await run({ idea: ZH_IDEA, language: '日本語' });
    expect(r.used).toBe('ja');
    expect(r.stored).toBe('ja');
  });

  it('没选语言:按创意文字判,判出来的也写进项目行;判成中文不提示,判成英文提示「按创意文字识别」并提醒西法德葡', async () => {
    const zh = await run({ idea: ZH_IDEA });
    expect(zh.used).toBe('zh');
    expect(zh.stored).toBe('zh');
    expect(zh.languageNotes).toEqual([]);
    const en = await run({ idea: EN_IDEA, language: 'auto' });
    expect(en.used).toBe('en');
    expect(en.stored).toBe('en');
    expect(en.languageNotes).toHaveLength(1);
    expect(en.languageNotes[0]).toContain('按创意文字识别');
    expect(en.languageNotes[0]).toContain('西 / 法 / 德 / 葡');
  });

  it('没选语言、俄文创意:判成俄语(原来判成中文),提示里不提西法德葡', async () => {
    const r = await run({ idea: RU_IDEA });
    expect(r.used).toBe('ru');
    expect(r.stored).toBe('ru');
    expect(r.languageNotes).toHaveLength(1);
    expect(r.languageNotes[0]).toContain('Русский');
    expect(r.languageNotes[0]).toContain('按创意文字识别');
    expect(r.languageNotes[0]).not.toContain('西 / 法');
  });

  it('短的英文创意 + 创建页带的单镜时长:仍判成英文 —— 修前被系统追加的那句中文要求压成中文', async () => {
    const idea = 'A cat wakes up';
    const r = await run({ idea, requirements: readCreationRequirements(idea, '5s') });
    expect(r.directorIdeas, '导演照旧收到创意 + 要求').toEqual([`${idea}\n默认单镜 5 秒。`]);
    expect(r.used).toBe('en');
    expect(r.stored).toBe('en');
  });

  it('对照:中文创意带同样的要求 → 中文', async () => {
    const idea = '一只猫醒来';
    const r = await run({ idea, requirements: readCreationRequirements(idea, '5s') });
    expect(r.directorIdeas).toEqual([`${idea}\n默认单镜 5 秒。`]);
    expect(r.used).toBe('zh');
  });

  it('广告片末镜补的号召语跟这次定下的语言走:中文创意、选了俄语 → 不补中文那句', async () => {
    h.script = { title: 'Кофе', synopsis: 's', shots: [{ shotNumber: 1, dialogue: 'Утро начинается здесь.' }, { shotNumber: 2, dialogue: 'Вкус, который будит город.' }] };
    const r = await run({ idea: '一支冷萃咖啡的广告片', language: 'ru' });
    expect(r.lastLine, '编剧之后确实走到了补号召语那一步').toBeTruthy();
    expect(r.lastLine).toContain('Вкус, который будит город.');
    expect(r.lastLine).toContain('Попробуйте сами!');
    expect(r.lastLine).not.toContain('心动');
  });

  it('对照:同一个中文广告创意、没选语言 → 补中文那句', async () => {
    h.script = { title: '冷萃', synopsis: 's', shots: [{ shotNumber: 1, dialogue: '清晨从这一杯开始。' }, { shotNumber: 2, dialogue: '唤醒整座城市的味道。' }] };
    const r = await run({ idea: '一支冷萃咖啡的广告片' });
    expect(r.lastLine).toContain('心动');
    expect(r.lastLine).not.toContain('Love it?');
  });

  it('续跑(跳过导演环节)没带语言:沿用项目行的俄语 —— 修前编排器手里没有创意,落到中文', async () => {
    const first = await run({ idea: RU_IDEA, language: 'ru' });
    expect(first.stored).toBe('ru');
    h.cp = { plan: { title: 't', genre: '科幻', characters: [], scenes: [] }, styleBibleUrl: 'https://img.test/bible.png' };
    const again = await run({ idea: RU_IDEA, projectId: first.projectId, resume: true });
    expect(again.directorIdeas, '确实没再走导演环节').toEqual([]);
    expect(again.used).toBe('ru');
    expect(again.stored).toBe('ru');
    expect(again.languageNotes).toHaveLength(1);
    expect(again.languageNotes[0]).toContain('沿用项目设置');
  });

  it('续跑的英文项目(当初没选、按文字判成英文):仍是英文,不因为跳过导演变成中文', async () => {
    const first = await run({ idea: EN_IDEA });
    expect(first.stored).toBe('en');
    h.cp = { plan: { title: 't', genre: '科幻', characters: [], scenes: [] }, styleBibleUrl: 'https://img.test/bible.png' };
    const again = await run({ idea: EN_IDEA, projectId: first.projectId, resume: true });
    expect(again.directorIdeas).toEqual([]);
    expect(again.used).toBe('en');
  });

  it('拉片复刻(也跳过导演环节)、英文梗概、没选语言:按梗概判成英文 —— 修前恒为中文', async () => {
    const replicaScript = { shots: [{ shotNumber: 1, characters: ['Mara'], sceneDescription: 'A dim corridor', dialogue: 'Who is there?' }] };
    const r = await run({ idea: EN_IDEA, replicaScript });
    expect(r.directorIdeas, '确实没走导演环节').toEqual([]);
    expect(r.used).toBe('en');
    expect(r.stored).toBe('en');
  });

  it('项目行记着俄语,这次没选:用俄语(整季生成里继承了语言的各集走的就是这条)', async () => {
    const projectId = await seedProjectRow('ru');
    const r = await run({ idea: ZH_IDEA, projectId });
    expect(r.used).toBe('ru');
    expect(r.stored).toBe('ru');
  });

  it('项目行记着俄语,这次明说换成日语:用日语,项目行也改成 ja', async () => {
    const projectId = await seedProjectRow('ru');
    const r = await run({ idea: ZH_IDEA, projectId, language: 'ja' });
    expect(r.used).toBe('ja');
    expect(r.stored).toBe('ja');
  });

  it('这次传了个不认识的语言:当作没选,沿用项目行', async () => {
    const projectId = await seedProjectRow('ko');
    const r = await run({ idea: ZH_IDEA, projectId, language: 'klingon' });
    expect(r.used).toBe('ko');
    expect(r.stored).toBe('ko');
  });

  it('这一版之前建的项目(没记语言)重跑:按文字判,并把结果补记进项目行', async () => {
    const projectId = await seedProjectRow();
    expect(await getProjectLanguage(projectId)).toBeNull();
    const r = await run({ idea: EN_IDEA, projectId });
    expect(r.used).toBe('en');
    expect(r.stored).toBe('en');
  });

  it('重跑时记语言那一步出错:不拦这次出片(编排器已经拿到语言),留一行日志', async () => {
    const projectId = await seedProjectRow('ru');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.failLanguageWrite = true;
    try {
      const r = await run({ idea: ZH_IDEA, projectId, language: 'ja' });
      expect(r.directorIdeas, '管线没有停在建项目那一步,走到了导演环节').toHaveLength(1);
      expect(r.used).toBe('ja');
      expect(warn.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('script_language write failed') && l.includes(projectId))).toBe(true);
      expect(error.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('Project creation failed'))).toBe(false);
    } finally {
      h.failLanguageWrite = false;
      warn.mockRestore();
      error.mockRestore();
    }
    expect(await getProjectLanguage(projectId), '那一次没写进去,项目行还是原来的').toBe('ru');
  });

  it('全新创建时记语言那一步出错:项目照样建成、照样出片,留一行日志', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.failLanguageWrite = true;
    let r: Awaited<ReturnType<typeof run>>;
    try {
      r = await run({ idea: ZH_IDEA, language: 'ru' });
      expect(r.directorIdeas, '管线没有停在建项目那一步,走到了导演环节').toHaveLength(1);
      expect(r.used).toBe('ru');
      expect(warn.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('script_language write failed') && l.includes(r.projectId))).toBe(true);
      expect(error.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('Project creation failed'))).toBe(false);
    } finally {
      h.failLanguageWrite = false;
      warn.mockRestore();
      error.mockRestore();
    }
    expect(await getProjectLanguage(r.projectId), '那一次没写进去').toBeNull();
  });

  it('项目行里是脏值(不是支持的语种):不采用,按文字判并改正', async () => {
    const projectId = await seedProjectRow();
    await setProjectLanguage(projectId, 'not-a-language');
    const r = await run({ idea: EN_IDEA, projectId });
    expect(r.used).toBe('en');
    expect(r.stored).toBe('en');
  });
});

it('新建项目绑定本次创作者，编排器记账与归属一致', async () => {
  const first = await pipelineUserId();
  const { projectId } = await run({ idea: '雨夜，两个陌生人在火车站相遇。' });
  const project = db.prepare('SELECT user_id FROM projects WHERE id = ?').get(projectId) as {user_id:string};
  expect(project.user_id).not.toBe(first);
  expect(h.instances[0].userId).toBe(project.user_id);
});

it('无项目也没有请求身份时停止，不使用数据库中的第一人', async () => {
  const events = vi.fn();
  await runCreatePipeline({idea:'雨夜的车站',projectId:nanoid()}, events);
  expect(events).toHaveBeenCalledWith('error',expect.objectContaining({code:'missing_actor'}));
});

it('persists creation style, restores it when resuming and honors explicit replacement', async () => {
  const { projectId } = await run({ idea: ZH_IDEA, style: 'Ink Wash' });
  expect(h.instances[0]?.userSelectedStyle).toBe('Ink Wash');
  h.cp = { plan: { title: 't', genre: '科幻', characters: [], scenes: [] }, styleBibleUrl: 'https://img.test/bible.png' };
  await run({ idea: ZH_IDEA, projectId, resume: true });
  expect(h.instances[0]?.userSelectedStyle).toBe('Ink Wash');
  expect(h.instances[0]?.styleKeywords).toContain('sumi-e');
  await run({ idea: ZH_IDEA, projectId, resume: true, style: 'Cyber Neon' });
  expect(h.instances[0]?.userSelectedStyle).toBe('Cyber Neon');
  const { getProject } = await import('@/lib/repos/project-repo');
  expect((await getProject(projectId))?.style_id).toBe('Cyber Neon');
}, 60000);
