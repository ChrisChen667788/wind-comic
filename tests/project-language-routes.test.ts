/**
 * 创建之后的各条再加工入口,都按项目记着的剧本语言来(issue #2)。
 *
 * 每条都**真跑**:真测试库里建项目、剧本、镜头,真路由;只把配音引擎换成记录入参的假服务 ——
 * 断言的是配音引擎**收到**的语种码,不是源码里出现过哪个函数名。
 * 每条都配一个「项目没记语言」的对照:它必须和修之前一样(按中文 / 按文字现判),证明断言不是碰巧对上。
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { nanoid } from 'nanoid';

const h = vi.hoisted(() => ({
  uid: 'u-project-language',
  tts: [] as Array<{ text: string; language?: string }>,
  episodeRuns: [] as Array<{ id: string; language: unknown }>,
  queued: [] as Array<{ projectId: string; language: unknown }>,
  failLanguageRead: false,
}));

// 平时原样透传;只在某条用例里让「读项目语言」报库连不上
vi.mock('@/lib/repos/project-repo', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/repos/project-repo')>();
  return {
    ...m,
    getProjectLanguage: async (id: string) => {
      if (h.failLanguageRead) throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
      return m.getProjectLanguage(id);
    },
  };
});

vi.mock('@/lib/tts-providers/registry', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/tts-providers/registry')>();
  return {
    ...m,
    dispatchTTSGenerate: async (input: { text: string; language?: string }) => {
      h.tts.push({ text: input.text, language: input.language });
      return { result: { audioUrl: 'https://cdn.example/voice.mp3', duration: 1.2, provider: 'fake-tts' }, tried: [] };
    },
  };
});
vi.mock('@/lib/asset-storage', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/asset-storage')>();
  return { ...m, persistAsset: async (u: string) => ({ url: u }) };
});
vi.mock('@/lib/auth-guard', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/auth-guard')>();
  return { ...m, requireProjectAccess: async () => ({ ok: true, userId: h.uid }) };
});
vi.mock('@/app/api/auth/lib', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/app/api/auth/lib')>();
  return { ...m, getUserFromRequest: () => ({ sub: h.uid }) };
});
vi.mock('@/lib/budget-enforce', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/budget-enforce')>();
  return { ...m, assertBudget: async () => ({ allow: true, guard: {} }) };
});
// 重新合成:只看它交给配音引擎的语种,合成那一步截断
vi.mock('@/services/video-composer', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/services/video-composer')>();
  return { ...m, composeVideo: async () => { throw new Error('STOP_AFTER_VOICEOVER'); } };
});
// 整季生成:只看每一集交给创建管线的入参
vi.mock('@/lib/series-episode-run', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/series-episode-run')>();
  return {
    ...m,
    runSeriesEpisodeOnce: async (id: string, input: { language?: unknown }) => { h.episodeRuns.push({ id, language: input.language }); return { ok: true }; },
  };
});
vi.mock('@/lib/create-pipeline', () => ({ runCreatePipeline: async () => {} }));
// 整季生成的队列模式(PIPELINE_QUEUE=1):只看入队的那份入参
vi.mock('@/lib/repos/pipeline-job-repo', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/repos/pipeline-job-repo')>();
  return {
    ...m,
    enqueuePipelineJob: async (job: { projectId: string; payload: { language?: unknown } }) => { h.queued.push({ projectId: job.projectId, language: job.payload.language }); return 'job-test'; },
  };
});
vi.mock('@/lib/pipeline-worker', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/pipeline-worker')>();
  return { ...m, ensurePipelineWorker: () => {} };
});
vi.mock('@/lib/film-health', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/lib/film-health')>();
  return { ...m, probeMediaFull: async () => null };
});

import { db, now } from '@/lib/db';
import { createProject, getProjectLanguage, insertProjectFull, setProjectLanguage } from '@/lib/repos/project-repo';
import { createAsset } from '@/lib/repos/asset-repo';
import { insertEpisodeProject, linkAnchorEpisode } from '@/lib/repos/series-repo';
import { buildSeriesPlan } from '@/lib/series';

const RU = ['Он медленно открыл дверь и замер на пороге.', 'Кто здесь? Отзовитесь немедленно!'];
const EN = ['He slowly opened the door and froze.', 'Who is there? Answer me right now!'];
const ES = ['Abrió la puerta lentamente y se quedó inmóvil.', '¿Quién anda ahí? ¡Respondan ahora mismo!'];

const jsonReq = (url: string, body: unknown) => new Request(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}) as never;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const scriptOf = (lines: string[]) => ({ shots: lines.map((dialogue, i) => ({ shotNumber: i + 1, dialogue, characters: ['主角'], duration: 4 })) });

/** 建一个带主稿和两镜视频的项目;language 不传 = 这一版之前建的项目 */
async function seedProject(opts: { language?: string; lines: string[]; translated?: Record<string, string[]> }): Promise<string> {
  const pid = (await createProject({ userId: h.uid, title: `lang ${opts.language ?? '(none)'}`, description: 'd', coverUrls: [] })).id;
  if (opts.language) await setProjectLanguage(pid, opts.language);
  await createAsset({ projectId: pid, type: 'script', name: '剧本', data: scriptOf(opts.lines) });
  for (const [lang, lines] of Object.entries(opts.translated ?? {})) {
    await createAsset({ projectId: pid, type: 'script', name: `script-${lang}`, data: scriptOf(lines) });
  }
  for (const n of [1, 2]) {
    await createAsset({ projectId: pid, type: 'video', name: `Shot ${n}`, shotNumber: n, mediaUrls: [`https://cdn.example/${pid}-${n}.mp4`], data: { duration: 4 } });
  }
  return pid;
}

beforeAll(() => {
  db.prepare(`INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)`)
    .run(h.uid, `${h.uid}@test.local`, 'x', '语言', now());
});
beforeEach(() => { h.tts.length = 0; h.episodeRuns.length = 0; h.queued.length = 0; });

describe('重新合成 · 重配音', { timeout: 60_000 }, () => {
  async function recompose(pid: string, body: Record<string, unknown>) {
    const { POST } = await import('@/app/api/projects/[id]/recompose/route');
    await POST(jsonReq(`http://localhost/api/projects/${pid}/recompose`, { regenVoiceover: true, ...body }), params(pid)).catch(() => null);
    return h.tts.map((t) => ({ ...t }));
  }

  it('俄语项目、调用方不传语言(广告工坊、自愈补拍、对话改片都这样调)→ 按俄语配', async () => {
    const calls = await recompose(await seedProject({ language: 'ru', lines: RU }), {});
    expect(calls.map((c) => c.text)).toEqual(RU);
    expect(calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
  });

  it('项目没记语言、请求也没给 → 按每句台词判:俄语台词 ru-RU(原来一律 zh-CN)', async () => {
    const calls = await recompose(await seedProject({ lines: RU }), {});
    expect(calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
  });

  it('对照:同样没记语言的中文项目仍是 zh-CN;西班牙文台词按字母只判得出 en-US(要靠项目语言)', async () => {
    const zh = await recompose(await seedProject({ lines: ['他慢慢推开门,在门口停住了。', '谁在那里?马上回答我!'] }), {});
    expect(zh.map((c) => c.language)).toEqual(['zh-CN', 'zh-CN']);
    h.tts.length = 0;
    const es = await recompose(await seedProject({ lines: ES }), {});
    expect(es.map((c) => c.language)).toEqual(['en-US', 'en-US']);
  });

  it('西班牙语项目不传语言 → es-ES(按文字现判只会得到英文)', async () => {
    const calls = await recompose(await seedProject({ language: 'es', lines: ES }), {});
    expect(calls.map((c) => c.language)).toEqual(['es-ES', 'es-ES']);
  });

  it('俄语项目显式传 ru:用主稿,按俄语配(修前会去找 script-ru、找不到再报回退)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const calls = await recompose(await seedProject({ language: 'ru', lines: RU }), { language: 'ru' });
      expect(calls.map((c) => c.text)).toEqual(RU);
      expect(calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
      expect(warn.mock.calls.flat().join(' ')).not.toContain('已回退主稿');
    } finally {
      warn.mockRestore();
    }
  });

  it('中文项目要英文版、也有英文翻译稿:念英文稿,按英语配(原有行为不变)', async () => {
    const pid = await seedProject({ language: 'zh', lines: ['他慢慢推开门,在门口停住了。', '谁在那里?马上回答我!'], translated: { en: EN } });
    const calls = await recompose(pid, { language: 'en' });
    expect(calls.map((c) => c.text)).toEqual(EN);
    expect(calls.map((c) => c.language)).toEqual(['en-US', 'en-US']);
  });

  it('俄语项目要英文版但没有英文翻译稿:退回俄语主稿,就按俄语配 —— 不拿英语嗓念俄语台词', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const calls = await recompose(await seedProject({ language: 'ru', lines: RU }), { language: 'en' });
      expect(calls.map((c) => c.text)).toEqual(RU);
      expect(calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
      expect(warn.mock.calls.flat().join(' ')).toContain('已回退主稿');
    } finally {
      warn.mockRestore();
    }
  });

  it('西班牙语项目要法语版但没有法文稿:退回西班牙文主稿,按西班牙语配(两种文字按字母分不出,只能靠「退回了」这件事)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const calls = await recompose(await seedProject({ language: 'es', lines: ES }), { language: 'fr' });
      expect(calls.map((c) => c.language)).toEqual(['es-ES', 'es-ES']);
    } finally {
      warn.mockRestore();
    }
  });

  it('项目没记语言时,同样的回退也按台词念:俄语台词 ru-RU(修前用英语嗓念)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const calls = await recompose(await seedProject({ lines: RU }), { language: 'en' });
      expect(calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('项目语言在界面上改过、剧本还是旧语言', { timeout: 60_000 }, () => {
  const ZH = ['他慢慢推开门,在门口停住了。', '谁在那里?马上回答我!'];
  async function recompose(pid: string, body: Record<string, unknown>) {
    const { POST } = await import('@/app/api/projects/[id]/recompose/route');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await POST(jsonReq(`http://localhost/api/projects/${pid}/recompose`, { regenVoiceover: true, ...body }), params(pid)).catch(() => null);
      return { calls: h.tts.map((t) => ({ ...t })), warned: warn.mock.calls.flat().join(' ') };
    } finally { warn.mockRestore(); }
  }

  it('**中文剧本、项目改成俄语:重新合成仍用中文念**(修前用俄语嗓念中文台词)', async () => {
    const r = await recompose(await seedProject({ language: 'ru', lines: ZH }), {});
    expect(r.calls.map((c) => c.language)).toEqual(['zh-CN', 'zh-CN']);
  });

  it('**又出了一份俄语多语版:「用俄语合成」念俄文稿**(修前以为中文主稿就是俄语的)', async () => {
    const r = await recompose(await seedProject({ language: 'ru', lines: ZH, translated: { ru: RU } }), { language: 'ru' });
    expect(r.calls.map((c) => c.text)).toEqual(RU);
    expect(r.calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
    expect(r.warned).not.toContain('已回退主稿');
  });

  it('要中文版:主稿本来就是中文,直接用,不算回退', async () => {
    const r = await recompose(await seedProject({ language: 'ru', lines: ZH }), { language: 'zh' });
    expect(r.calls.map((c) => c.text)).toEqual(ZH);
    expect(r.calls.map((c) => c.language)).toEqual(['zh-CN', 'zh-CN']);
    expect(r.warned).not.toContain('已回退主稿');
  });
});

describe('整片配音(shot-audio)、单句重录、项目解说', { timeout: 60_000 }, () => {
  async function shotAudio(pid: string) {
    const { POST } = await import('@/app/api/projects/[id]/shot-audio/route');
    const res = await POST(jsonReq(`http://localhost/api/projects/${pid}/shot-audio`, {}), params(pid));
    return { status: res.status, calls: h.tts.map((t) => ({ ...t })) };
  }

  it('整片配音:俄语项目 → ru-RU', async () => {
    const r = await shotAudio(await seedProject({ language: 'ru', lines: RU }));
    expect(r.status).toBe(200);
    expect(r.calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
  });

  it('整片配音 · 项目没记语言 → 按文字判:俄语 ru-RU;西班牙文只判得出 en-US', async () => {
    const ru = await shotAudio(await seedProject({ lines: RU }));
    expect(ru.calls.map((c) => c.language)).toEqual(['ru-RU', 'ru-RU']);
    h.tts.length = 0;
    const es = await shotAudio(await seedProject({ lines: ES }));
    expect(es.calls.map((c) => c.language)).toEqual(['en-US', 'en-US']);
  });

  it('整片配音:台词和项目语言对不上(中文项目里是英文台词)→ 仍按文字判,不硬套项目语言', async () => {
    const r = await shotAudio(await seedProject({ language: 'zh', lines: EN }));
    expect(r.calls.map((c) => c.language)).toEqual(['en-US', 'en-US']);
  });

  it('单句重录:西班牙文项目 → es-ES;对照(没记语言)→ 按字母只判得出 en-US', async () => {
    const { synthesizeRetake } = await import('@/lib/voice-retake');
    const es = await synthesizeRetake({ projectId: await seedProject({ language: 'es', lines: ES }), shotNumber: 2, userId: h.uid });
    expect(es.ok).toBe(true);
    expect(h.tts.map((c) => c.language)).toEqual(['es-ES']);
    h.tts.length = 0;
    const none = await synthesizeRetake({ projectId: await seedProject({ lines: ES }), shotNumber: 2, userId: h.uid });
    expect(none.ok).toBe(true);
    expect(h.tts.map((c) => c.language)).toEqual(['en-US']);
  });

  it('单句重录、项目解说:没记语言的俄语台词 → ru-RU(修前 zh-CN)', async () => {
    const { synthesizeRetake } = await import('@/lib/voice-retake');
    await synthesizeRetake({ projectId: await seedProject({ lines: RU }), shotNumber: 2, userId: h.uid });
    expect(h.tts.map((c) => c.language)).toEqual(['ru-RU']);
    h.tts.length = 0;
    const { POST } = await import('@/app/api/projects/[id]/narration/route');
    const pid = await seedProject({ lines: RU });
    await POST(jsonReq(`http://localhost/api/projects/${pid}/narration`, { text: RU.join('\n'), mode: 'narrator' }), params(pid));
    expect([...new Set(h.tts.map((c) => c.language))]).toEqual(['ru-RU']);
  });

  it('项目解说:西班牙文项目 → es-ES;对照(没记语言)→ en-US', async () => {
    const { POST } = await import('@/app/api/projects/[id]/narration/route');
    const narrate = async (pid: string) => {
      h.tts.length = 0;
      const res = await POST(jsonReq(`http://localhost/api/projects/${pid}/narration`, { text: ES.join('\n'), mode: 'narrator' }), params(pid));
      return { status: res.status, languages: [...new Set(h.tts.map((c) => c.language))] };
    };
    const es = await narrate(await seedProject({ language: 'es', lines: ES }));
    expect(es.status).toBe(200);
    expect(es.languages).toEqual(['es-ES']);
    const none = await narrate(await seedProject({ lines: ES }));
    expect(none.languages).toEqual(['en-US']);
  });

  it('没有项目的解说入口(整季旁白、试听)不传项目语言 → 仍按文字判', async () => {
    const { synthesizeNarrationTrack } = await import('@/lib/narration-synth');
    const { buildNarrationTrack } = await import('@/lib/narration-track');
    await synthesizeNarrationTrack(buildNarrationTrack({ text: EN.join('\n'), mode: 'narrator' }));
    expect([...new Set(h.tts.map((c) => c.language))]).toEqual(['en-US']);
  });
});

describe('系列:建档继承、整季生成、出海打包', { timeout: 60_000 }, () => {
  /** 锚点集 + 后续集。anchorLanguage = 锚点集记的语言;inherit = 后续集建档时有没有继承(false 模拟这一版之前建的集) */
  async function seedSeries(opts: { anchorLanguage?: string; inherit: boolean; episodeStatus?: string }) {
    const anchorId = `pl-anchor-${nanoid(8)}`;
    await insertProjectFull({ id: anchorId, userId: h.uid, title: '系列 第1集', description: '开端', status: 'completed', language: opts.anchorLanguage });
    const seriesId = `series-${nanoid(8)}`;
    await linkAnchorEpisode(anchorId, seriesId, h.uid);
    const specs = buildSeriesPlan({
      seriesId, seriesTitle: '系列', startEpisode: 2,
      episodes: [{ premise: 'Второй эпизод' }, { premise: 'Третий эпизод' }],
      anchor: { aspect: '9:16', language: opts.inherit ? opts.anchorLanguage : null },
    });
    const ids: string[] = [];
    for (const spec of specs) {
      const id = `${seriesId}-ep${spec.episodeNumber}`;
      await insertEpisodeProject({ id, userId: h.uid, spec });
      if (opts.episodeStatus) db.prepare('UPDATE projects SET status = ? WHERE id = ?').run(opts.episodeStatus, id);
      ids.push(id);
    }
    return { seriesId, anchorId, ids };
  }

  async function generate(seriesId: string, body: Record<string, unknown>) {
    const { POST } = await import('@/app/api/series/[id]/generate/route');
    const res = await POST(jsonReq(`http://localhost/api/series/${seriesId}/generate`, body), params(seriesId));
    await vi.waitFor(() => { if (h.episodeRuns.length < 2) throw new Error('还没跑完'); });
    return { status: res.status, runs: [...h.episodeRuns].sort((a, b) => a.id.localeCompare(b.id)) };
  }

  it('建系列:新建的各集记下锚点集的语言', async () => {
    const anchorId = `pl-anchor-${nanoid(8)}`;
    await insertProjectFull({ id: anchorId, userId: h.uid, title: '锚点', description: 'd', status: 'completed', language: 'ru' });
    const { POST } = await import('@/app/api/series/route');
    const res = await POST(jsonReq('http://localhost/api/series', { seriesTitle: '系列', anchorProjectId: anchorId, episodes: [{ premise: '第二集' }, { premise: '第三集' }] }));
    const json = await res.json() as { episodes: Array<{ id: string }> };
    expect(json.episodes).toHaveLength(2);
    for (const ep of json.episodes) expect(await getProjectLanguage(ep.id), ep.id).toBe('ru');
  });

  it('建系列 · 对照:锚点集没记语言 → 各集也不记', async () => {
    const anchorId = `pl-anchor-${nanoid(8)}`;
    await insertProjectFull({ id: anchorId, userId: h.uid, title: '锚点', description: 'd', status: 'completed' });
    const { POST } = await import('@/app/api/series/route');
    const res = await POST(jsonReq('http://localhost/api/series', { seriesTitle: '系列', anchorProjectId: anchorId, episodes: [{ premise: '第二集' }] }));
    const json = await res.json() as { episodes: Array<{ id: string }> };
    expect(await getProjectLanguage(json.episodes[0].id)).toBeNull();
  });

  it('整季生成、这次没选语言:继承了语言的集不传(创建管线自己从项目行取)', async () => {
    const s = await seedSeries({ anchorLanguage: 'ru', inherit: true });
    const r = await generate(s.seriesId, {});
    expect(r.status).toBe(200);
    expect(r.runs.map((x) => x.id)).toEqual([...s.ids].sort());
    expect(r.runs.map((x) => x.language)).toEqual([undefined, undefined]);
    for (const id of s.ids) expect(await getProjectLanguage(id)).toBe('ru');
  });

  it('整季生成、这次没选语言:这一版之前建的集(没记)→ 用本系列锚点集记着的俄语', async () => {
    const s = await seedSeries({ anchorLanguage: 'ru', inherit: false });
    const r = await generate(s.seriesId, { language: 'auto' });
    expect(r.runs.map((x) => x.language)).toEqual(['ru', 'ru']);
  });

  it('整季生成 · 对照:整个系列都没记语言 → 不传,和以前一样由创建管线按文字判', async () => {
    const s = await seedSeries({ inherit: false });
    const r = await generate(s.seriesId, {});
    expect(r.runs.map((x) => x.language)).toEqual([undefined, undefined]);
  });

  it('系列页带来的浏览器默认语言是日语、系列自己记着俄语:仍按俄语(那一页没有语言选择,带来的只是默认值)', async () => {
    const inherited = await seedSeries({ anchorLanguage: 'ru', inherit: true });
    expect((await generate(inherited.seriesId, { language: 'ja' })).runs.map((x) => x.language)).toEqual([undefined, undefined]);
    h.episodeRuns.length = 0;
    const old = await seedSeries({ anchorLanguage: 'ru', inherit: false });
    expect((await generate(old.seriesId, { language: 'ja' })).runs.map((x) => x.language)).toEqual(['ru', 'ru']);
  });

  it('对照:整个系列都没记语言、浏览器默认语言是日语 → 用日语(和以前一样)', async () => {
    const s = await seedSeries({ inherit: false });
    const r = await generate(s.seriesId, { language: 'ja' });
    expect(r.runs.map((x) => x.language)).toEqual(['ja', 'ja']);
  });

  it('队列模式(PIPELINE_QUEUE=1)入队的入参是同一套取法', async () => {
    const saved = process.env.PIPELINE_QUEUE;
    process.env.PIPELINE_QUEUE = '1';
    try {
      const s = await seedSeries({ anchorLanguage: 'ru', inherit: false });
      const { POST } = await import('@/app/api/series/[id]/generate/route');
      const res = await POST(jsonReq(`http://localhost/api/series/${s.seriesId}/generate`, { language: 'ja' }), params(s.seriesId));
      const json = await res.json() as { mode: string; started: number };
      expect(json.mode).toBe('queue');
      expect(json.started).toBe(2);
      expect(h.queued.map((q) => q.projectId).sort()).toEqual([...s.ids].sort());
      expect(h.queued.map((q) => q.language)).toEqual(['ru', 'ru']);
      expect(h.episodeRuns, '队列模式不走进程内直跑').toEqual([]);
    } finally {
      if (saved === undefined) delete process.env.PIPELINE_QUEUE; else process.env.PIPELINE_QUEUE = saved;
    }
  });

  async function dramaPackage(seriesId: string, ids: string[], query = '') {
    for (const id of ids) await createAsset({ projectId: id, type: 'final_video', name: '成片', mediaUrls: [`https://cdn.example/${id}.mp4`], data: {} });
    const { GET } = await import('@/app/api/series/[id]/drama-package/route');
    const res = await GET(new Request(`http://localhost/api/series/${seriesId}/drama-package?aiAck=1${query}`) as never, params(seriesId));
    return { status: res.status, json: await res.json() as { series?: { language?: string } } };
  }

  it('出海打包:语言字段取锚点集记着的(修前一律 zh,而前端从不传这个参数)', async () => {
    const s = await seedSeries({ anchorLanguage: 'ru', inherit: true, episodeStatus: 'completed' });
    const r = await dramaPackage(s.seriesId, [s.anchorId, ...s.ids]);
    expect(r.status).toBe(200);
    expect(r.json.series?.language).toBe('ru');
  });

  it('出海打包:显式传了 language 参数就用它;锚点集没记 → zh(和以前一样)', async () => {
    const withLang = await seedSeries({ anchorLanguage: 'ru', inherit: true, episodeStatus: 'completed' });
    expect((await dramaPackage(withLang.seriesId, [withLang.anchorId, ...withLang.ids], '&language=en')).json.series?.language).toBe('en');
    const none = await seedSeries({ inherit: false, episodeStatus: 'completed' });
    expect((await dramaPackage(none.seriesId, [none.anchorId, ...none.ids])).json.series?.language).toBe('zh');
  });
});

describe('工作流真跑、项目详情接口', { timeout: 60_000 }, () => {
  const orchWith = (setTargetLanguage?: (l: string) => void) => ({
    runDirector: async (idea: string) => ({ plan: idea }),
    runWriter: async () => ({ shots: [] }),
    ...(setTargetLanguage ? { setTargetLanguage } : {}),
  });
  const graph = { id: `wf_${nanoid(6)}`, name: 'W', nodes: [{ id: 'director', kind: 'director', label: 'd', dependsOn: [] }] };

  it('给了项目、项目记着语言 → 告诉编排器;没记 → 不碰它', async () => {
    const { runWorkflowReal } = await import('@/lib/workflow-real-runner');
    const set = vi.fn();
    const ru = await seedProject({ language: 'ru', lines: RU });
    await runWorkflowReal(graph as never, { idea: '任意', projectId: ru }, orchWith(set) as never);
    expect(set).toHaveBeenCalledExactlyOnceWith('ru');
    const unset = vi.fn();
    await runWorkflowReal(graph as never, { idea: '任意', projectId: await seedProject({ lines: RU }) }, orchWith(unset) as never);
    expect(unset).not.toHaveBeenCalled();
  });

  it('没给项目、或编排器替身没有这个方法 → 照常跑完', async () => {
    const { runWorkflowReal } = await import('@/lib/workflow-real-runner');
    const set = vi.fn();
    const noProject = await runWorkflowReal(graph as never, { idea: '任意' }, orchWith(set) as never);
    expect(noProject.ok).toBe(true);
    expect(set).not.toHaveBeenCalled();
    const noMethod = await runWorkflowReal(graph as never, { idea: '任意', projectId: await seedProject({ language: 'ru', lines: RU }) }, orchWith() as never);
    expect(noMethod.ok).toBe(true);
  });

  it('读项目语言时库出错:不拦这次运行,留一行日志,编排器不被设语言', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { runWorkflowReal } = await import('@/lib/workflow-real-runner');
    const pid = await seedProject({ language: 'ru', lines: RU });
    const set = vi.fn();
    h.failLanguageRead = true;
    try {
      const r = await runWorkflowReal(graph as never, { idea: '任意', projectId: pid }, orchWith(set) as never);
      expect(r.ok).toBe(true);
      expect(set).not.toHaveBeenCalled();
      expect(warn.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('读项目的剧本语言失败') && l.includes('ECONNREFUSED'))).toBe(true);
    } finally {
      h.failLanguageRead = false;
      warn.mockRestore();
    }
  });

  it('演示工程记的是中文(它的剧本是中文)', async () => {
    const { importDemoProject } = await import('@/lib/demo-project');
    const { getProjectLanguage: read } = await import('@/lib/repos/project-repo');
    const demoUser = `u-demo-lang-${nanoid(8)}`;
    db.prepare(`INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)`)
      .run(demoUser, `${demoUser}@test.local`, 'x', demoUser, now());
    const { projectId } = await importDemoProject(demoUser);
    expect(await read(projectId)).toBe('zh');
  });

  it('项目详情接口吐出 language:记了是语种码,没记是 null,脏值也是 null', async () => {
    const { GET } = await import('@/app/api/projects/[id]/route');
    const read = async (pid: string) => (await (await GET(new Request(`http://localhost/api/projects/${pid}`) as never, params(pid))).json() as Record<string, unknown>);
    const ru = await read(await seedProject({ language: 'ru', lines: RU }));
    expect(ru.language).toBe('ru');
    const none = await read(await seedProject({ lines: RU }));
    expect(Object.keys(none)).toContain('language');
    expect(none.language).toBeNull();
    const dirty = await read(await seedProject({ language: 'not-a-language', lines: RU }));
    expect(dirty.language).toBeNull();
  });

  it('项目详情接口吐出 canEdit:属主、editor 协作者 true,只读协作者 false(项目页据此显示「修改」)', async () => {
    const { GET } = await import('@/app/api/projects/[id]/route');
    const read = async (pid: string) => (await (await GET(new Request(`http://localhost/api/projects/${pid}`) as never, params(pid))).json() as Record<string, unknown>).canEdit;
    expect(await read(await seedProject({ lines: RU }))).toBe(true);
    const owner = `u-owner-${nanoid(8)}`;
    db.prepare(`INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)`).run(owner, `${owner}@test.local`, 'x', owner, now());
    for (const [role, want] of [['viewer', false], ['commenter', false], ['editor', true]] as const) {
      const pid = (await createProject({ userId: owner, title: `shared ${role}`, description: 'd', coverUrls: [] })).id;
      db.prepare(`INSERT INTO project_collaborators (id, project_id, user_id, role, invited_by_user_id, joined_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(nanoid(), pid, h.uid, role, owner, now());
      expect(await read(pid), role).toBe(want);
    }
  });
});
