/**
 * 一个项目的 script 资产可以有好几条:主稿「剧本」、「出海多语版」的翻译稿(script-en)、原稿备份(script-original)。
 * 凡是「读这个项目的剧本」的地方都得读主稿 —— 口径只有一份:lib/script-asset。
 *
 * 修前各处各取各的:有的取第一条,有的取最近改过的一条,续跑读断点取**最后**一条(正是后插入的翻译稿)。
 * 出过多语版的项目一续跑,就拿着外文稿往下做,并写回「剧本」。
 * 每条都真跑、真库,主稿先插入和翻译稿先插入两种次序都试。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const h = vi.hoisted(() => ({ uid: 'u-script-readers' }));
vi.mock('@/app/api/auth/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/api/auth/lib')>()),
  getUserFromRequest: () => ({ sub: h.uid }),
}));

import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { createProject } from '@/lib/repos/project-repo';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { loadCheckpoints } from '@/lib/pipeline-checkpoints';
import { getLatestPacingReport } from '@/lib/pacing-feedback';
import { loadDialogueShots } from '@/lib/voice-retake';
import { CONTRACTS } from '@/lib/consumer-gate/contracts';

const MAIN = ['他慢慢推开门。', '谁在那里?'];
const EN = ['He slowly opened the door.', 'Who is there?'];
const doc = (tag: string, lines: string[]) => ({
  title: tag, pacingReport: { tag }, latestPolish: { summary: tag },
  shots: lines.map((dialogue, i) => ({ shotNumber: i + 1, dialogue, duration: 4, characters: ['甲'] })),
});

/** order:哪条先插入。翻译稿和备份的 updated_at 一律更新(它们是后来才出的)。 */
async function seed(order: 'main-first' | 'translation-first'): Promise<string> {
  const pid = (await createProject({ userId: h.uid, title: `readers ${order}`, description: 'd', coverUrls: [] })).id;
  const main = () => createAsset({ projectId: pid, type: 'script', name: '剧本', data: doc('主稿', MAIN) });
  const rest = async () => {
    await createAsset({ projectId: pid, type: 'script', name: 'script-en', data: doc('英文稿', EN) });
    await createAsset({ projectId: pid, type: 'script', name: 'script-original', data: doc('备份', ['备份台词一。', '备份台词二。']) });
  };
  if (order === 'main-first') { await main(); await rest(); } else { await rest(); await main(); }
  db.prepare(`UPDATE project_assets SET updated_at = ? WHERE project_id = ? AND name = '剧本'`).run('2026-01-01T00:00:00.000Z', pid);
  db.prepare(`UPDATE project_assets SET updated_at = ? WHERE project_id = ? AND name <> '剧本'`).run('2026-06-01T00:00:00.000Z', pid);
  return pid;
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (p: string) => `http://localhost${p}`;

beforeAll(() => {
  db.prepare(`INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)`)
    .run(h.uid, `${h.uid}@test.local`, 'x', '读剧本', now());
});

describe.each(['main-first', 'translation-first'] as const)('读的是主稿 · %s', (order) => {
  it('**续跑读断点**(修前取最后一条)', async () => {
    const cp = await loadCheckpoints(await seed(order));
    expect(cp.script?.title).toBe('主稿');
    expect(cp.script?.shots.map((s: { dialogue: string }) => s.dialogue)).toEqual(MAIN);
  });

  it('单句重录的台词清单、上一次的节奏报告', async () => {
    const pid = await seed(order);
    expect((await loadDialogueShots(pid)).map((s) => s.text)).toEqual(MAIN);
    expect(await getLatestPacingReport(pid)).toEqual({ tag: '主稿' });
  });

  it('**时间线:显示主稿台词,调顺序写进主稿、不动翻译稿**(修前取最近改过的一条)', async () => {
    const pid = await seed(order);
    const { GET, POST } = await import('@/app/api/projects/[id]/timeline/route');
    const got = await (await GET(new Request(url(`/api/projects/${pid}/timeline`)) as never, params(pid))).json();
    expect(got.shots.map((s: { dialogue: string }) => s.dialogue)).toEqual(MAIN);
    const res = await POST(new Request(url(`/api/projects/${pid}/timeline`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shotOrder: [2, 1] }),
    }) as never, params(pid));
    expect(res.status).toBe(200);
    const rows = await listAssetsByType(pid, 'script');
    const linesOf = (name: string) => JSON.parse(rows.find((r) => r.name === name)!.data!).shots.map((s: { dialogue: string }) => s.dialogue);
    expect(linesOf('剧本')).toEqual([...MAIN].reverse());
    expect(linesOf('script-en'), '翻译稿没被改').toEqual(EN);
  });

  it('导出剧本文本', async () => {
    const pid = await seed(order);
    const { GET } = await import('@/app/api/projects/[id]/export/route');
    const res = await GET(new NextRequest(url(`/api/projects/${pid}/export?type=script`)), params(pid));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(MAIN[0]);
    expect(text).not.toContain(EN[0]);
  });

  it('项目列表的就绪度取自主稿的润色记录', async () => {
    const pid = await seed(order);
    const { GET } = await import('@/app/api/projects/route');
    const list = await (await GET(new Request(url('/api/projects')) as never)).json();
    const items = Array.isArray(list) ? list : (list.projects ?? list.items);
    const mine = items.find((p: { id: string }) => p.id === pid);
    expect(JSON.stringify(mine)).toContain('主稿');
    expect(JSON.stringify(mine)).not.toContain('英文稿');
    expect(JSON.stringify(mine)).not.toContain('备份');
  });
});

describe('项目里只有翻译稿、没有主稿', () => {
  it('续跑当作没有剧本,重新写 —— 不拿翻译稿顶', async () => {
    const pid = (await createProject({ userId: h.uid, title: 'only translation', description: 'd', coverUrls: [] })).id;
    await createAsset({ projectId: pid, type: 'script', name: 'script-en', data: doc('英文稿', EN) });
    expect((await loadCheckpoints(pid)).script).toBeNull();
    expect(await getLatestPacingReport(pid)).toBeNull();
  });
});

describe('新增的读取方也得走同一个口径', () => {
  const READS = [
    /listAssetsByType\(\s*[^,()]+,\s*'script'\s*[,)]/,          // 经 repo
    /\btype\s*=\s*'script'/,                                     // 直接写 SQL
    /\.(find|filter)\(\s*\(?[^=()]*\)?\s*=>\s*\w+\.type\s*===\s*'script'/, // 从全部资产里挑
  ];
  /** 用 SQL 写同一口径的例外(上面「项目列表」那条真跑了它) */
  const ALLOW = new Set(['app/api/projects/route.ts']);

  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
  // 先去行注释再去块注释:行注释里写着 projects/[id]/** 时,反过来会把它当成块注释开头,吃掉后面一大段代码
  const strip = (t: string) => t.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const readers = ['app/api', 'app/projects', 'lib', 'services'].flatMap(walk)
    .filter((f) => READS.some((re) => re.test(strip(fs.readFileSync(f, 'utf-8')))));

  it('扫描器自证:三种写法都扫得到', () => {
    expect(readers).toEqual(expect.arrayContaining([
      'lib/pipeline-checkpoints.ts', 'app/api/projects/[id]/covers/route.ts', 'app/api/projects/[id]/timeline/route.ts',
      'app/api/projects/[id]/director-review/route.ts', 'app/projects/[id]/page.tsx',
    ]));
    expect(readers.length).toBeGreaterThan(15);
  });

  it('**读 script 资产的文件都引用 lib/script-asset**', () => {
    const missing = readers.filter((f) => !ALLOW.has(f) && !/from '(@\/lib|\.|\.\.)\/script-asset'|import\('@\/lib\/script-asset'\)/.test(fs.readFileSync(f, 'utf-8')));
    expect(missing, '读项目剧本请用 pickScriptAsset / isPrimaryScript,别取第一条、最后一条或最近改过的一条').toEqual([]);
  });

  it('消费方门禁拦得住修之前的几种写法,放行现在的写法', () => {
    const { forbid } = CONTRACTS.find((c) => c.id === 'script-asset-must-use-pickScriptAsset')!;
    for (const bad of [
      "JSON.parse(scripts[0].data || '{}')",
      "const scriptRow = (await listAssetsByType(id, 'script'))[0];",
      'const scriptRow = (await listAssetsByType(id, "script"))[0];',
      "const script = rows.find(r => r.type === 'script');",
      'const script = rows.find((r) => r.type === "script");',
      'parseData(scriptRows[scriptRows.length - 1])',
      'JSON.parse(scriptRows[0]?.data)',
    ]) expect(forbid.test(bad), bad).toBe(true);
    for (const ok of [
      "pickScriptAsset(await listAssetsByType(id, 'script')).row",
      "pickScriptAsset(rows.filter(r => r.type === 'script')).row",
      'parseData(mainScripts[mainScripts.length - 1])',
      "rows.find((r) => r.type === 'storyboard')",
    ]) expect(forbid.test(ok), ok).toBe(false);
  });
});
