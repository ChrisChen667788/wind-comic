/**
 * 项目记住自己的剧本语言(issue #2)。
 *
 * 创建时选的语言原来只随那一次请求交给编排器,`projects` 表没有这一列。这里锁:
 *   · 库里真的多了 `script_language` 这一列,SQLite 和给 PostgreSQL 的补列语句都有;
 *   · 这一列单独读写,库里没有它时(PG 部署升级后没跑迁移)读成「没记」、写不抛,别的错照抛;
 *   · 「这次出片用什么语言」「一句台词按什么语言配」「重新合成选哪份剧本、配音按什么语言」的判法。
 * 真跑各入口的用例在 project-language-routes / project-language-pipeline 两份里。
 */
import { describe, it, expect, vi } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({ failLanguageWrite: false }));

// 平时原样透传;只在某条用例里让「写 script_language」那一条语句报库连不上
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

import { db, now } from '@/lib/db';
import { exportPostgresColumnSync } from '@/lib/db-column-sync';
import {
  getProjectLanguage, setProjectLanguage, insertProjectFull, getProject, createProject,
  isMissingColumnError, withLanguageColumn, resetLanguageColumnWarning, recordProjectLanguage,
} from '@/lib/repos/project-repo';
import { insertEpisodeProject } from '@/lib/repos/series-repo';
import {
  parseStoredLanguage, resolveProductionLanguage, lineLanguage, primaryScriptLanguage, recomposeLineLanguage,
} from '@/lib/project-language';
import { matchLanguage, normalizeLanguage, detectLanguage, SUPPORTED_LANGUAGES, type TargetLanguage } from '@/lib/language-detect';
import { parseProjectContext, applyProjectContext, PROJECT_CONTEXT_COLUMNS } from '@/lib/orchestrator-project-context';
import { pickScriptAsset } from '@/lib/script-asset';
import { buildSeriesPlan } from '@/lib/series';
import { CONTRACTS } from '@/lib/consumer-gate/contracts';
import fs from 'node:fs';

const RU = 'Он медленно открыл дверь и замер на пороге.';
const JA = '彼女はゆっくりとドアを開けて、立ち止まった。';
const KO = '그녀는 천천히 문을 열고 멈춰 섰다.';
const ES = 'Ella abrió la puerta lentamente y se detuvo.';
const ZH = '她慢慢推开门,在门口停住了。';
const EN = 'She slowly opened the door and stopped.';

function seedUser(): string {
  const uid = `u-lang-${nanoid(8)}`;
  db.prepare(`INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)`)
    .run(uid, `${uid}@test.local`, 'x', uid, now());
  return uid;
}

describe('库里有 script_language 这一列', () => {
  it('SQLite:projects 表有这一列,可空、没有默认值(空 = 这一版之前建的项目)', () => {
    const cols = db.prepare(`PRAGMA table_info("projects")`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown }>;
    const col = cols.find((c) => c.name === 'script_language');
    expect(col, 'projects 表没有 script_language 列').toBeTruthy();
    expect(col!.type).toBe('TEXT');
    expect(col!.notnull).toBe(0);
    expect(col!.dflt_value).toBeNull();
  });

  it('PostgreSQL:补列语句里有它 —— 已经在跑的 PG 库重跑 pg:migrate 才拿得到', () => {
    const alters = exportPostgresColumnSync().split('\n');
    expect(alters).toContain('ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "script_language" TEXT;');
  });

  it('各重生入口取项目上下文的那条 SELECT 带上了它,而且执行得下去', () => {
    expect(PROJECT_CONTEXT_COLUMNS.split(',').map((c) => c.trim())).toContain('script_language');
    expect(() => db.prepare(`SELECT ${PROJECT_CONTEXT_COLUMNS} FROM projects LIMIT 1`).all()).not.toThrow();
  });
});

describe('仓库层:单独读写这一列', () => {
  it('建项目时带语言 → 读得回来;不带 → null', async () => {
    const uid = seedUser();
    const withLang = `pl-${nanoid(8)}`;
    const without = `pl-${nanoid(8)}`;
    await insertProjectFull({ id: withLang, userId: uid, title: 'ru', language: 'ru' });
    await insertProjectFull({ id: without, userId: uid, title: 'none' });
    expect(await getProjectLanguage(withLang)).toBe('ru');
    expect(await getProjectLanguage(without)).toBeNull();
  });

  it('之后可以改,也可以清空;项目不存在 → 写返回 false、读返回 null', async () => {
    const uid = seedUser();
    const pid = (await createProject({ userId: uid, title: 't' })).id;
    expect(await getProjectLanguage(pid)).toBeNull();
    expect(await setProjectLanguage(pid, 'ja')).toBe(true);
    expect(await getProjectLanguage(pid)).toBe('ja');
    expect(await setProjectLanguage(pid, null)).toBe(true);
    expect(await getProjectLanguage(pid)).toBeNull();
    expect(await setProjectLanguage(`no-such-${nanoid(6)}`, 'ja')).toBe(false);
    expect(await getProjectLanguage(`no-such-${nanoid(6)}`)).toBeNull();
  });

  it('记语言不动项目的其他列(单独一条 UPDATE,连 updated_at 都不碰)', async () => {
    const uid = seedUser();
    const pid = `pl-${nanoid(8)}`;
    await insertProjectFull({ id: pid, userId: uid, title: '原标题', aspect: '9:16', styleId: 'ink' });
    const before = await getProject(pid);
    await setProjectLanguage(pid, 'ko');
    const after = await getProject(pid);
    expect(after).toEqual(before);
    expect((db.prepare('SELECT style_id FROM projects WHERE id = ?').get(pid) as { style_id: string }).style_id).toBe('ink');
  });

  it('认得「没有这一列」的报错:SQLite 读、SQLite 写、PostgreSQL 三种说法', () => {
    expect(isMissingColumnError(new Error('no such column: script_language'), 'script_language')).toBe(true);
    expect(isMissingColumnError(new Error('table projects has no column named script_language'), 'script_language')).toBe(true);
    expect(isMissingColumnError(new Error('column "script_language" does not exist'), 'script_language')).toBe(true);
  });

  it('反面:别的错不算 —— 别的列不存在、表不存在、连不上库、空值', () => {
    expect(isMissingColumnError(new Error('no such column: aspect'), 'script_language')).toBe(false);
    expect(isMissingColumnError(new Error('relation "projects" does not exist'), 'script_language')).toBe(false);
    expect(isMissingColumnError(new Error('connect ECONNREFUSED 127.0.0.1:5432'), 'script_language')).toBe(false);
    expect(isMissingColumnError(new Error('script_language: value too long'), 'script_language')).toBe(false);
    expect(isMissingColumnError(null, 'script_language')).toBe(false);
  });

  it('库里没有这一列 → 用兜底值、不抛,并在日志里说该跑迁移;别的错原样抛出', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // 那行日志每个进程只打一次(模块里记着)—— 先复位,这条用例就不依赖谁先触发过
      resetLanguageColumnWarning();
      const missing = async () => { throw new Error('column "script_language" does not exist'); };
      expect(await withLanguageColumn(missing, 'fallback')).toBe('fallback');
      expect(warn.mock.calls.flat().join(' ')).toContain('pg:migrate');
      expect(await withLanguageColumn(missing, 'again')).toBe('again');
      expect(warn.mock.calls.filter((c) => c.join(' ').includes('script_language')), '同一个进程里只说一次').toHaveLength(1);
      const other = async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:5432'); };
      await expect(withLanguageColumn(other, 'fallback')).rejects.toThrow('ECONNREFUSED');
      expect(await withLanguageColumn(async () => 'real', 'fallback')).toBe('real');
    } finally {
      warn.mockRestore();
    }
  });

  it('这一列不在通用的项目列清单里 —— 没迁移的 PG 库上,项目列表和详情不能因为它整体失败', async () => {
    const uid = seedUser();
    const pid = `pl-${nanoid(8)}`;
    await insertProjectFull({ id: pid, userId: uid, title: 't', language: 'ru' });
    const row = await getProject(pid) as unknown as Record<string, unknown>;
    expect(Object.keys(row)).not.toContain('script_language');
    expect(Object.keys(row)).toContain('aspect');
  });
});

describe('列里的值 → 语种', () => {
  it('九个支持的语种码原样认;大小写和空白不计较', () => {
    for (const code of Object.keys(SUPPORTED_LANGUAGES)) expect(parseStoredLanguage(code), code).toBe(code);
    expect(parseStoredLanguage(' RU ')).toBe('ru');
  });

  it('空、auto、别名、不认识的值、不是字符串 → null(当作没记,各处照旧)', () => {
    for (const bad of [null, undefined, '', '  ', 'auto', 'русский', 'zh-CN', 'klingon', 0, 1, {}, ['ru']]) {
      expect(parseStoredLanguage(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('这次出片用什么语言:显式选的 > 项目记着的 > 按创意文字判', () => {
  it('显式选了(语种码、别名、母语名都算)→ 用它,盖过项目记着的', () => {
    expect(resolveProductionLanguage({ requested: 'ru', stored: 'ja', ideaText: ZH })).toEqual({ language: 'ru', source: 'requested' });
    expect(resolveProductionLanguage({ requested: 'Русский', stored: null, ideaText: ZH })).toEqual({ language: 'ru', source: 'requested' });
    expect(resolveProductionLanguage({ requested: '日语', stored: 'ru', ideaText: EN })).toEqual({ language: 'ja', source: 'requested' });
  });

  it('没显式选(不传、空、auto)→ 项目记着的,不看创意文字是什么语言', () => {
    for (const requested of [undefined, null, '', 'auto', 'AUTO']) {
      expect(resolveProductionLanguage({ requested, stored: 'ru', ideaText: EN }), String(requested))
        .toEqual({ language: 'ru', source: 'project' });
    }
  });

  it('选了个不认识的值 → 当作没选:项目记着的优先,没记再按文字判', () => {
    expect(resolveProductionLanguage({ requested: 'klingon', stored: 'ko', ideaText: EN })).toEqual({ language: 'ko', source: 'project' });
    expect(resolveProductionLanguage({ requested: 'klingon', stored: null, ideaText: EN })).toEqual({ language: 'en', source: 'detected' });
  });

  it('都没有 → 按创意文字判(和编排器自己判的结果一样)', () => {
    expect(resolveProductionLanguage({ ideaText: ZH })).toEqual({ language: 'zh', source: 'detected' });
    expect(resolveProductionLanguage({ ideaText: EN })).toEqual({ language: 'en', source: 'detected' });
    expect(resolveProductionLanguage({ stored: 'not-a-language', ideaText: EN })).toEqual({ language: 'en', source: 'detected' });
    expect(resolveProductionLanguage({ ideaText: RU }).language).toBe(detectLanguage(RU));
  });

  it('请求里的语言不是字符串(数字、对象)→ 不当作选了', () => {
    expect(resolveProductionLanguage({ requested: 5, stored: 'ru', ideaText: EN }).source).toBe('project');
    expect(resolveProductionLanguage({ requested: { code: 'ja' }, stored: null, ideaText: EN }).source).toBe('detected');
  });
});

describe('认语种:matchLanguage,以及 normalizeLanguage 行为不变', () => {
  it('认得 → 语种;auto / 空 / 不认识 → null', () => {
    expect(matchLanguage('ja')).toBe('ja');
    expect(matchLanguage(' Deutsch ')).toBe('de');
    expect(matchLanguage('葡语')).toBe('pt');
    for (const none of [null, undefined, '', 'auto', 'klingon']) expect(matchLanguage(none), String(none)).toBeNull();
  });

  it('normalizeLanguage:认得用它,否则按文字判 —— 和改之前逐例相同', () => {
    expect(normalizeLanguage('ru', ZH)).toBe('ru');
    expect(normalizeLanguage('auto', EN)).toBe('en');
    expect(normalizeLanguage('', ZH)).toBe('zh');
    expect(normalizeLanguage('klingon', EN)).toBe('en');
    expect(normalizeLanguage(null, null)).toBe('zh');
  });
});

describe('一句台词按什么语言配', () => {
  it('项目语言和这句文字对得上 → 项目语言', () => {
    const cases: Array<[TargetLanguage, string]> = [['ru', RU], ['ja', JA], ['ko', KO], ['es', ES]];
    for (const [lang, text] of cases) expect(lineLanguage(lang, text), lang).toBe(lang);
  });

  it('西班牙文这类和英文同字母的:按文字只判得出英文,项目语言才分得开', () => {
    expect(detectLanguage(ES), '对照:按文字判').toBe('en');
    expect(lineLanguage('es', ES)).toBe('es');
    expect(lineLanguage(null, ES)).toBe('en');
  });

  it('项目没记语言 → 按文字判,和以前一样', () => {
    for (const text of [RU, JA, KO, ES, ZH, EN]) {
      expect(lineLanguage(null, text)).toBe(detectLanguage(text));
      expect(lineLanguage(undefined, text)).toBe(detectLanguage(text));
    }
  });

  it('对不上(这句来自翻译稿)→ 仍按文字判,不拿项目语言硬套', () => {
    expect(lineLanguage('zh', EN)).toBe('en'); // 中文项目的英文翻译稿
    expect(lineLanguage('ru', ZH)).toBe('zh'); // 俄语项目里混进的中文句
    expect(lineLanguage('ja', EN)).toBe('en');
  });

  it('句子里外文品牌名更长,但有项目语言自己的文字 → 还是项目语言', () => {
    const cases: Array<[TargetLanguage, string]> = [
      ['zh', 'iPhone 17 Pro Max 来了'], ['ru', 'iPhone 17 Pro Max уже здесь'], ['ko', 'iPhone 17 Pro Max 왔다'], ['es', 'Bienvenidos a 上海'],
    ];
    for (const [lang, text] of cases) {
      expect(detectLanguage(text), `对照:${text} 只按文字判是英文`).toBe('en');
      expect(lineLanguage(lang, text), text).toBe(lang);
    }
  });

  it('很短的句子(拟声、感叹)分不出文种 → 跟项目语言', () => {
    expect(lineLanguage('ru', 'Да!')).toBe('ru');
    expect(lineLanguage('zh', 'OK!')).toBe('zh');
    expect(detectLanguage('OK!'), '对照:按文字判').toBe('en');
  });
});

describe('重新合成:选哪份剧本、配音按什么语言', () => {
  const rows = [{ name: '剧本', data: 'main' }, { name: 'script-en', data: 'en' }, { name: 'script-original', data: 'bak' }];

  it('主稿语言:项目记了就是它,没记按原来的假定(中文)', () => {
    expect(primaryScriptLanguage('ru')).toBe('ru');
    expect(primaryScriptLanguage(null)).toBe('zh');
    expect(primaryScriptLanguage(undefined)).toBe('zh');
  });

  it('要的语言就是主稿语言 → 用主稿,不算回退(俄语项目传 ru 原来会报「没有 ru 版剧本」)', () => {
    const pick = pickScriptAsset(rows, 'ru', 'ru');
    expect(pick.row?.data).toBe('main');
    expect(pick.fellBack).toBe(false);
    expect(pickScriptAsset(rows, 'ru').fellBack, '对照:不告诉它主稿语言').toBe(true);
  });

  it('俄语项目要中文版:去找 script-zh,没有 → 退回主稿并如实说回退了(原来把主稿当中文直接用)', () => {
    const pick = pickScriptAsset(rows, 'zh', 'ru');
    expect(pick.row?.data).toBe('main');
    expect(pick.fellBack).toBe(true);
    expect(pick.requested).toBe('zh');
    const withZh = pickScriptAsset([...rows, { name: 'script-zh', data: 'zh' }], 'zh', 'ru');
    expect(withZh.row?.data).toBe('zh');
    expect(withZh.fellBack).toBe(false);
  });

  it('不传主稿语言 → 和以前逐例相同(zh 或空 = 主稿;别的语种找翻译稿)', () => {
    expect(pickScriptAsset(rows, 'zh')).toEqual(pickScriptAsset(rows, 'zh', null));
    expect(pickScriptAsset(rows, undefined).row?.data).toBe('main');
    expect(pickScriptAsset(rows, 'zh').row?.data).toBe('main');
    expect(pickScriptAsset(rows, 'zh').fellBack).toBe(false);
    expect(pickScriptAsset(rows, 'en').row?.data).toBe('en');
    expect(pickScriptAsset(rows, 'ja').fellBack).toBe(true);
  });

  it('项目语言改过、主稿还是旧语言 → 以主稿台词为准,「用俄语合成」才会去找刚出的俄文稿', () => {
    expect(primaryScriptLanguage('ru', [ZH, '谁在那里?马上回答我!'])).toBe('zh');
    expect(primaryScriptLanguage('ru', [RU]), '对得上就是项目语言').toBe('ru');
    expect(primaryScriptLanguage('es', [ES]), '西班牙文按文字判是英文,但对得上项目语言').toBe('es');
    expect(primaryScriptLanguage('ru', ['Да!']), '台词太少不下结论').toBe('ru');
    expect(primaryScriptLanguage(null, [RU]), '项目没记:沿用原来的假定').toBe('zh');
    const withRu = [...rows, { name: 'script-ru', data: 'ru' }];
    expect(pickScriptAsset(withRu, 'ru', primaryScriptLanguage('ru', [ZH])).row?.data).toBe('ru');
  });

  it('配音语言:请求指定了认得的语言、台词也是 → 用请求的', () => {
    expect(recomposeLineLanguage({ requested: 'en', projectLanguage: 'ru' }, EN)).toBe('en');
    expect(recomposeLineLanguage({ requested: 'en', projectLanguage: null }, EN)).toBe('en');
    expect(recomposeLineLanguage({ requested: '日语', projectLanguage: 'zh' }, JA)).toBe('ja');
    expect(recomposeLineLanguage({ requested: 'es', projectLanguage: 'zh' }, ES)).toBe('es');
  });

  it('配音语言:请求没指定(不传、空、auto、不认识)→ 项目语言', () => {
    for (const requested of [undefined, null, '', 'auto', 'klingon', 7]) {
      expect(recomposeLineLanguage({ requested, projectLanguage: 'es' }, ES), String(requested)).toBe('es');
    }
  });

  it('配音语言:要的翻译稿没有、退回了主稿 → 按项目语言配,不按请求的', () => {
    expect(recomposeLineLanguage({ requested: 'fr', projectLanguage: 'es', scriptFellBack: true }, ES)).toBe('es');
    expect(recomposeLineLanguage({ requested: 'fr', projectLanguage: 'es', scriptFellBack: false }, ES), '没退回就用请求的').toBe('fr');
  });

  it('**台词明显是另一种语言 → 按台词念**(项目语言改过、剧本没重写;修前会用俄语嗓念中文)', () => {
    expect(recomposeLineLanguage({ requested: undefined, projectLanguage: 'ru' }, ZH)).toBe('zh');
    expect(recomposeLineLanguage({ requested: 'ru', projectLanguage: 'ru' }, ZH)).toBe('zh');
    expect(recomposeLineLanguage({ requested: 'zh', projectLanguage: 'ru', scriptFellBack: true }, ZH)).toBe('zh');
    expect(recomposeLineLanguage({ requested: 'en', projectLanguage: null, scriptFellBack: true }, RU)).toBe('ru');
  });

  it('项目没记语言、请求也没给 → 按这句台词判', () => {
    for (const requested of [undefined, '', 'auto', 'klingon']) {
      expect(recomposeLineLanguage({ requested, projectLanguage: null }, RU), String(requested)).toBe('ru');
      expect(recomposeLineLanguage({ requested, projectLanguage: null }, ZH), String(requested)).toBe('zh');
    }
  });
});

describe('项目上下文:剧本语言也贯通给编排器', () => {
  const sink = () => ({
    setUserStyle: vi.fn(), setPrimaryCharacterRef: vi.fn(), setLockedCharacters: vi.fn(), setAspect: vi.fn(), setTargetLanguage: vi.fn(),
  });

  it('项目行记了语言 → 解析出来,并交给编排器', () => {
    const ctx = parseProjectContext({ script_language: 'ru' });
    expect(ctx.language).toBe('ru');
    const orch = sink();
    const applied = applyProjectContext(orch, ctx);
    expect(orch.setTargetLanguage).toHaveBeenCalledExactlyOnceWith('ru');
    expect(applied.language).toBe('ru');
  });

  it('反面:没记、或记的不是支持的语种 → 不碰编排器(它照旧自己判)', () => {
    for (const raw of [null, undefined, '', 'auto', 'klingon']) {
      const ctx = parseProjectContext({ style_id: 's', script_language: raw as string | null });
      expect(ctx.language, String(raw)).toBeUndefined();
      const orch = sink();
      const applied = applyProjectContext(orch, ctx);
      expect(orch.setTargetLanguage, String(raw)).not.toHaveBeenCalled();
      expect(applied.language).toBeNull();
      expect(orch.setUserStyle).toHaveBeenCalledWith('s');
    }
  });
});

describe('系列:后续各集继承锚点集的语言', () => {
  const episodes = [{ premise: '第一幕' }, { premise: '第二幕' }];

  it('锚点集记了语言 → 每一集的建档规格都带上', () => {
    const specs = buildSeriesPlan({ seriesId: 's1', seriesTitle: '系列', episodes, anchor: { aspect: '9:16', language: 'ru' }, startEpisode: 2 });
    expect(specs.map((s) => s.language)).toEqual(['ru', 'ru']);
  });

  it('反面:锚点集没记、或没有锚点集 → null(不记)', () => {
    expect(buildSeriesPlan({ seriesId: 's1', seriesTitle: '系列', episodes, anchor: { aspect: '9:16' } }).map((s) => s.language)).toEqual([null, null]);
    expect(buildSeriesPlan({ seriesId: 's1', seriesTitle: '系列', episodes }).map((s) => s.language)).toEqual([null, null]);
  });
});

describe('以后新加的配音入口也得走同一个口', () => {
  const contract = CONTRACTS.find((c) => c.id === 'tts-language-must-follow-project');

  it('消费方门禁里登记了这条契约,没有例外', () => {
    expect(contract, '契约没登记').toBeTruthy();
    expect(contract!.allow).toEqual([]);
    expect(contract!.scope).toEqual(expect.arrayContaining(['app/', 'lib/', 'services/']));
  });

  it('拦得住修之前三处的写法,放行现在的写法', () => {
    expect(contract!.forbid.test('const _lang = ttsLangCode(detectLanguage(s.dialogue!));')).toBe(true);
    expect(contract!.forbid.test('language: ttsLangCode(detectLanguage(shot.text)), speed')).toBe(true);
    expect(contract!.forbid.test('ttsLangCode( detectLanguage(text))')).toBe(true);
    expect(contract!.forbid.test('ttsLangCode(lineLanguage(projectLanguage, text))')).toBe(false);
    expect(contract!.forbid.test('ttsLangCode(ctx.targetLanguage())')).toBe(false);
    expect(contract!.forbid.test('ttsLangCode(recomposeLineLanguage({ requested }, line))')).toBe(false);
  });
});

describe('部署文档和代码说的是同一件事', () => {
  const doc = fs.readFileSync('docs/DEPLOYMENT.md', 'utf-8');

  it('文档里引的那行日志,就是代码真打出来的那一行', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      resetLanguageColumnWarning();
      await withLanguageColumn(async () => { throw new Error('column "script_language" does not exist'); }, null);
      const line = warn.mock.calls.map((c) => c.join(' ')).find((l) => l.includes('script_language'));
      expect(line, '代码没打出这行日志').toBeTruthy();
      expect(doc).toContain(line!);
    } finally {
      warn.mockRestore();
    }
  });

  it('写明了 PostgreSQL 升级后要重跑迁移,以及这一版之前建的项目行为不变', () => {
    expect(doc).toContain('PostgreSQL 要在升级后手动重跑一次 `npm run pg:migrate`');
    expect(doc).toContain('这一版之前建的项目');
    expect(doc).toContain('`projects.script_language`');
  });
});

describe('记语言失败不拦创建', () => {
  it('项目行已经落库、记语言那一步出错(不是缺列)→ 建项目照样成功,留一行日志', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const uid = seedUser();
    const pid = `pl-${nanoid(8)}`;
    h.failLanguageWrite = true;
    try {
      const row = await insertProjectFull({ id: pid, userId: uid, title: 't', language: 'ru' });
      expect(row.id).toBe(pid);
      expect(warn.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('script_language write failed') && l.includes(pid))).toBe(true);
      await expect(setProjectLanguage(pid, 'ru'), '要知道写没写成的调用方用它,它照常抛').rejects.toThrow('ECONNREFUSED');
      expect(await recordProjectLanguage(pid, 'ru'), '尽力记下的那个不抛,返回 false').toBe(false);
    } finally {
      h.failLanguageWrite = false;
      warn.mockRestore();
    }
    expect(await getProjectLanguage(pid), '那一次确实没写进去').toBeNull();
    expect(await setProjectLanguage(pid, 'ru'), '库恢复后照常能写').toBe(true);
  });
});

describe('记语言失败也不拦建集', () => {
  it('建系列的后续集:项目行落库后记语言那一步出错 → 这一集照样建成,留一行日志', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const uid = seedUser();
    const seriesId = `series-${nanoid(8)}`;
    const [spec] = buildSeriesPlan({ seriesId, seriesTitle: '系列', episodes: [{ premise: '第二集' }], anchor: { aspect: '9:16', language: 'ru' }, startEpisode: 2 });
    const id = `${seriesId}-ep2`;
    h.failLanguageWrite = true;
    try {
      await expect(insertEpisodeProject({ id, userId: uid, spec })).resolves.toBeUndefined();
      expect(warn.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('script_language write failed') && l.includes(id))).toBe(true);
    } finally {
      h.failLanguageWrite = false;
      warn.mockRestore();
    }
    expect((await getProject(id))?.title, '这一集的项目行在').toBe(spec.title);
    expect(await getProjectLanguage(id), '那一次确实没写进去').toBeNull();
  });

  it('对照:库正常时,后续集记下锚点集的语言;锚点集没记 → 不写、也不留日志', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const uid = seedUser();
      const seriesId = `series-${nanoid(8)}`;
      const [withLang] = buildSeriesPlan({ seriesId, seriesTitle: '系列', episodes: [{ premise: '二' }], anchor: { language: 'ru' }, startEpisode: 2 });
      const [without] = buildSeriesPlan({ seriesId, seriesTitle: '系列', episodes: [{ premise: '三' }], anchor: {}, startEpisode: 3 });
      await insertEpisodeProject({ id: `${seriesId}-ep2`, userId: uid, spec: withLang });
      await insertEpisodeProject({ id: `${seriesId}-ep3`, userId: uid, spec: without });
      expect(await getProjectLanguage(`${seriesId}-ep2`)).toBe('ru');
      expect(await getProjectLanguage(`${seriesId}-ep3`)).toBeNull();
      expect(await recordProjectLanguage(`${seriesId}-ep3`, null)).toBe(false);
      expect(warn.mock.calls.filter((c) => c.join(' ').includes('script_language'))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});
