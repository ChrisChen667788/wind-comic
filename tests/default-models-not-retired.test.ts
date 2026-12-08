/**
 * 代码里写死的型号,不能是厂商已经下线的。
 *
 * 清单在 `lib/model-retirements.ts`(来由也写在那里)。这条测试把仓库里受 git 管的源码(测试和 e2e 除外)
 * **解析**一遍,取出所有字符串字面量,再和清单比:
 *   · 字面量等于某个已停服的型号 ID → 红,除非那个文件登记在该型号的 allowedIn 里并写了原因;
 *   · 环境变量示例文件(`.env.example`、`deploy/.env.example`)里 `XXX=值` 的值等于已停服的型号 → 红
 *     (用户是照着这些文件抄配置的;注释掉的示例行也算,人会把它取消注释)。
 *
 * 管不到的:字面量只是一个更长的字符串的一部分(逗号分隔的型号列表、拼接、带插值的模板字符串)、
 * 网关自己起的型号名、存在数据库或用户配置里的型号。
 *
 * 用解析而不是文本搜索:注释里、报错文案里提到一个旧型号是正常的,只有它作为一个值出现才算数。
 *
 * 清单里 `deprecated`(已公告停服日、还没到)的型号现在不红;到了那一天这条测试会自己变红 ——
 * 那正是它的用处:provider 报错只会落到下一家,不会有别的东西提醒我们。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { MODEL_RETIREMENTS, retirementOf, isShutDown, type ModelRetirement } from '@/lib/model-retirements';
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/image-providers/openai-gpt-image';
import {
  API_CONFIG, DEFAULT_FALLBACK_MODEL, DEFAULT_MINIMAX_TTS_MODEL, DEFAULT_VISION_FALLBACK_MODEL, DEFAULT_SEEDREAM_MODEL, DEFAULT_OPENROUTER_MODEL,
} from '@/lib/config';
import { resolveVisionFallbacks } from '@/lib/shot-quality-gate';

const ROOT = process.cwd();
const TODAY = new Date().toISOString().slice(0, 10);
const SELF = 'lib/model-retirements.ts';

/**
 * 受 git 管的源码文件:整个仓库,不含测试、e2e 和类型声明。
 * 第一版只扫 lib / services / app / scripts / components 五个目录,hooks/、stores/、根目录的配置文件都漏在外面
 * —— 当时那些地方没有型号,但「没扫到」和「扫了没有」不该是一回事。
 */
function sourceFiles(): string[] {
  const out = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf-8', maxBuffer: 1 << 26 });
  return out.split('\n').filter((f) => /\.(ts|tsx|mjs|cjs|js)$/.test(f) && !/^(tests|e2e)\//.test(f) && !/\.test\.|\.d\.ts$/.test(f));
}

/** 环境变量示例文件 */
function envExampleFiles(): string[] {
  const out = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf-8', maxBuffer: 1 << 26 });
  return out.split('\n').filter((f) => /(^|\/)\.env(\.[\w-]+)*\.example$/.test(f));
}

/** 示例文件里的 `KEY=值`(注释掉的示例行也取;值为空的不取) */
function envExampleValues(file: string): Array<{ key: string; value: string; line: number }> {
  const out: Array<{ key: string; value: string; line: number }> = [];
  fs.readFileSync(path.join(ROOT, file), 'utf-8').split('\n').forEach((raw, i) => {
    const m = /^#?\s*([A-Z][A-Z0-9_]*)=([^\s#]+)/.exec(raw.trim());
    if (m) out.push({ key: m[1], value: m[2].replace(/^["']|["']$/g, ''), line: i + 1 });
  });
  return out;
}

/** 一个文件里所有的字符串字面量(含不带插值的模板字符串)及行号 */
function stringLiterals(file: string): Array<{ text: string; line: number }> {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false, kind);
  const found: Array<{ text: string; line: number }> = [];
  const walk = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      found.push({ text: n.text, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1 });
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return found;
}

/** 全部源码里,等于清单上某个型号的字面量 */
function hits(): Array<{ file: string; line: number; m: ModelRetirement }> {
  const out: Array<{ file: string; line: number; m: ModelRetirement }> = [];
  for (const file of sourceFiles()) {
    if (file === SELF) continue;
    for (const lit of stringLiterals(file)) {
      const m = retirementOf(lit.text);
      if (m) out.push({ file, line: lit.line, m });
    }
  }
  return out;
}

describe('清单本身', () => {
  it('每条都有厂商页面、读取日期,日期是真实日期;ID 不重复', () => {
    expect(MODEL_RETIREMENTS.length).toBeGreaterThan(10);
    const seen = new Set<string>();
    for (const m of MODEL_RETIREMENTS) {
      expect(m.source, m.id).toMatch(/^https:\/\//);
      expect(m.checkedOn, m.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (m.on) expect(new Date(`${m.on}T00:00:00Z`).toISOString().slice(0, 10), m.id).toBe(m.on);
      if (m.status === 'deprecated') expect(m.on, `${m.id}:deprecated 必须写停服日,否则它永远不会变红`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(seen.has(m.id.toLowerCase()), `${m.id} 重复登记`).toBe(false);
      seen.add(m.id.toLowerCase());
      for (const a of m.allowedIn ?? []) {
        expect(fs.existsSync(path.join(ROOT, a.file)), `${m.id} 的 allowedIn 指向不存在的文件 ${a.file}`).toBe(true);
        expect(a.why.length, `${m.id} 在 ${a.file} 被放行要写清原因`).toBeGreaterThan(8);
      }
    }
  });

  it('查询不分大小写;已停服的判定:retired 一律算,deprecated 到停服日当天才算', () => {
    expect(retirementOf('GPT-IMAGE-1')?.id).toBe('gpt-image-1');
    expect(retirementOf('gpt-image-2.6-flare')).toBeUndefined();
    const dep: ModelRetirement = { id: 'x', vendor: 'v', status: 'deprecated', on: '2027-02-10', source: 'https://x', checkedOn: '2026-12-07' };
    expect(isShutDown(dep, '2027-02-09')).toBe(false);
    expect(isShutDown(dep, '2027-02-10')).toBe(true);
    expect(isShutDown({ ...dep, status: 'retired', on: '' }, '2020-01-01')).toBe(true);
  });
});

describe('源码里没有把已停服的型号当值用', () => {
  const all = hits();

  it('扫描真的在工作:扫到了几百个文件,也认得出清单上的型号(防「什么都没扫到所以全绿」)', () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(500);
    // 五个主目录之外的也在扫描范围里(hooks/、stores/、根目录配置)
    expect(files.some((f) => f.startsWith('hooks/'))).toBe(true);
    expect(files.some((f) => !f.includes('/'))).toBe(true);
    expect(files.some((f) => f.startsWith('tests/') || f.startsWith('e2e/'))).toBe(false);
    // 作曲那条路里的 music-2.6 是登记放行的 —— 它必须被扫到,否则说明扫描本身瞎了
    expect(all.some((h) => h.m.id === 'music-2.6'), '应当扫到作曲代码里的 music-2.6').toBe(true);
    const sample = stringLiterals('lib/model-retirements.ts').map((l) => l.text);
    expect(sample).toContain('gpt-image-1');
  });

  it('已停服的型号只出现在登记放行的文件里', () => {
    const bad = all
      .filter((h) => isShutDown(h.m, TODAY))
      .filter((h) => !(h.m.allowedIn ?? []).some((a) => a.file === h.file))
      .map((h) => `${h.file}:${h.line} 用了 ${h.m.id}(${h.m.vendor} ${h.m.on || '已'}下线${h.m.replacement ? `,换成 ${h.m.replacement}` : ''})`);
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('登记放行的文件里确实还有那个型号(放行条目过期了就删掉,别留着)', () => {
    for (const m of MODEL_RETIREMENTS) {
      for (const a of m.allowedIn ?? []) {
        expect(all.some((h) => h.m.id === m.id && h.file === a.file), `${m.id} 登记放行于 ${a.file},但那里已经没有它了`).toBe(true);
      }
    }
  });

  it('已公告停服日、还在用的型号:就是下面这几个(多了一个或少了一个都要来这里改,等于逼人看一眼)', () => {
    const upcoming = [...new Set(all.filter((h) => h.m.status === 'deprecated' && !isShutDown(h.m, TODAY)).map((h) => `${h.m.id} → ${h.m.on}`))].sort();
    expect(upcoming).toEqual(['google/gemini-2.5-flash-image → 2027-03-15', 'gpt-4o-mini-tts → 2027-01-06']);
  });

  it('环境变量示例文件真的被读到了:两份都在,而且取得出已知的示例值(含注释掉的那种)', () => {
    expect(envExampleFiles().sort()).toEqual(['.env.example', 'deploy/.env.example']);
    const root = envExampleValues('.env.example');
    expect(root.length).toBeGreaterThan(40);
    expect(root).toContainEqual(expect.objectContaining({ key: 'OPENAI_IMAGE_MODEL', value: 'gpt-image-2.6-flare' }));
    expect(root).toContainEqual(expect.objectContaining({ key: 'MINIMAX_VIDEO_MODEL', value: 'MiniMax-H3' })); // 这一行是注释掉的示例
    expect(envExampleValues('deploy/.env.example')).toContainEqual(expect.objectContaining({ key: 'OPENAI_MODEL' }));
  });

  it('环境变量示例文件里的示例值不是已停服的型号', () => {
    const bad: string[] = [];
    for (const file of envExampleFiles()) {
      for (const v of envExampleValues(file)) {
        const r = retirementOf(v.value);
        if (r && isShutDown(r, TODAY)) bad.push(`${file}:${v.line} ${v.key}=${v.value}(${r.vendor} ${r.on || '已'}下线)`);
      }
    }
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('环境变量示例文件里已公告停服日的示例值:就是下面这几个(到了那天上一条会红)', () => {
    const upcoming: string[] = [];
    for (const file of envExampleFiles()) {
      for (const v of envExampleValues(file)) {
        const r = retirementOf(v.value);
        if (r && !isShutDown(r, TODAY)) upcoming.push(`${file} ${v.key}=${v.value} → ${r.on}`);
      }
    }
    expect(upcoming.sort()).toEqual([
      '.env.example OPENAI_MODEL=gpt-4o-mini → 2027-01-14',
      'deploy/.env.example OPENAI_MODEL=gpt-4o → 2027-01-14',
    ]);
  });
});

describe('这一轮改掉的几个默认值', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('GPT Image 的默认型号不在清单上', () => {
    expect(retirementOf(DEFAULT_GPT_IMAGE_MODEL)).toBeUndefined();
  });

  it('兜底文本模型、MiniMax 配音的默认型号不在清单上', () => {
    expect(retirementOf(DEFAULT_FALLBACK_MODEL)).toBeUndefined();
    expect(retirementOf(DEFAULT_MINIMAX_TTS_MODEL)).toBeUndefined();
    // 本机或 CI 上设了 LLM_FALLBACK_MODEL 的话,getter 读到的是那个值而不是代码里的默认 —— 先清掉再读
    vi.stubEnv('LLM_FALLBACK_MODEL', '');
    expect(API_CONFIG.openai.fallbackModel).toBe(DEFAULT_FALLBACK_MODEL);
  });

  it('视觉质检兜底:只配了 MiniMax key 时,用的是一个在役的、能看图的型号', () => {
    const chain = resolveVisionFallbacks({ MINIMAX_API_KEY: 'k' } as unknown as NodeJS.ProcessEnv);
    expect(chain).toHaveLength(1);
    expect(retirementOf(chain[0].model)).toBeUndefined();
    expect(chain[0].model).not.toMatch(/^abab/i);
    expect(chain[0].model).toBe(DEFAULT_VISION_FALLBACK_MODEL);
  });

  it('视觉质检兜底:显式配了地址和 key、没写型号时,落到的也是在役型号;写了型号就用写的', () => {
    const explicit = { VISION_FALLBACK_BASE_URL: 'https://x/v1', VISION_FALLBACK_API_KEY: 'k' };
    const [first] = resolveVisionFallbacks(explicit as unknown as NodeJS.ProcessEnv);
    expect(retirementOf(first.model)).toBeUndefined();
    const [named] = resolveVisionFallbacks({ ...explicit, VISION_FALLBACK_MODEL: 'my-vision-model' } as unknown as NodeJS.ProcessEnv);
    expect(named.model).toBe('my-vision-model');
  });

  it('OpenRouter 兜底档:没设 OPENROUTER_MODEL 时用的是在役型号;设了就用设的', () => {
    vi.stubEnv('OPENROUTER_MODEL', '');
    expect(API_CONFIG.openai.openrouterModel).toBe(DEFAULT_OPENROUTER_MODEL);
    expect(retirementOf(API_CONFIG.openai.openrouterModel)).toBeUndefined();
    vi.stubEnv('OPENROUTER_MODEL', 'some/other-model');
    expect(API_CONFIG.openai.openrouterModel).toBe('some/other-model');
  });

  it('Seedream 的默认型号不在清单上,而且是火山下线公告里给 4.5 指定的替换型号', () => {
    expect(retirementOf(DEFAULT_SEEDREAM_MODEL)).toBeUndefined();
    expect(retirementOf('doubao-seedream-4-5-251128')?.replacement).toBe(DEFAULT_SEEDREAM_MODEL);
  });
});
