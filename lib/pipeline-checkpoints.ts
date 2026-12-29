import { isPlaceholderAsset } from './placeholder-provenance';
/**
 * lib/pipeline-checkpoints (v10.4.2) — 流水线断点装载(幂等续跑的「读」侧)。
 *
 * 续跑(job attempts > 1)时,各阶段先看这里有没有已落库产物:有则装载 + 跳过
 * 重新生成(不重复计费),没有才真跑。「写」侧配对改动 = saveAsset 走 upsertAsset。
 *
 * 形状还原约定(与 create-pipeline 各阶段落库时的字段一一对应):
 *   plan        ← type 'plan'(v10.4.2 新增落库,导演计划此前只在内存)
 *   script      ← type 'script' { synopsis,title,shots,theme }
 *   characters  ← type 'character'[] { name, description, appearance } + 图
 *   scenes      ← type 'scene'[] { name, description } + 图
 *   storyboards ← type 'storyboard'[] { description|prompt→prompt, planData, duration, cameo* } + 图
 *                  有图 = 已渲染;无图 = 仅规划(storyboardRender 只补渲染缺图镜头)
 *   videos      ← type 'video'[] { duration,status,coverImageUrl } + 片
 *   editResult  ← type 'timeline' data + hasFinalVideo ← type 'final_video' 存在性
 *   review      ← projects.director_notes(JSON)
 *
 * URL 取用优先 persistent_url(外链/tmp 会过期,本地副本稳定 —— 见 asset-repo 注释)。
 * 仅服务端;轻依赖(asset-repo + db),可单测不拖 orchestrator。
 */
import { listAssetsByType, listLatestStoryboards, type AssetRow } from './repos/asset-repo';
import { resolveVerifiedServeFilePath } from './serve-file-sign';
import { getDbDriver } from './db-driver';
import { storyboardText } from './storyboard-text';
import { isPrimaryScript } from './script-asset';

export interface PipelineCheckpoints {
  plan: any | null;
  script: any | null;
  styleBibleUrl: string;
  characters: any[];
  scenes: any[];
  /** 已渲染分镜(有图)。 */
  storyboards: any[];
  /** 全部分镜规划(含未渲染)。 */
  storyboardPlans: any[];
  videos: any[];
  editResult: any | null;
  hasFinalVideo: boolean;
  review: any | null;
}

export function emptyCheckpoints(): PipelineCheckpoints {
  return {
    plan: null, script: null, styleBibleUrl: '',
    characters: [], scenes: [], storyboards: [], storyboardPlans: [],
    videos: [], editResult: null, hasFinalVideo: false, review: null,
  };
}

function parseData(row: AssetRow): any {
  try { return row.data ? JSON.parse(row.data) : {}; } catch { return {}; }
}

/** persistent_url 优先;否则取已落盘的内容地址、验签可读的本机文件或 HTTP(S) 媒体。 */
export function assetUrl(row: AssetRow): string {
  if (row.persistent_url) return row.persistent_url;
  try {
    const urls: string[] = row.media_urls ? JSON.parse(row.media_urls) : [];
    if (!Array.isArray(urls)) return '';
    return urls.find((u) => {
      if (typeof u !== 'string') return false;
      if (/^https?:\/\//i.test(u) || /^\/api\/serve-file\?key=[a-f0-9]{32}$/.test(u)) return true;
      return u.startsWith('/api/serve-file?path=') && !!resolveVerifiedServeFilePath(u);
    }) || '';
  } catch { return ''; }
}

/** 同 (type, shot|name) 取最新一行(容忍 v10.4.1 时期的历史重复行)。 */
function dedupeLatest(rows: AssetRow[], key: (r: AssetRow) => string): AssetRow[] {
  const map = new Map<string, AssetRow>();
  for (const r of rows) {
    const k = key(r);
    const prev = map.get(k);
    if (!prev || (r.updated_at || '') >= (prev.updated_at || '')) map.set(k, r);
  }
  return Array.from(map.values());
}

export async function loadCheckpoints(projectId: string): Promise<PipelineCheckpoints> {
  const cp = emptyCheckpoints();

  const [planRows, scriptRows, bibleRows, charRows, sceneRows, sbRows, videoRows, finalRows, timelineRows] =
    await Promise.all([
      listAssetsByType(projectId, 'plan'),
      listAssetsByType(projectId, 'script'),
      listAssetsByType(projectId, 'styleBible'),
      listAssetsByType(projectId, 'character'),
      listAssetsByType(projectId, 'scene'),
      listLatestStoryboards(projectId), // v13.10:每镜一行,口径见 lib/storyboard-latest
      listAssetsByType(projectId, 'video'),
      listAssetsByType(projectId, 'final_video'),
      listAssetsByType(projectId, 'timeline'),
    ]);

  if (planRows.length) cp.plan = parseData(planRows[planRows.length - 1]);
  // 只看主稿(有多条时取最后插入的那条)。「出海多语版」的翻译稿和原稿备份也是 type='script',而且后插入 ——
  // 原来直接取最后一条:出过多语版的项目一续跑,就拿着英文 / 俄文稿往下做,并把它写回「剧本」。
  const mainScripts = scriptRows.filter((r) => isPrimaryScript(r.name));
  if (mainScripts.length) {
    const s = parseData(mainScripts[mainScripts.length - 1]);
    // 剧本必须有 shots 才算可续跑的断点(空壳剧本不如重生成)
    if (Array.isArray(s.shots) && s.shots.length > 0) cp.script = s;
  }
  if (bibleRows.length) cp.styleBibleUrl = assetUrl(bibleRows[bibleRows.length - 1]) || (parseData(bibleRows[bibleRows.length - 1]).url ?? '');

  cp.characters = dedupeLatest(charRows, (r) => r.name).map((r) => {
    const d = parseData(r);
    return { name: r.name, character: r.name, description: d.description || '', appearance: d.appearance || '', imageUrl: assetUrl(r) };
  });

  cp.scenes = dedupeLatest(sceneRows, (r) => r.name).map((r) => {
    const d = parseData(r);
    return { name: r.name, description: d.description || '', location: d.location || r.name, imageUrl: assetUrl(r) };
  });

  // v13.10:分镜选行口径收口到 lib/storyboard-latest(按插入先后取、镜头级的 planData / duration 从旧行沿用),
  // sbRows 已经是每镜一行。原来这里 dedupeLatest 只比 updated_at:upsert 把一镜所有行刷成同一时刻时并列,
  // 谁赢看库里顺序;重生行不带 planData / duration,取到它时机位规划丢了、时长退回默认 10 秒。
  const sbLatest = sbRows;
  cp.storyboardPlans = sbLatest.map((r) => {
    const d = parseData(r);
    return {
      shotNumber: r.shot_number ?? 0,
      // v13.9:最新一行是重生分镜图 / 九宫格选定插入的,只有 data.prompt。只认 description 时续跑的视频
      // 阶段拿到空串;而且分镜渲染阶段会把这个空串当 description 回写 —— upsert 按镜号命中这一镜的**所有**
      // 分镜行,原描述和重生 prompt 一起被抹掉。
      prompt: storyboardText(d),
      planData: d.planData,
      duration: d.duration ?? 10,
      imageUrl: isPlaceholderAsset(r) ? '' : assetUrl(r),
      cameoScore: d.cameoScore, cameoRetried: d.cameoRetried, cameoAttempts: d.cameoAttempts,
      cameoFinalCw: d.cameoFinalCw, cameoReason: d.cameoReason,
    };
  });
  cp.storyboards = cp.storyboardPlans.filter((s) => !!s.imageUrl);

  cp.videos = dedupeLatest(videoRows, (r) => String(r.shot_number ?? r.name))
    .map((r) => {
      const d = parseData(r);
      return {
        shotNumber: r.shot_number ?? 0, videoUrl: assetUrl(r), duration: d.duration ?? 5,
        status: d.status || 'completed', coverImageUrl: d.coverImageUrl ?? null,
        ...(d.sourceDurationSeconds && { sourceDurationSeconds: d.sourceDurationSeconds }),
        ...(isPlaceholderAsset(r) && { isAnimatic: true }),
        ...(d.nativeAudio && { nativeAudio: true }),
      };
    })
    .filter((v) => !!v.videoUrl)
    .sort((a, b) => a.shotNumber - b.shotNumber);

  cp.hasFinalVideo = finalRows.some((r) => !!assetUrl(r));
  if (timelineRows.length) cp.editResult = parseData(timelineRows[timelineRows.length - 1]);

  try {
    const row = await getDbDriver().get('SELECT director_notes FROM projects WHERE id = ?', [projectId]) as { director_notes?: string } | undefined;
    if (row?.director_notes) cp.review = JSON.parse(row.director_notes);
  } catch { /* ignore */ }

  return cp;
}

/** 续跑摘要(日志/SSE status 用)。 */
export function checkpointSummary(cp: PipelineCheckpoints): string {
  const parts: string[] = [];
  if (cp.plan) parts.push('计划');
  if (cp.script) parts.push('剧本');
  if (cp.characters.length) parts.push(`角色×${cp.characters.length}`);
  if (cp.scenes.length) parts.push(`场景×${cp.scenes.length}`);
  if (cp.storyboards.length) parts.push(`分镜图×${cp.storyboards.length}`);
  if (cp.videos.length) parts.push(`视频×${cp.videos.length}`);
  if (cp.hasFinalVideo) parts.push('成片');
  return parts.length ? parts.join(' / ') : '无';
}
