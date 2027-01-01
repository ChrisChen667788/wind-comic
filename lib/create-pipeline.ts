import { SubmissionPending, SubmissionPaused } from './video-submission';
import { HardBudgetError, stopOnHardBudget } from '@/lib/production-limit';
/**
 * lib/create-pipeline (v10.4.1) — create-stream 主流水线本体(从 route 原样提取)。
 *
 * 动机:此前整条流水线跑在 HTTP 请求生命周期里(SSE start() 闭包内),
 * 客户端断开/部署重启 = 进度黑箱/孤儿进程。提取成纯函数后:
 *   - 旧路径(默认):route 在请求内调用,行为与提取前逐字节一致
 *   - 队列路径(PIPELINE_QUEUE=1):worker 在请求外调用,emit 进事件总线 + 任务表回放
 *
 * emit(type, data) 即原 SSE send;新增 'step' 标记事件(阶段边界,任务表记录,
 * v10.4.2 幂等续跑消费;create 页 switch 无 default,未知事件天然忽略)。
 */
import { HybridOrchestrator } from '@/services/hybrid-orchestrator';
import { resolveVerifiedServeFilePath } from '@/lib/serve-file-sign';
import { arrivingVideos } from '@/lib/partial-rough-cut';
import { getDbDriver } from '@/lib/db-driver';
import { updateAssetBySelector, listAssetsByType, upsertAsset } from '@/lib/repos/asset-repo';
import { getProject, getProjectLanguage, insertProjectFull, recordProjectLanguage, updateProjectById, upsertLockedCharacters } from '@/lib/repos/project-repo';
import { resolveProductionLanguage } from '@/lib/project-language';
import { sanitizeLockedCharacters } from '@/lib/locked-characters';
import { nameKey } from '@/lib/name-key';

import { storyTemplates } from '@/lib/story-templates';
import { toSsePayload } from '@/lib/pipeline-error';
import { persistAsset } from '@/lib/asset-storage';
import { transferVideo, videoTransferStart } from '@/lib/repos/video-transfer-repo';
import { scoreFinalVideo } from '@/lib/editor-score';
import { insertQualityScore } from '@/lib/quality-scores';
import { enrichScenesFromWriterScript } from '@/lib/scene-enrich';
import { bindElements } from '@/lib/reference-elements';
import { loadCheckpoints, emptyCheckpoints, checkpointSummary, type PipelineCheckpoints } from '@/lib/pipeline-checkpoints';
import { StageTimer, summarizeTiming } from '@/lib/stage-timing'; // v12.32.0 阶段耗时归因
import { parseRequestedAspect, isProjectAspect } from '@/lib/video-aspect';
import { deliveryRequirements, hasStoryboardImage, readCreationRequirements, scriptRequirements, writerRequirements, type CreationRequirements } from './creation-requirements';
import { reviewedScript } from './script-intent-server';
import type { LockedIntent } from './script-intent';
import { judgePipelineOutcome } from './pipeline-outcome';

// 活跃编排器注册表 — gate 路由 / rerun / regenerate 据此找到运行中的编排器
// (原在 route 模块;route 仍 re-export 以保持既有 import 路径不变)
export const activeOrchestrators: Map<string, HybridOrchestrator> = new Map();

export interface CreatePipelineInput {
  reviewedVideo?: import('./video-profile').VideoProfile;
  videoRunId?: string;
  /** Series-only, issued by the owner-scoped batch route. Stop at a silent local cut. */
  pilotAttempt?: string;
  /** Only issued for a specifically selected failed series episode. */
  resumeSeriesEpisode?: boolean;
  scriptIntent?: LockedIntent | 'adapt';
  /** 已过 normalize + 安全闸门 + prompt 增强的最终创意 */
  idea: string;
  requirements?: CreationRequirements;
  /** 调用方预先确定(队列路径 enqueue 时就要把 id 告诉客户端) */
  projectId: string;
  /** 由已鉴权的服务端入口赋值。旧队列任务可从项目行恢复。 */
  actorId?: string;
  videoProvider?: string;
  style?: string;
  aspect?: string;
  enableGates?: boolean;
  templateId?: string;
  primaryCharacterRef?: string;
  lockedCharacters?: any[];
  cameraDefault?: string;
  previewSeedImage?: string;
  references?: any[];
  /** v11.1.2 拉片复刻:预构脚本 → 跳过 Writer 创意,保结构起片 */
  replicaScript?: any;
  /** v12.0.4 一句指令调剪辑风格(「快节奏燃向」/「慢叙抒情」),空 → 默认中速 */
  editStyle?: string;
  /** v12.134 issue #2:显式选剧本语言(code/别名,如 'ru'/'en'/'俄语');'auto'/空 → 自动检测。 */
  language?: string;
  /** v12.244:多集连续 —— 前情提要(前几集梗概),已内联进 idea,这里单独留存供展示/日志。 */
  seriesRecap?: string;
  /** v12.143(对标阅文分镜面板):全片草图锁 —— 每镜先出构图草图再锁构图渲染(每镜多一次出图)。 */
  sketchLock?: boolean;
  /**
   * v12.455 节奏门禁档位('off'|'warn'|'block')。只能比服务端 PACING_GATE 更严,不能放松;
   * 见 lib/pacing-gate.ts。
   */
  pacingGate?: string;
  /** v12.455 明确确认「节奏不达标也照拍」—— block 档下放行本次,并在剧本资产里留痕。 */
  pacingOverride?: boolean;
}

export type PipelineEmit = (type: string, data: unknown) => void;

export async function runCreatePipeline(input: CreatePipelineInput, emit: PipelineEmit, opts?: { resume?: boolean }): Promise<void> {
  const { idea, projectId, videoProvider, style, aspect, enableGates, templateId, primaryCharacterRef, lockedCharacters, cameraDefault, previewSeedImage, references, replicaScript, editStyle, language, sketchLock, pacingGate, pacingOverride } = input as CreatePipelineInput & Record<string, any>;
  // v12.32.0:阶段耗时归因 —— 各阶段边界本就发 send('step',{step}),顺手用它做计时埋点(零额外侵入)。
  const _stageTimer = new StageTimer();
  let _curStage: string | null = null;
  const send: PipelineEmit = (type, data) => {
    if (type === 'step' && data && typeof (data as { step?: unknown }).step === 'string') {
      const step = (data as { step: string }).step;
      if (_curStage) _stageTimer.end(_curStage);
      _curStage = step;
      _stageTimer.start(step);
    }
    return emit(type, data); // 原文 send() 调用零改动
  };


  // 各阶段结果（用 let 以便后续阶段即使前面失败也能继续）
  let plan: any = null;
  let script: any = null;
  let characters: any[] = [];
  let scenes: any[] = [];
  let storyboards: any[] = [];
  let videos: any[] = [];
  const arrivals = arrivingVideos(async (v) => {
    const mediaUrls = [v.videoUrl];
    if (v.coverImageUrl) mediaUrls.push(v.coverImageUrl);
    return saveAsset(projectId, 'video', `视频 ${v.shotNumber}`, {
      shotId: v.shotId ?? script?.shots?.find((s: { shotNumber?: number }) => s?.shotNumber === v.shotNumber)?.shotId,
      duration: v.duration || 5,
      status: v.status,
      referenceTrace: v.referenceTrace,
      sourceDurationSeconds: v.sourceDurationSeconds,
      nativeAudio: v.nativeAudio === true,
      coverImageUrl: v.coverImageUrl || null,
      isAnimatic: !!(v as any).isAnimatic, // v12.150:降级标记落库,批量补渲据此识别
    }, mediaUrls, v.shotNumber);
  });
  let receiveVideo = false;
  let editResult: any = null;
  let review: any = null;
  const requirements = input.requirements ?? readCreationRequirements(idea);
  async function blockProduction(stage: string, problems: string[], retryable = false) {
    const message = problems.join('；');
    await updateProjectById(projectId, {
      status: 'failed', ...(script && { script_data: JSON.stringify(script) }),
    }).catch(() => {});
    send('error', { stage, message, userMsg: message, code: 'CREATION_REQUIREMENTS_UNMET', retryable, terminal: !retryable });
  }

  try {
    const sourceReview=reviewedScript(idea,input.scriptIntent,requirements.defaultShotSeconds,requirements.creativeBrief?.kind==='ad');
    if (sourceReview && !sourceReview.ok) {
      send('error',{message:sourceReview.reason,code:'script_requires_edit',terminal:true});
      return;
    }
    const prepared=sourceReview?.script ?? replicaScript;
    const orchestrator = new HybridOrchestrator();
    orchestrator.creationRequirements = requirements;
    orchestrator.onProgress = (type, data) => {
      if (receiveVideo && type === 'videoClip' && data?.status === 'completed') arrivals.add(data);
      send(type, data);
      // v12.143:草图锁的每镜草图落 storyboard-sketch 资产(面板展示/重生复用);fire-and-forget
      if (type === 'storyboardSketch' && data && typeof data === 'object') {
        const d = data as { shotNumber?: number; sketchUrl?: string };
        if (d.shotNumber && d.sketchUrl) {
          void (async () => {
            try {
              const { createAsset } = await import('@/lib/repos/asset-repo');
              // v12.347:原本写 `persistentUrl: url.startsWith('http') ? url : null` ——
              // 把会过期的引擎外链直接塞进 persistent_url。这一列的名字就是它的承诺。
              // 库里已有 9 条这样的假持久,全是 storyboard-sketch,正是这一行产生的。
              const sk = await persistAsset(d.sketchUrl!).catch(() => null);
              await createAsset({ projectId, type: 'storyboard-sketch', name: `Shot ${d.shotNumber} 构图草图`, data: { mode: 'auto', sketchMeta: null }, mediaUrls: [sk?.url || d.sketchUrl!], shotNumber: d.shotNumber, persistentUrl: sk?.url || null });
            } catch { /* 落库失败不阻塞 */ }
          })();
        }
      }
      // v2.23 P0.3: 持久化 character DNA 到 character asset 的 data 字段, 让项目页能拿到
      // v9.0.1b: 走 asset-repo (双驱动). onProgress 是同步回调, DNA 持久化是 best-effort —
      // 用 fire-and-forget async IIFE (与 saveAsset 后台落盘同款), 不阻塞编排进度推送。
      if (type === 'characterDna' && data?.perCharacter && Array.isArray(data.perCharacter)) {
        const perCharacter = data.perCharacter as Array<{ name: string; signature: any; filledCount: number; totalCount: number; missing: string[] }>;
        void (async () => {
          try {
            const chars = await listAssetsByType(projectId, 'character');
            for (const entry of perCharacter) {
              // 读旧 data 合并 — 不丢之前的 description/appearance
              const row = chars.find((c) => c.name === entry.name);
              if (!row) continue;
              let mergedData: any = {};
              try { mergedData = row.data ? JSON.parse(row.data) : {}; } catch { /* ignore */ }
              mergedData.dna = {
                signature: entry.signature,
                filledCount: entry.filledCount,
                totalCount: entry.totalCount,
                missing: entry.missing,
                extractedAt: new Date().toISOString(),
              };
              await updateAssetBySelector(projectId, { type: 'character', name: entry.name }, { data: mergedData });
            }
          } catch (e) {
            console.warn('[create-stream] DNA persist failed:', e);
          }
        })();
      }
    };

    // Register orchestrator so the gate route can resolve intervention gates
    activeOrchestrators.set(projectId, orchestrator);

    // Inject story template if provided
    if (templateId) {
      const template = storyTemplates.find(t => t.id === templateId);
      if (template) {
        orchestrator.setTemplate(template);
      }
    }

    // ── 注入用户选定画风（覆盖自动检测）──
    // 续跑请求可能只有项目 ID，沿用先前落库的画风，不把旧值写回覆盖并发编辑。
    const effectiveStyle = style || (opts?.resume ? (await getProject(projectId))?.style_id : undefined);
    if (effectiveStyle) orchestrator.setUserStyle(effectiveStyle);

    // ── v12.0.4 注入剪辑风格指令(一句话调 pacing/转场)──
    if (editStyle && typeof editStyle === 'string') {
      orchestrator.setEditStyle(editStyle);
    }

    // ── v12.143:全片草图锁(每镜先草图后锁构图渲染;成本:每镜多一次出图)──
    if (sketchLock === true) {
      orchestrator.setSketchLockAll(true);
      send('status', { message: '📐 分镜草图锁已开启:每镜先出构图草图,再按草图锁构图渲染' });
    }

    // ── v12.181:跨集一致性注入 —— 本集属于系列且调用方未显式锁角时,从 series_anchors 读
    // 前集沉淀(角色图/styleBible/上集末帧),对标「一处设定全剧同步」。显式传参永远优先。
    let seriesIdOfProject: string | null = null;
    try {
      const proj0 = await getProject(projectId);
      seriesIdOfProject = (proj0 as any)?.series_id || null;
      if (seriesIdOfProject) {
        const { getSeriesAnchor } = await import('@/lib/repos/series-repo');
        const anchor = await getSeriesAnchor(seriesIdOfProject);
        if (anchor) {
          if ((!lockedCharacters || lockedCharacters.length === 0) && anchor.lockedCharacters?.length) {
            orchestrator.setLockedCharacters(anchor.lockedCharacters as any);
            send('status', { message: `🔗 跨集一致性:继承系列角色锚 ${anchor.lockedCharacters.map((c) => c.name).join('、')}(来自第 ${anchor.fromEpisode ?? '?'} 集)` });
          }
          if (anchor.styleAnchorUrl) orchestrator.setStyleAnchorUrl?.(anchor.styleAnchorUrl);
          if (anchor.lastEpisodeEndFrame && !previewSeedImage) {
            orchestrator.setPreviewSeedImage?.(anchor.lastEpisodeEndFrame);
          }
        }
      }
    } catch (e) { console.warn('[SeriesAnchor] 注入失败(不阻塞):', e instanceof Error ? e.message.slice(0, 60) : e); }

    // ── 剧本语言(issue #2):这次显式选的 > 项目里记着的 > 按创意文字判 ──
    // 原来只在显式选了的时候告诉编排器,没选就等它在导演环节拿创意自己判。可续跑和拉片复刻不走导演环节,
    // 编排器手里的创意是空的,判出来恒为中文;项目也不记当初选的是什么。现在在这里一次定下来、告诉编排器,
    // 下面建 / 更新项目行时写进 projects.script_language,之后的重新合成、单镜配音、整季生成都从那里取。
    //
    // 按文字判时只看用户写的创意(idea),不看交给导演的那一份(directorIdea)。后者末尾拼着我们自己写的
    // 中文要求(「默认单镜 5 秒。」之类,v13.20 起),编排器原来拿它判 —— 创建页每次都带单镜时长,
    // 于是不超过 20 个字母的英文创意(A cat wakes up)被这几个汉字压成了中文。
    const directorIdea = [idea, writerRequirements(requirements), input.scriptIntent==='adapt' ? '依据这份原稿改编，可以调整对白、动作与场景，保留核心角色和主线。' : ''].filter(Boolean).join('\n');
    const productionLanguage = resolveProductionLanguage({
      requested: language,
      stored: await getProjectLanguage(projectId),
      ideaText: idea,
    });
    orchestrator.setTargetLanguage(productionLanguage.language);
    // 显式选的、沿用项目的都告诉用户;按文字判的只在判成非中文时说(中文是默认,原来就不提示),
    // 判成英文时提醒西 / 法 / 德 / 葡文也会被判成英文 —— 判错了用户能在开始烧钱前发现。
    if (productionLanguage.source !== 'detected' || productionLanguage.language !== 'zh') {
      const { ttsReliable, languageDisplayName } = await import('@/lib/language-detect');
      const lang = productionLanguage.language;
      const how = productionLanguage.source === 'project' ? '(沿用项目设置)'
        : productionLanguage.source === 'detected'
          ? (lang === 'en' ? '(按创意文字识别;西 / 法 / 德 / 葡文也会被认成英文,不对请在创建页手动选)' : '(按创意文字识别,不对请在创建页手动选)')
          : '';
      send('status', { message: `🌐 剧本语言:${languageDisplayName(lang)}${how}${ttsReliable(lang) ? '' : '(配音降级:仅字幕/近似音色)'}` });
    }

    // ── v12.193:题材镜头包 —— 按 idea 检测题材,一键注入「运镜+剪辑风格+BGM 风格」组合拳;
    // 用户显式选了 cameraDefault/editStyle 的项不动(显式优先,与情绪运镜同哲学)。
    try {
      const { detectShotPack, detectDirectorMethods, buildSkillDirectiveBlock } = await import('@/lib/genre-shot-packs');
      const pack = detectShotPack(idea);
      const methods = detectDirectorMethods(idea);
      if (pack) {
        const applied: string[] = [];
        if (!cameraDefault) { orchestrator.setCameraDefault(pack.cameraDefault); applied.push('运镜'); }
        if (!editStyle) { orchestrator.setEditStyle(pack.editStyle); applied.push('剪辑'); }
        // v12.437:修前是 `(orchestrator as any).bgmStyleHint = ...`,**全仓零读取** ——
        // 状态栏说「已注入」,BGM 那一半从没生效。现在走有类型的 setter,编辑 agent 两条配乐路径都读。
        orchestrator.setBgmStyleHint(pack.bgmStyleHint);
        applied.push('配乐');
        if (applied.length) send('status', { message: `🎬 题材镜头包「${pack.label}」已注入(${applied.join('/')};显式选择不受影响)` });
      }
      // v12.437:技能正文(导演方法论)进导演提示词 —— 题材包取一个,导演技法可叠加
      const skillsInUse = [...(pack ? [pack] : []), ...methods];
      if (skillsInUse.length) {
        orchestrator.setSkillDirectives(buildSkillDirectiveBlock(skillsInUse));
        if (methods.length) send('status', { message: `📚 导演技能:${methods.map((m) => m.label).join('、')}` });
      }
    } catch { /* 包注入失败不阻塞 */ }

    // v2.14 P1.1: 全局默认镜头语言 — 影响所有镜头的运镜默认值。
    // 用户在 chip picker 选了某个预设, 透到 orchestrator, runComposeOrders 会
    // 把对应的专业 prompt 拼进每个 shot 的 cameraMovement / visualPrompt 后段。
    if (cameraDefault && typeof cameraDefault === 'string') {
      orchestrator.setCameraDefault(cameraDefault);
    }

    // v2.20 P0.1: 项目级宽高比 — 漫剧场景应 '9:16', 横屏剧用 '16:9'
    // v12.468:先归一到引擎出得了的三种(2.35:1 → 16:9),编排器和项目行用同一个值。
    // 没指定(null)时编排器可能按题材翻竖屏,Style Bible 之后按实际值回写项目行。
    const requestedAspect = parseRequestedAspect(aspect);
    if (requestedAspect) orchestrator.setAspect(requestedAspect);
    let recordedAspect: string | null = null; // 项目行此刻记着的画幅

    // v2.19 P0.2: 试拍图复用 — 用户在 create 页 "试拍 1 镜" 接受了某张图,
    // 直接当第 1 镜的 storyboard 渲染结果, 跳一次 MJ 调用 + 把整片画风锚定到那张图。
    // setter 内部校验地址(公网 / 站内), 非法值会被忽略, 不阻塞主流程。
    // v9.4.6: 多参元素 → 路由进既有 cref/seed 通道。只取公网与站内地址(data:URI 上传由 setter 自然忽略),
    // 且只在用户没显式给时兜底, 不覆盖用户选择。元素角色由货架标 / inferElementRole 推断。
    const elementBinding = bindElements(Array.isArray(references) ? references : []);
    // 站内地址照收:自部署默认把上传的图存在本机,原来只认 http,多参元素在那种部署上一张都用不上、也不提示
    const isHttpRef = (u?: string) => typeof u === 'string' && /^(https?:\/\/|\/api\/serve-file\?)/i.test(u);
    const boundCref = elementBinding.crefImages.find(isHttpRef);
    const boundSref = elementBinding.srefImages.find(isHttpRef);

    const effectiveSeed = (previewSeedImage && typeof previewSeedImage === 'string' ? previewSeedImage : '') || boundSref || '';
    if (effectiveSeed) {
      orchestrator.setPreviewSeedImage(effectiveSeed);
      if (!previewSeedImage && boundSref) send('status', { message: '多参:风格元素已锚定整片画风 (sref)' });
    }

    // v9.4.6 收尾: 多参「场景/道具」元素 → 分镜构图附加参考(低优先, 不挤占角色/画风锚)
    const boundSceneRefs = [...elementBinding.sceneImages, ...elementBinding.propImages].filter(isHttpRef);
    if (boundSceneRefs.length) {
      orchestrator.setSceneReferences(boundSceneRefs);
      send('status', { message: `多参:${boundSceneRefs.length} 个场景/道具元素已挂为构图参考` });
    }

    // ── v2.9 P0 Cameo: 注入项目级主角脸参考图(锁死全片 IP)──
    // 优先级: primaryCharacterRef > lockedCharacters[0] > projects.primary_character_ref
    // 必须在 runCharacterDesigner 之前锁,否则会被自动首帧覆盖
    //
    // v2.12 Phase 1 多角色锁脸:
    //   如果请求体带了 lockedCharacters[],把第一个有 imageUrl 的角色当作 primary
    //   (兜底现有单角色编排链路;Phase 2 会做 per-shot 角色路由,根据
    //    Writer 标的角色名匹配对应 cref)
    let effectiveCameoRef = primaryCharacterRef || '';
    // v12.198:净化抽为纯函数 lib/locked-characters(与项目详情页「角色档案」API 共用同一语义)
    const sanitizedLocked = sanitizeLockedCharacters(lockedCharacters);
    if (!effectiveCameoRef && sanitizedLocked.length > 0) {
      effectiveCameoRef = sanitizedLocked[0].imageUrl;
    }
    if (!effectiveCameoRef) {
      try {
        const row = await getDbDriver().get<{ primary_character_ref?: string }>('SELECT primary_character_ref FROM projects WHERE id = ?', [projectId]);
        if (row?.primary_character_ref) effectiveCameoRef = row.primary_character_ref;
      } catch {}
    }
    // v9.4.6: 多参「角色」元素兜底 → cref (用户没显式锁角色时, 多参角色图自动锁主角)
    // v9.4.9: 同时把该角色元素的强度 (weight) 作为 cref cw 覆盖
    if (!effectiveCameoRef && boundCref) {
      effectiveCameoRef = boundCref;
      const cw = elementBinding.primaryCharacterWeight;
      if (typeof cw === 'number') orchestrator.setPrimaryCharacterCw(cw);
      send('status', { message: `多参:角色元素已锁主角 (cref + DNA${typeof cw === 'number' ? `, cw ${cw}` : ''})` });
    }
    // v12.56.0 广告题材:产品/角色参考图自动抠净背景 → 锁主体跨镜复用保一致(电商核心痛点)。
    // gated:仅「商业题材 + 抠图后端可用(rembg/BG_REMOVAL_URL)」才抠;否则原样,零行为改动。非阻塞。
    // 注:抠图产物喂外部引擎需公网可达 → 生产建议 STORAGE_DRIVER=s3(local 仅 UI/本地合成可用)。
    if (effectiveCameoRef) {
      try {
        const { isCommercialIdea } = await import('@/lib/end-card');
        const { bgRemovalAvailable, prepProductReferences } = await import('@/lib/image-tools/bg-removal');
        if (isCommercialIdea(idea) && bgRemovalAvailable()) {
          const [cut] = await prepProductReferences([effectiveCameoRef]);
          if (cut && cut !== effectiveCameoRef) {
            effectiveCameoRef = cut;
            send('status', { message: '产品参考图已抠净背景 → 锁主体跨镜复用保一致' });
          }
        }
      } catch (e) { console.warn('[create] 产品抠图预处理失败(非阻塞):', e instanceof Error ? e.message : e); }
    }
    if (effectiveCameoRef) {
      orchestrator.setPrimaryCharacterRef(effectiveCameoRef);
    }

    // v2.12 Phase 2: 把 sanitizedLocked 注入 orchestrator,启用 per-shot 角色路由。
    // 必须在 runDirector / runCharacterDesigner 之前调用。
    if (sanitizedLocked.length > 0) {
      orchestrator.setLockedCharacters(sanitizedLocked);
    }

    // v2.11 #4 Writer-Editor 闭环: 把 projectId 注入 orchestrator,
    // 让 runWriter 能查历史评分、runEditor 完成后能写回评分。
    orchestrator.setProjectId(projectId);

    // 新项目按请求人建档，重跑保留项目原属主。没有身份就停止，不能记到其他用户。
    const existing = await getProject(projectId);
    const userId = input.actorId || existing?.user_id;
    if (!userId) {
      send('error', { message: '缺少创作账号，请重新登录并发起创作', code: 'missing_actor' });
      return;
    }
    try {
      orchestrator.setUserId(userId);
      // v2.12 Phase 1: 把 lockedCharacters[] 持久化到 projects.locked_characters
      // (单一角色仍同步进 primary_character_ref,见上方 effectiveCameoRef 逻辑)
      // v2.12 Sprint A.3: 同步 upsert 到 global_assets,跨项目复用 Character Bible
      const lockedJson = sanitizedLocked.length > 0 ? JSON.stringify(sanitizedLocked) : '[]';
      // 推迟到 INSERT/UPDATE 后再 upsert bible(需要 projectId 已存在)
      const bibleUpsertList: Array<{ name: string; role: 'lead' | 'antagonist' | 'supporting' | 'cameo'; cw: number; imageUrl: string; traits?: any }> = sanitizedLocked;
      if (!existing) {
        // v9.0.2: 走 project-repo (双驱动) — 创作管线建项目, 带 style/cameo/locked
        await insertProjectFull({
          id: projectId, userId, title: idea.slice(0, 30), description: idea,
          coverUrls: [], status: 'active',
          aspect: orchestrator.getAspect(), // v10.6.0 项目级画幅;v12.468 起与编排器实际所用一致(没指定时题材翻转在 Style Bible 后回写)
          styleId: style || null, primaryCharacterRef: effectiveCameoRef || null,
          lockedCharacters: sanitizedLocked,
          language: productionLanguage.language, // issue #2:这次出片用的语言
        });
        recordedAspect = orchestrator.getAspect();
        console.log(`[DB] Project created: ${projectId}${style ? ` (style=${style})` : ''}${sanitizedLocked.length ? ` lockedChars=${sanitizedLocked.length}` : ''}`);
      } else {
        // 已存在就 UPDATE —— 用户可能在同一个 projectId 下换了风格重跑
        // v9.0.2: 走 project-repo; style_id COALESCE 语义保留 (仅传了 style 才覆盖)
        // v12.468:续跑 / 重跑没带画幅 → 沿用项目行(上一轮实际出片的画幅),否则续跑段会退回 16:9、与已出的镜头不一致
        if (!requestedAspect && isProjectAspect(existing.aspect)) orchestrator.setAspect(existing.aspect);
        recordedAspect = requestedAspect ?? existing.aspect ?? null;
        try {
          await updateProjectById(projectId, {
            ...(style ? { style_id: style } : {}),
            ...(requestedAspect ? { aspect: requestedAspect } : {}), // v10.6.0 换画幅重跑时同步
            locked_characters: lockedJson,
            ...(effectiveCameoRef ? { primary_character_ref: effectiveCameoRef } : {}),
          });
          await upsertLockedCharacters(projectId, sanitizedLocked); // v12.2.5 双写归一表(重跑路径)
        } catch (e) {
          console.warn(`[DB] style/locked_characters update failed for ${projectId}:`, e);
        }
        // issue #2:续跑 / 重跑也记下这次实际用的语言(这一版之前建的项目借此补上)。
        // 和上面的画风 / 锁脸一样是项目设置,写不进去不拦这次出片(编排器已经拿到语言了),只留一行日志。
        await recordProjectLanguage(projectId, productionLanguage.language);
        console.log(`[DB] Project exists: ${projectId}${style ? ` (style updated=${style})` : ''}${sanitizedLocked.length ? ` lockedChars=${sanitizedLocked.length}` : ''}`);
      }

      if (input.reviewedVideo) {
        const { saveVideoProfile } = await import('./repos/video-profile-repo');
        await saveVideoProfile(projectId, input.reviewedVideo);
      }

      // v2.12 Sprint A.3: 项目落库后,把每个 lockedCharacter upsert 到 global_assets(Character Bible)
      // 失败不阻塞主流程 — 这只是跨项目记忆增强,即使写不进库,本项目仍能正常生成
      if (bibleUpsertList.length > 0) {
        try {
          const { upsertCharacterBible } = await import('@/lib/repos/global-asset-repo'); // v9.0.3b: async, 双驱动
          for (const c of bibleUpsertList) {
            try {
              await upsertCharacterBible({
                userId,
                projectId,
                name: c.name,
                bible: {
                  role: c.role,
                  cw: c.cw,
                  imageUrl: c.imageUrl,
                  traits: c.traits ?? null,
                  sampleFaces: [c.imageUrl],
                },
              });
            } catch (e) {
              console.warn(`[Bible] upsert failed for ${c.name}:`, e instanceof Error ? e.message : e);
            }
          }
          console.log(`[Bible] upserted ${bibleUpsertList.length} character bible(s) for project ${projectId}`);
        } catch (e) {
          console.warn('[Bible] module import failed:', e instanceof Error ? e.message : e);
        }
      }
    } catch (e) {
      console.error('[DB] Project creation failed:', e);
      send('error', { message: '项目创建失败，请重试' });
      return;
    }

    send('agents', orchestrator.getAllAgents());
    send('projectId', { projectId });

    // ── v10.4.2 幂等续跑:attempt>1 时装载已有产物,后续各阶段「有则跳过」(不重复生成/计费)──
    const cp: PipelineCheckpoints = opts?.resume ? await loadCheckpoints(projectId) : emptyCheckpoints();
    if (requirements.animation) {
      cp.videos = cp.videos.filter(v => !v.isAnimatic && hasStoryboardImage(v.videoUrl));
      if (cp.script?.shots?.some((s: { shotNumber: number }) => !cp.videos.some(v => v.shotNumber === s.shotNumber)) ||
          !Array.isArray(cp.editResult?.composedShots)) {
        cp.hasFinalVideo = false;
        cp.review = null;
      }
    }
    if (requirements.mandarinVoice && cp.editResult?.mixedSpeech !== true) {
      cp.hasFinalVideo = false;
      cp.review = null;
    }
    if (opts?.resume) {
      console.log(`[Resume] ${projectId} 断点装载: ${checkpointSummary(cp)}`);
      send('status', { message: `[续跑] 已装载断点产物:${checkpointSummary(cp)}` });
    }

    // ── 1. Director ──
    if (cp.plan) {
      plan = cp.plan;
      send('step', { step: 'director' });
      send('status', { message: '[续跑] 导演计划已就绪,跳过' });
      send('plan', plan);
    } else if (prepared && Array.isArray(prepared.shots) && prepared.shots.length) {
      // v11.1.2 拉片复刻:从替换后的 shots 合成 plan(角色/场景取真实替换值),
      // 跳过 Director —— 它只拿到「基于拉片结构复刻」synopsis 会回退占位角色,渲染错主体
      const { buildReplicaPlan } = await import('./pull-sheet-replace');
      plan = buildReplicaPlan(
        (prepared.shots as any[]).map((sh) => ({ characters: sh.characters || [], scene: sh.sceneDescription || '' })),
        { style: effectiveStyle || '', ...(sourceReview && { genre: '原稿' }) },
      );
      send('step', { step: 'director' });
      send('status', { message: sourceReview ? '按原稿建立场次和角色，跳过创意扩写。' : '拉片复刻:按原片结构合成导演计划(跳过创意导演)...' });
      send('plan', plan);
      await saveAsset(projectId, 'plan', '导演计划', plan);
    } else try {
      send('step', { step: 'director' });
      send('status', { message: 'AI 导演正在分析创意...' });
      plan = await orchestrator.runDirector(directorIdea);
      // v10.4.2: 计划落库 —— 此前只在内存,续跑会被迫重跑导演(多一次 LLM 计费)
      await saveAsset(projectId, 'plan', '导演计划', plan);
      send('agents', orchestrator.getAllAgents());
      send('plan', plan);
    } catch (e) {
      console.error('[Stream] Director failed:', e);
      send('status', { message: '导演分析出错，使用默认计划...' });
    }

    if (!plan) { send('error', { message: '导演计划生成失败' }); return; }

    // 主角名按同一套规则比(繁简、全半角、标点不算不同):用户写「陳曉明」、导演写「陈晓明」不该被判成缺主角
    if (requirements.lead && !plan.characters?.some((c: { name: string }) => nameKey(c.name) === nameKey(requirements.lead))) {
      await blockProduction('director', [`导演角色表缺少指定主角「${requirements.lead}」`]);
      return;
    }

    // ── 1.5 Style Bible ── v2.20 P0.1: 渲染 1 张全片视觉锚点帧
    if (cp.styleBibleUrl) {
      send('step', { step: 'styleBible' });
      send('styleBible', { url: cp.styleBibleUrl });
      send('status', { message: '[续跑] Style Bible 已就绪,跳过' });
    } else try {
      send('step', { step: 'styleBible' });
      send('status', { message: '渲染 Style Bible 帧 — 锁定全片画风...' });
      const bibleUrl = await orchestrator.runStyleBibleArtist(plan);
      if (bibleUrl) {
        send('styleBible', { url: bibleUrl });
        await saveAsset(projectId, 'styleBible', 'Style Bible Key Art', { url: bibleUrl });
      }
    } catch (e) {
      console.warn('[Stream] Style Bible 渲染失败, 继续走老路径:', e);
    }

    // v12.468:没指定画幅时,编排器在 Style Bible 这一步可能按题材把 16:9 翻成 9:16 —— 之后所有镜头都按翻后的出。
    // 修前这次翻转不回写,项目行记 16:9、成片是 9:16;项目页、分发、单镜重生读的都是项目行。
    const actualAspect = orchestrator.getAspect();
    if (actualAspect !== recordedAspect) {
      try {
        await updateProjectById(projectId, { aspect: actualAspect });
        recordedAspect = actualAspect;
        send('status', { message: `项目画幅按实际出片记为 ${actualAspect}` });
      } catch (e) { console.warn('[DB] aspect 回写失败:', e instanceof Error ? e.message : e); }
    }

    // ── 2. Writer ──
    if (cp.script) {
      script = cp.script;
      send('step', { step: 'writer' });
      send('status', { message: '[续跑] 剧本已就绪,跳过' });
      send('script', script);
      orchestrator.setWriterScript(script);
    } else if (prepared && Array.isArray(prepared.shots) && prepared.shots.length) {
      // v11.1.2 拉片复刻:用预构脚本,跳过 Writer 创意(保原片镜头结构/时长)
      script = prepared;
      send('step', { step: 'writer' });
      send('status', { message: sourceReview ? '按原稿拆镜，保留说话人和对白。' : '拉片复刻:按原片结构构建脚本(跳过创意编剧)...' });
      send('script', script);
      // v12.278:必须带上 pacingReport —— 此前只存 {synopsis,title,shots,theme},
      // 节奏审计结果**从不落库**:它只经 SSE 推给前端、再被 store.updateAsset 写进
      // Zustand 客户端状态(纯 set,不打服务端)。于是项目页「节奏分析」tab 在**刷新后空白**,
      // 而这恰是本项目最核心的差异化能力(全部竞品都没有的一项)。
      await saveAsset(projectId, 'script', '剧本', { synopsis: script.synopsis, title: script.title, shots: script.shots, theme: (script as any).theme, pacingReport: (script as any).pacingReport ?? null });
      orchestrator.setWriterScript(script);
    } else try {
      send('step', { step: 'writer' });
      send('status', { message: 'AI 编剧正在运用麦基方法论创作剧本...' });
      script = await orchestrator.runWriter(plan);

      // v12.65.0 广告合规:商业题材台词过《广告法》红线(最/第一/根治…自动替换安全表达)。
      // 台词会被烧成字幕 + TTS 成旁白 → 必须在落地前净化;非商业题材零改动。
      try {
        const { isCommercialIdea, ensureCtaEnding } = await import('@/lib/end-card');
        if (isCommercialIdea(idea) && Array.isArray((script as any)?.shots)) {
          const { sanitizeScriptDialogues } = await import('@/lib/ad-compliance');
          const hits = sanitizeScriptDialogues((script as any).shots);
          if (hits.length > 0) {
            console.warn(`[create] v12.65 广告合规净化 ${hits.length} 处: ${hits.slice(0, 5).map((h) => h.word).join('、')}`);
            send('status', { message: `⚖️ 广告合规:已替换 ${hits.length} 处违禁用语(${[...new Set(hits.map((h) => h.category))].join('/')})` });
          }
          // v12.72.0 CTA 收尾保障:末镜无号召则补确定性 CTA(片尾卡与口播都吃它)
          // v12.118:按创意语种补对应语言的 CTA(英文片此前会被塞中文 CTA)
          // issue #2:用这次定下的剧本语言,不再拿创意文字现判 —— 中文创意、选了俄语的广告,原来会被补一句中文 CTA
          const ctaFix = ensureCtaEnding((script as any).shots, (script as any).title || '', productionLanguage.language);
          if (ctaFix.added) {
            console.log(`[create] v12.72 CTA 收尾已补: ${ctaFix.cta}`);
            send('status', { message: `📣 已为广告补 CTA 收尾:「${ctaFix.cta}」` });
          }
        }
      } catch (e) { console.warn('[create] 广告合规检查失败(非阻塞):', e instanceof Error ? e.message : e); }

      send('agents', orchestrator.getAllAgents());
      send('script', script);
      await saveAsset(projectId, 'script', '剧本', { synopsis: script.synopsis, title: script.title, shots: script.shots, theme: (script as any).theme, pacingReport: (script as any).pacingReport ?? null });
      // v2.13.5 修复"角色/场景设计与剧本无关"的核心一步:
      // 把 Writer 产出的真实剧本注入 orchestrator,后续 Character/Scene 设计器
      // 在 idea-input 路径下也能拿到"真剧情",而不是只有 Director plan 的占位描述。
      orchestrator.setWriterScript(script);
    } catch (e) {
      console.error('[Stream] Writer failed:', e);
      send('status', { message: '编剧创作出错，继续下一步...' });
    }

    if (!script) { send('error', { message: '剧本生成失败' }); return; }

    // ── Gate: after-script ──
    const checkOriginal = async () => {
      const problem=sourceReview?.check(script);
      if (!problem) return true;
      await blockProduction('writer',[problem]);
      return false;
    };
    if (!await checkOriginal()) return;
    if (enableGates) {
      const gateResult = await orchestrator.waitForGate('after-script', { script, plan });
      if (gateResult?.action === 'edit' && gateResult.editedData) {
        const issue = sourceReview?.check(gateResult.editedData);
        if (issue) { await blockProduction('writer',[issue]); return; }
        script = gateResult.editedData;
        if (sourceReview) {
          for (const [i,shot] of script.shots.entries()) shot.scriptSource=sourceReview.script.shots[i].scriptSource;
        }
        send('script', script);
      }
    }

    for (const shot of script.shots ?? []) {
      if (!(Number(shot.duration) > 0) && requirements.defaultShotSeconds) shot.duration = requirements.defaultShotSeconds;
    }
    const scriptProblems = scriptRequirements(requirements, script.shots ?? []);
    if (scriptProblems.length) {
      await blockProduction('writer', scriptProblems);
      return;
    }

    // ── v12.455 节奏门禁 ──
    // 放在人工闸门之后:闸门里改过的剧本按改后的内容审。放在角色设计之前:那是第一笔大头出图开销。
    // 续跑(cp.script)也会走到这里并重审 —— 同一份不达标的剧本续跑不会被悄悄放过去。
    {
      const { gateScriptForProduction, pacingGateBlockMessage } = await import('@/lib/pacing-gate');
      const priorReport = (script as any)?.pacingReport;
      const gate = gateScriptForProduction(script, {
        requestedMode: pacingGate, genre: plan?.genre, idea,
        replica: Boolean(replicaScript), override: pacingOverride === true,
      });
      if (gate.verdict !== 'skip' || gate.reasons.length > 0) {
        send('pacingGate', { mode: gate.mode, verdict: gate.verdict, reasons: gate.reasons, passed: gate.report?.passed ?? null });
      }
      // 开了 block 却因语种/拉片复刻没审:必须说出来,不能让人以为「审过了」
      if (gate.verdict === 'skip' && gate.mode === 'block' && gate.reasons.length > 0) {
        send('status', { message: `节奏门禁这次没有生效:${gate.reasons[0]}` });
      }
      if (gate.verdict === 'block' || gate.verdict === 'override') {
        // 剧本连同重审报告和门禁结论落库:被拦的人要能在项目页看到为什么、改完再续跑。
        // saveAsset 目前自己吞异常;外面再包一层是防它以后改成抛 —— 落库失败绝不能挡住下面的终态拦截
        // (否则一次库抖动就让拦截变成普通异常,worker 按次数重试)。
        try {
          const pacingGateRecord = { mode: gate.mode, verdict: gate.verdict, reasons: gate.reasons, at: new Date().toISOString() };
          await saveAsset(projectId, 'script', '剧本', { synopsis: script.synopsis, title: script.title, shots: script.shots, theme: (script as any).theme, pacingReport: gate.report ?? priorReport ?? null, pacingGate: pacingGateRecord });
        } catch (e) {
          console.warn(`[PacingGate] ${projectId} 门禁结论落库失败(不影响拦截):`, e instanceof Error ? e.message : e);
        }
      }
      if (gate.verdict === 'block') {
        const message = pacingGateBlockMessage(gate);
        console.warn(`[PacingGate] ${projectId} 拦下: ${gate.reasons.slice(0, 3).join(' | ')}`);
        // 项目不能停在「创作中」:SSE 直通路径没有 worker 替它收尾(同 v12.433 收尾段的口径)
        try { await updateProjectById(projectId, { status: 'failed', script_data: JSON.stringify(script) }); } catch {}
        // terminal:true —— 队列 worker 据此直接判终态,不拿同一份剧本把重试次数白跑完;
        // retryable:false —— 界面不给「重试此步」按钮(重试同一剧本必然再被拦)
        send('error', { message, code: 'PACING_GATE_BLOCKED', userMsg: message, retryable: false, terminal: true, stage: 'script' });
        return;
      }
      if (gate.verdict === 'override') {
        console.warn(`[PacingGate] ${projectId} 节奏不达标,按用户确认放行: ${gate.reasons.slice(0, 3).join(' | ')}`);
        send('status', { message: `⚠️ 剧本节奏审计未通过,已按你的确认继续拍(已记录):${gate.reasons.slice(0, 2).join(';')}` });
      }
    }

    // ── 3 + 4. Character Designer 和 Scene Designer 并行 ──
    // v2.18: 这两步互不依赖, 都只需要 plan + script. 并行可省 30-60s 创作时长。
    // gates 模式下保持串行 (after-characters gate 语义依赖顺序)。
    const runCharacterStep = async () => {
      if (cp.characters.length > 0) {
        send('characters', cp.characters);
        send('status', { message: `[续跑] 角色已就绪(×${cp.characters.length}),跳过重绘` });
        return cp.characters;
      }
      try {
        send('status', { message: 'AI 角色设计师正在绘制角色三视图...' });
        const result = await orchestrator.runCharacterDesigner(plan.characters);
        send('agents', orchestrator.getAllAgents());
        send('characters', result);
        // 保存角色图片到资产库（直接带上 mediaUrls，不依赖二次 UPDATE）
        for (const c of result as any[]) {
          const mediaUrls = c.imageUrl && !c.imageUrl.startsWith('data:') ? [c.imageUrl] : [];
          await saveAsset(projectId, 'character', c.character || c.name, {
            description: c.description || c.prompt || '',
            appearance: c.appearance || '',
          }, mediaUrls);
        }
        // v2.11 #2: 同时写入用户的全局角色库 (global_assets)
        try {
          const { listGlobalAssets, createGlobalAsset, updateGlobalAsset, recordAssetUsage } = await import('@/lib/repos/global-asset-repo'); // v9.0.3b: async, 双驱动
          const existing = await listGlobalAssets({ userId, type: 'character', limit: 200, offset: 0 });
          let saved = 0;
          for (const c of result) {
            const charName = c.character || c.name;
            if (!charName) continue;
            const thumbUrl = c.imageUrl && !c.imageUrl.startsWith('data:') ? c.imageUrl : '';
            const found = existing.find((a: any) => a.name === charName);
            if (found) {
              const updates: any = {};
              if (!found.thumbnail && thumbUrl) updates.thumbnail = thumbUrl;
              if (c.description && c.description.length > (found.description || '').length) {
                updates.description = c.description;
              }
              if (Object.keys(updates).length > 0) {
                await updateGlobalAsset(found.id, userId, updates);
              }
              await recordAssetUsage(found.id, userId, projectId);
            } else {
              await createGlobalAsset({
                userId,
                type: 'character',
                name: charName,
                description: c.description || '',
                thumbnail: thumbUrl,
                visualAnchors: [c.appearance].filter(Boolean) as string[],
                metadata: { firstProjectId: projectId, prompt: c.prompt || '' },
                tags: [],
              });
              saved++;
            }
          }
          if (saved > 0) {
            send('status', { message: `已把 ${saved} 个新角色登记到角色库` });
          }
        } catch (e) {
          console.warn('[Stream] global_assets character save failed:', e);
        }
        return result;
      } catch (e) {
        console.error('[Stream] Character Designer failed:', e);
        send('status', { message: '角色设计出错，继续下一步...' });
        return [] as any[];
      }
    };

    const runSceneStep = async () => {
      if (cp.scenes.length > 0) {
        send('scenes', cp.scenes);
        send('status', { message: `[续跑] 场景已就绪(×${cp.scenes.length}),跳过重绘` });
        return cp.scenes;
      }
      try {
        send('status', { message: 'AI 场景设计师正在设计场景概念图...' });
        // v2.13.5: 用 Writer 的 shots 把 plan.scenes 的 description 加厚
        const enrichedScenes = enrichScenesFromWriterScript(plan.scenes, script);
        const result = await orchestrator.runSceneDesigner(enrichedScenes);
        send('agents', orchestrator.getAllAgents());
        send('scenes', result);
        // 保存场景图片到资产库（过滤 mock data URI）
        for (const s of result as any[]) {
          const mediaUrls = s.imageUrl && !s.imageUrl.startsWith('data:') ? [s.imageUrl] : [];
          await saveAsset(projectId, 'scene', s.name, { description: s.description, location: s.name }, mediaUrls);
        }
        // v2.11 #2: 场景同步登记到全局场景库
        try {
          const { listGlobalAssets, createGlobalAsset, updateGlobalAsset, recordAssetUsage } = await import('@/lib/repos/global-asset-repo'); // v9.0.3b: async, 双驱动
          const existing = await listGlobalAssets({ userId, type: 'scene', limit: 300, offset: 0 });
          for (const s of result) {
            const sceneName = s.name;
            if (!sceneName) continue;
            const thumbUrl = s.imageUrl && !s.imageUrl.startsWith('data:') ? s.imageUrl : '';
            const found = existing.find((a: any) => a.name === sceneName);
            if (found) {
              const updates: any = {};
              if (!found.thumbnail && thumbUrl) updates.thumbnail = thumbUrl;
              if (s.description && s.description.length > (found.description || '').length) {
                updates.description = s.description;
              }
              if (Object.keys(updates).length > 0) await updateGlobalAsset(found.id, userId, updates);
              await recordAssetUsage(found.id, userId, projectId);
            } else {
              await createGlobalAsset({
                userId, type: 'scene', name: sceneName,
                description: s.description || '',
                thumbnail: thumbUrl,
                metadata: { firstProjectId: projectId },
                tags: [],
              });
            }
          }
        } catch (e) {
          console.warn('[Stream] global_assets scene save failed:', e);
        }
        return result;
      } catch (e) {
        console.error('[Stream] Scene Designer failed:', e);
        send('status', { message: '场景设计出错，继续下一步...' });
        return [] as any[];
      }
    };

    send('step', { step: 'design' });
    if (enableGates) {
      // gate 模式: 顺序跑, 保留 after-characters gate
      characters = await runCharacterStep();
      const gateResult = await orchestrator.waitForGate('after-characters', { characters });
      if (gateResult?.action === 'edit' && gateResult.editedData) {
        characters = gateResult.editedData;
        send('characters', characters);
      }
      scenes = await runSceneStep();
    } else {
      // 普通模式: 并行跑, 创作时长省 30-60s
      send('status', { message: '🚀 角色与场景设计并行启动...' });
      const [chars, scns] = await Promise.all([runCharacterStep(), runSceneStep()]);
      characters = chars;
      scenes = scns;
    }

    // ── 5a. Storyboard Planning（纯文本分镜规划）──
    let storyboardPlans: any[] = [];
    if (cp.storyboardPlans.length > 0) {
      storyboardPlans = cp.storyboardPlans;
      send('step', { step: 'storyboardPlan' });
      send('status', { message: `[续跑] 分镜规划已就绪(×${storyboardPlans.length}),跳过` });
      send('storyboardPlans', storyboardPlans);
    } else try {
      send('step', { step: 'storyboardPlan' });
      send('status', { message: 'AI 分镜师正在规划分镜描述...' });
      storyboardPlans = await orchestrator.runStoryboardArtist(script, characters, scenes);
      send('agents', orchestrator.getAllAgents());
      send('storyboardPlans', storyboardPlans);
      // 保存分镜（含图片 URL，如果有的话）
      for (const sb of storyboardPlans as any[]) {
        const mediaUrls = sb.imageUrl && !sb.imageUrl.startsWith('data:') ? [sb.imageUrl] : [];
        await saveAsset(projectId, 'storyboard', `镜头 ${sb.shotNumber}`, {
          description: sb.prompt,
          planData: (sb as any).planData,
          duration: 10,
        }, mediaUrls, sb.shotNumber);
      }
    } catch (e) {
      console.error('[Stream] Storyboard Planning failed:', e);
      send('status', { message: '分镜规划出错，继续下一步...' });
    }

    // ── 5b. 分镜图渲染（2路并发，每张3分钟超时）──
    // 生成每个镜头的分镜图，作为视频生成的 first_frame_image
    // 这是"角色+场景+分镜脚本→镜头"一致性管线的关键环节
    try {
      send('step', { step: 'storyboardRender' });
      // v10.4.2 幂等:只补渲染还没有图的镜头(项目+镜头+阶段粒度)
      const doneShots = new Set(cp.storyboards.map((s: any) => s.shotNumber));
      const pendingPlans = (storyboardPlans as any[]).filter((sb: any) => !doneShots.has(sb.shotNumber));
      if (pendingPlans.length === 0 && cp.storyboards.length > 0) {
        storyboards = cp.storyboards;
        send('status', { message: `[续跑] 分镜图已全部渲染(×${storyboards.length}),跳过` });
      } else {
        if (doneShots.size > 0) send('status', { message: `[续跑] 已有 ${doneShots.size} 镜分镜图,补渲染 ${pendingPlans.length} 镜` });
        send('status', { message: 'AI 分镜师正在渲染分镜图（角色+场景一致性）...' });
        const rendered = await orchestrator.runStoryboardRenderer(pendingPlans, script, characters, scenes);
        storyboards = [...cp.storyboards, ...rendered].sort((a: any, b: any) => (a.shotNumber ?? 0) - (b.shotNumber ?? 0));
      }
      send('agents', orchestrator.getAllAgents());
      send('storyboards', storyboards);
      // 更新分镜资产（添加渲染后的图片URL + Sprint A.1 cameo 痕迹, A.4 仪表盘消费）
      for (const sb of storyboards as any[]) {
        const mediaUrls = sb.imageUrl && !sb.imageUrl.startsWith('data:') ? [sb.imageUrl] : [];
        await saveAsset(projectId, 'storyboard', `镜头 ${sb.shotNumber}`, {
          description: sb.prompt,
          planData: (sb as any).planData,
          duration: 10,
          // v2.12 Sprint A.4: cameo retry 痕迹落库, 详情页"分镜" tab 直接读 data 渲染徽章
          ...(sb.imageUrl && !hasStoryboardImage(sb.imageUrl) && { provenance: 'placeholder' }),
          referenceTrace: sb.referenceTrace,
          cameoScore: sb.cameoScore,
          cameoRetried: sb.cameoRetried,
          cameoAttempts: sb.cameoAttempts,
          cameoFinalCw: sb.cameoFinalCw,
          cameoReason: sb.cameoReason,
          cameoNeedsReview: sb.cameoNeedsReview, // v12.2.8 待人工复核标记
        }, mediaUrls, sb.shotNumber);
      }
    } catch (e) {
      console.error('[Stream] Storyboard Rendering failed:', e);
      send('status', { message: '分镜图渲染出错，使用文本分镜继续...' });
      storyboards = storyboardPlans;
      send('storyboards', storyboards);
    }

    const demoPilot = !!input.pilotAttempt && process.env.MOCK_ENGINES === '1';
    if (requirements.animation && !demoPilot) {
      const realBoards = new Set(storyboards.filter(b => hasStoryboardImage(b.imageUrl)).map(b => b.shotNumber));
      const missing = script.shots.filter((s: { shotNumber: number }) => !realBoards.has(s.shotNumber));
      if (missing.length) {
        await blockProduction('storyboardRender', ['缺少动画分镜图，镜号 ' + missing.map((s: { shotNumber: number }) => s.shotNumber).join('、')], true);
        return;
      }
    }
    if (input.pilotAttempt) {
      send('step', { step: 'pilot' });
      try {
        const { renderSeriesPilot } = await import('./series-pilot-render');
        const { storagePut } = await import('./storage');
        const { bytes, duration } = await renderSeriesPilot(script.shots, storyboards, orchestrator.getAspect(), demoPilot);
        const { url } = await storagePut(bytes, 'video/mp4', '.mp4');
        await upsertAsset({
          projectId, type: 'pilot_video', name: '试制集 · 静音分镜样片',
          data: { duration, pilotAttempt: input.pilotAttempt, isAnimatic: true, demo: demoPilot },
          mediaUrls: [url], persistentUrl: url,
        });
        await updateProjectById(projectId, { status: 'draft' });
        send('complete', { projectId, pilot: true });
      } catch {
        await blockProduction('pilot', ['试制未完成。请检查分镜图、时长、FFmpeg 和媒体存储。']);
      }
      return;
    }
    send('step', { step: 'video' });
    // ── 6. Video Producer（角色图+场景图+分镜脚本→Veo，增强一致性）──
    // SSE 心跳：视频生成耗时长，定期发送心跳防止连接超时
    const heartbeatInterval = setInterval(() => {
      try { send('heartbeat', { ts: Date.now() }); } catch {}
    }, 15000); // 每15秒一次心跳

    try {
      const activeProvider = videoProvider || 'veo';
      const providerLabel = activeProvider === 'veo' || activeProvider === 'veo3.1' ? 'Veo 3.1' : 'Minimax';
      // v10.4.2 幂等:只补生成还没有视频的镜头
      let stopped: HardBudgetError | SubmissionPending | undefined;
      const doneVideoShots = new Set(cp.videos.map((v: any) => v.shotNumber));
      const pendingBoards = (storyboards as any[]).filter((sb: any) => !doneVideoShots.has(sb.shotNumber));
      if (pendingBoards.length === 0 && cp.videos.length > 0) {
        videos = cp.videos;
        send('status', { message: `[续跑] 镜头视频已全部生成(×${videos.length}),跳过` });
      } else {
        if (doneVideoShots.size > 0) send('status', { message: `[续跑] 已有 ${doneVideoShots.size} 镜视频,补生成 ${pendingBoards.length} 镜` });
        send('status', { message: `AI 视频制作正在逐条生成视频（${providerLabel}，共 ${pendingBoards.length} 个镜头）...` });
        receiveVideo = true;
        const made = await orchestrator.runVideoProducer(pendingBoards, activeProvider, characters, scenes, script, input.videoRunId)
          .catch((error: unknown) => {
            if (!(error instanceof HardBudgetError || error instanceof SubmissionPending)) throw error;
            stopped = error instanceof SubmissionPaused ? error : error instanceof SubmissionPending ? new SubmissionPending() : new HardBudgetError();
            return error.completed;
          });
        // Reconcile only results from this run. A checkpoint is a lossy projection
        // and writing it back would discard provenance and restart old transfers.
        for (const v of made) arrivals.add(v);
        videos = [...cp.videos, ...made].sort((a: any, b: any) => (a.shotNumber ?? 0) - (b.shotNumber ?? 0));
      }
      send('agents', orchestrator.getAllAgents());
      send('videos', videos); // 发送完整视频列表（前端可能已通过 videoClip 逐条收到）
      await arrivals.flush();
      if (stopped) throw stopped;
    } catch (e) {
      if (e instanceof SubmissionPending) throw e;
      stopOnHardBudget(e);
      console.error('[Stream] Video Producer failed:', e);
      send('status', { message: '视频生成出错，继续下一步...' });
    } finally {
      receiveVideo = false;
      clearInterval(heartbeatInterval);
      await arrivals.flush();
    }

    // Guard resumed and edited scripts at the last boundary before voice and subtitle work.
    if (!await checkOriginal()) return;
    if (requirements.animation) {
      const motion = new Set(videos.filter(v => v.videoUrl && !v.isAnimatic && hasStoryboardImage(v.videoUrl)).map(v => v.shotNumber));
      const missing = script.shots.filter((s: { shotNumber: number }) => !motion.has(s.shotNumber));
      if (missing.length) {
        await blockProduction('video', ['未生成动态动画，镜号 ' + missing.map((s: { shotNumber: number }) => s.shotNumber).join('、')], true);
        return;
      }
    }

    const editAndSave = async (sourceVideos: typeof videos) => {
      editResult = await orchestrator.runEditor(sourceVideos, script);
      send('agents', orchestrator.getAllAgents());
      send('editResult', editResult);
      await saveAsset(projectId, 'timeline', '剪辑时间线', editResult);
      // 保存最终成片视频URL
      if (editResult.finalVideoUrl) {
        await saveAsset(projectId, 'final_video', '最终成片', { duration: editResult.totalDuration, hasBgm: !!(editResult as any).hasBgm, hasVoiceover: !!(editResult as any).hasVoiceover, audible: !!((editResult as any).hasBgm || (editResult as any).hasVoiceover) }, [editResult.finalVideoUrl]);
      }
    };

    // ── 7. Editor（含配乐生成）──
    if (cp.hasFinalVideo) {
      editResult = cp.editResult;
      send('step', { step: 'editor' });
      send('status', { message: '[续跑] 已有成片,跳过剪辑合成' });
      if (editResult) send('editResult', editResult);
    } else try {
      send('step', { step: 'editor' });
      send('status', { message: 'AI 剪辑师正在剪辑合成完整视频并生成配乐...' });
      await editAndSave(videos);
      // 保存配乐
      if (editResult.musicUrl) {
        await saveAsset(projectId, 'music', '背景配乐', { duration: editResult.totalDuration }, [editResult.musicUrl]);
      }
      // v12.66.0 成片质检报告(质量防线事件账本:哪些镜被重生/兜底、健康分)
      // v12.85.0:出片即自动发布预检(三平台硬指标),并入质检报告 —— 不用等用户手动调端点
      if ((editResult as any).qualityReport) {
        const reportData: any = { ...(editResult as any).qualityReport };
        try {
          if (editResult.finalVideoUrl?.startsWith('/api/serve-file')) {
            // v12.241:走验签+白名单(本进程刚生成的成片 URL 已带签名,验签可过)
            const lp = resolveVerifiedServeFilePath(editResult.finalVideoUrl) || '';
            if (lp) {
              const { probeVideoIntegrity } = await import('@/services/video-composer');
              const probe = await probeVideoIntegrity(lp);
              if (probe.ok) {
                const { preflightAll } = await import('@/lib/publish-preflight');
                const preflight = preflightAll({
                  width: probe.width || 0, height: probe.height || 0,
                  durationSec: probe.durationSec || 0, hasAudio: !!probe.hasAudio, sizeBytes: probe.sizeBytes || 0,
                });
                reportData.preflight = preflight;
                const blocked = preflight.filter((p) => !p.pass);
                if (blocked.length > 0) {
                  send('status', { message: `⚠️ 发布预检:${blocked.map((p) => `${p.label}(${p.issues[0]})`).join(';')}` });
                } else {
                  send('status', { message: '✅ 发布预检:抖音/小红书/视频号 三平台硬指标全过' });
                }
              }
            }
          }
        } catch (e) { console.warn('[create] v12.85 发布预检失败(非阻塞):', e instanceof Error ? e.message : e); }
        await saveAsset(projectId, 'quality_report', '成片质检报告', reportData);
      }

      // ── v2.11 #4 Writer-Editor 闭环: Editor 成片后对最终视频打 3 维分 ──
      // 异步跑(fire-and-forget),不阻塞下一步的 Producer Review
      // 结果会写进 project_quality_scores,下次 runWriter 时自动读取
      if (editResult.finalVideoUrl) {
        scoreFinalVideo(editResult.finalVideoUrl, 4)
          .then(async (score) => {
            if (!score) return;
            try {
              const row = await insertQualityScore({
                projectId,
                overall: score.overall,
                continuity: score.continuity,
                lighting: score.lighting,
                face: score.face,
                narrative: score.narrative,
                sampleFrames: score.sampleFrames,
                suggestions: score.suggestions,
              });
              console.log(`[EditorScore] project=${projectId} overall=${row.overall} continuity=${row.continuity} lighting=${row.lighting} face=${row.face}`);
              // 推给前端,让 UI 可以展示本轮评分 + 迭代历史
              send('qualityScore', {
                overall: row.overall,
                continuity: row.continuity,
                lighting: row.lighting,
                face: row.face,
                narrative: row.narrative,
                suggestions: row.suggestions,
                sampleFrames: row.sampleFrames,
                createdAt: row.createdAt,
              });
            } catch (e) {
              console.warn('[EditorScore] persist failed:', e instanceof Error ? e.message : e);
            }
          })
          .catch((e) => {
            console.warn('[EditorScore] scoreFinalVideo failed:', e instanceof Error ? e.message : e);
          });
      }
    } catch (e) {
      console.error('[Stream] Editor failed:', e);
      send('status', { message: '剪辑出错，继续审核...' });
    }

    // ── v12.181:跨集一致性写回 —— 本集完成后把角色锚/styleBible/末帧沉淀到 series_anchors,
    // 下一集(queue/inline 双路径都走本函数)启动时自动继承。失败不阻塞收尾。
    try {
      const projRow = await getProject(projectId);
      const sid = (projRow as any)?.series_id;
      if (sid) {
        const { setSeriesAnchor, getSeriesAnchor } = await import('@/lib/repos/series-repo');
        const { listAssetsByType } = await import('@/lib/repos/asset-repo');
        const charRows = await listAssetsByType(projectId, 'character');
        const chars = charRows.slice(0, 3).map((r) => {
          let urls: string[] = []; try { urls = JSON.parse(r.media_urls || '[]'); } catch { /* ignore */ }
          const d = (() => { try { return r.data ? JSON.parse(r.data) : {}; } catch { return {}; } })();
          return { name: r.name, imageUrl: r.persistent_url || urls[0] || '', role: d.role || 'lead', cw: d.cw || 100 };
        }).filter((c) => c.name && c.imageUrl);
        const prev = (await getSeriesAnchor(sid)) || {};
        const epRow = (projRow as any)?.episode_number;
        await setSeriesAnchor(sid, {
          lockedCharacters: chars.length ? chars : prev.lockedCharacters,
          styleAnchorUrl: (orchestrator as any).styleAnchorImageUrl || prev.styleAnchorUrl,
          lastEpisodeEndFrame: (videos as any[])?.length ? undefined : prev.lastEpisodeEndFrame, // 末帧提取重,P3 再接 extractLastFrame
          fromEpisode: typeof epRow === 'number' ? epRow : prev.fromEpisode,
        });
        send('status', { message: `🔗 系列锚点已更新(角色 ${chars.length} 位,供后续集继承)` });
      }
    } catch (e) { console.warn('[SeriesAnchor] 写回失败(不阻塞):', e instanceof Error ? e.message.slice(0, 60) : e); }

    // ── 8. Producer Review（制片人审核，替代原导演审核角色）──
    if (cp.review) {
      review = cp.review;
      send('step', { step: 'review' });
      send('status', { message: '[续跑] 审核结论已就绪,跳过' });
      send('review', review);
    } else try {
      send('step', { step: 'review' });
      send('status', { message: 'AI 制片人正在进行100分制全面审核...' });
      review = await orchestrator.runDirectorReview(script, videos, editResult);
      send('agents', orchestrator.getAllAgents());
      send('review', review);
    } catch (e) {
      console.error('[Stream] Producer Review failed:', e);
      send('status', { message: '制片人审核出错...' });
    }

    // ── 9. 闭环：不通过则自动改进 ──
    let finalVideos = videos;
    let finalStoryboards = storyboards;

    if (review && !review.passed) {
      try {
        send('status', { message: '导演审核未通过，正在自动优化...' });
        const improved = await orchestrator.executeReviewFeedback(review, script, storyboards, videos);
        finalStoryboards = improved.storyboards;
        finalVideos = improved.videos;
        send('agents', orchestrator.getAllAgents());
        send('videos', finalVideos);
        send('storyboards', finalStoryboards);
        for (const board of finalStoryboards) {
          const old = storyboards.find(b => b.shotNumber === board.shotNumber);
          if (hasStoryboardImage(board.imageUrl) && board.imageUrl !== old?.imageUrl) {
            await saveAsset(projectId, 'storyboard', '镜头 ' + board.shotNumber, { ...board, description: board.prompt }, [board.imageUrl], board.shotNumber);
          }
        }
        const changedClips = finalVideos.filter(v => v.videoUrl && v.videoUrl !== videos.find(old => old.shotNumber === v.shotNumber)?.videoUrl);
        if (changedClips.length) {
          editResult = null;
          for (const v of changedClips) await saveAsset(projectId, 'video', '视频 ' + v.shotNumber, v, [v.videoUrl], v.shotNumber);
          await editAndSave(finalVideos);
          if (editResult?.qualityReport) await saveAsset(projectId, 'quality_report', '成片质检报告', editResult.qualityReport);
        }

        // 二次审核
        send('status', { message: 'AI 导演正在进行二次审核...' });
        const review2 = await orchestrator.runDirectorReview(script, finalVideos, editResult);
        review = review2;
        send('review', review2);
        try { await updateProjectById(projectId, { director_notes: JSON.stringify(review2) }); } catch {}
      } catch (e) {
        console.error('[Stream] Review feedback failed:', e);
      }
    } else if (review) {
      try { await updateProjectById(projectId, { director_notes: JSON.stringify(review) }); } catch {}
    }

    send('step', { step: 'finalize' });

    // ── 10. 收尾 ── (v9.0.2: 走 project-repo, 双驱动)
    //
    // v12.433:这里以前**无条件**写 completed。视频那一段整个包在 try/catch 里,
    // catch 只发一条会滚走的 status 消息,于是「8 镜一条片都没出」和「顺利完片」
    // 在库里写的是同一个词。真库样本 proj-1786416520904 就是这么来的。
    // 判据收在 lib/pipeline-outcome,SSE 直通和队列两条路径共用同一份。
    let measuredSeconds: number | undefined;
    if (requirements.minSeconds && editResult?.finalVideoUrl) {
      const master = resolveVerifiedServeFilePath(editResult.finalVideoUrl);
      if (master) {
        const { probeVideoIntegrity } = await import('@/services/video-composer');
        const measured = await probeVideoIntegrity(master).catch(() => null);
        if (measured?.ok) measuredSeconds = measured.durationSec;
      }
    }
    const deliveryProblems = deliveryRequirements(requirements, script.shots.map((s: { shotNumber: number }) => s.shotNumber), editResult, review?.passed, measuredSeconds);
    if (deliveryProblems.length) {
      await blockProduction('finalize', deliveryProblems);
      return;
    }
    const verdict = judgePipelineOutcome({
      shotCount: Array.isArray((script as any)?.shots) ? (script as any).shots.length : 0,
      storyboardsWithImage: (finalStoryboards as any[]).filter((b) => hasStoryboardImage(b?.imageUrl)).length,
      videoCount: (finalVideos as any[]).filter((v) => v?.videoUrl).length,
    });

    try {
      const coverUrl = finalStoryboards.find(b => hasStoryboardImage(b?.imageUrl))?.imageUrl || '';
      await updateProjectById(projectId, {
        status: verdict.status,
        cover_urls: JSON.stringify([coverUrl]),
        script_data: JSON.stringify(script),
      });
    } catch {}

    if (verdict.status === 'failed') {
      // 发 error 而不是 complete:队列路径的 worker 正是靠「有没有发过 error」判失败的
      // (pipeline-worker 的 fatalError → failJob → markProjectFailedIfTerminal),
      // SSE 直通路径没有 worker,状态已在上面自己写了。两条路径都不会再报「完成」。
      _stageTimer.endAll();
      emit('stageTiming', _stageTimer.breakdown());
      send('error', {
        message: `创作没完成:${verdict.reason}`,
        code: 'PIPELINE_NO_OUTPUT',
        retryable: true,
        stage: 'finalize',
      });
      return;
    }

    // v12.32.0:阶段耗时归因 —— 收尾汇总,发 stageTiming(用 emit 直发,避免被 send 的 step 计时逻辑误判)。
    _stageTimer.endAll();
    const stageTiming = _stageTimer.breakdown();
    emit('stageTiming', stageTiming);
    console.log('[StageTiming]', summarizeTiming(stageTiming));

    send('complete', { projectId, plan, script, characters, scenes, storyboards: finalStoryboards, videos: finalVideos, editResult, review, stageTiming });

  } catch (error) {
    if (error instanceof SubmissionPaused) {
      send('error', { code: 'VIDEO_SUBMISSION_PAUSED', stage: 'video', message: error.message, userMsg: error.message, retryable: false });
      return;
    }
    console.error('[Stream] Fatal error:', error);
    const payload = toSsePayload(error);
    // 兼容旧客户端: 同时发 { message } 与结构化 {code,userMsg,retryable,stage}
    send('error', { ...payload, message: payload.userMsg });
  } finally {
    // Clean up the orchestrator from the active map
    activeOrchestrators.delete(projectId);
  }

}

/**
 * v2.9: 对一组 URL 异步做持久化,返回第一张成功落盘的 persistent_url。
 * 失败不抛错 —— 持久化是兜底,原始 URL 仍会写进 media_urls。
 */
async function persistFirstValid(urls?: string[]): Promise<string | null> {
  if (!urls || urls.length === 0) return null;
  for (const u of urls) {
    if (!u || u.startsWith('data:image/svg')) continue; // 跳过 seed svg
    try {
      const persisted = await persistAsset(u);
      if (persisted) return persisted.url;
    } catch { /* try next */ }
  }
  return null;
}

/**
 * v2.9: 同步落库 + 后台持久化。
 *
 * 旧实现(错的): await persistFirstValid 再 INSERT —— 外链下载 30s/张
 * 超时,~15 个镜头串起来能把 SSE 流拖到 5-10min 才出 complete 事件,
 * 客户端早超时了。
 *
 * 新实现: 先立刻 INSERT (persistent_url = null),然后后台 fetch+写盘,
 * 成功后 UPDATE persistent_url。这样 UI 能立刻看到资产卡片,持久化
 * 在背面慢慢跑,即使失败也不影响主流程。
 */
// v9.0.1b: async + 走 asset-repo (双驱动). 调用方需 await (各 forEach 已改 for...of)。
// INSERT 同步落库 (persistent_url 留空) 仍是毫秒级, 不拖 SSE; 慢的是后台 persistFirstValid 落盘,
// 那一步保持 fire-and-forget (await 只覆盖 INSERT, 不覆盖 fetch)。
async function saveAsset(projectId: string, type: string, name: string, data: any, mediaUrls?: string[], shotNumber?: number): Promise<boolean> {
  try {
    // 先检查项目是否存在 (projects 表读 — v9.0.2 再迁, 此处保持 raw)
    const projectExists = await getDbDriver().get('SELECT id FROM projects WHERE id = ?', [projectId]);
    if (!projectExists) {
      console.error(`[DB] Cannot save asset: project ${projectId} does not exist`);
      return false;
    }

    // v10.4.2: 幂等写 —— 同 (type, shot|name) 不再重复 INSERT(续跑/重跑自然去重)
    const transfer = type === 'video' && shotNumber != null && /^https?:\/\//.test(mediaUrls?.[0] || '')
      ? videoTransferStart(mediaUrls![0]) : null;
    const action = await upsertAsset({
      projectId, type, name, data: data || {},
      mediaUrls: mediaUrls || [], shotNumber: shotNumber ?? null,
      ...(transfer ? { videoTransfer: transfer, persistentUrl: null } : {}),
    });
    console.log(`[DB] Asset ${action === 'created' ? 'saved' : 'upserted'}: ${type}/${name}`);

    // 后台持久化第一张有效 URL, 不 await —— 慢 fetch 不能阻塞 SSE 流
    if (mediaUrls && mediaUrls.length > 0) {
      const sel = shotNumber != null ? { type, shotNumber } : { type, name };
      if (transfer) {
        void transferVideo(projectId, { initial: transfer }).catch(() => {
          console.warn('[DB] 视频转存中断，请从项目回执重新取回。');
        });
        return true;
      }
      // Secondary video URLs are covers, never substitutes for a failed clip.
      void persistFirstValid(type === 'video' ? mediaUrls.slice(0, 1) : mediaUrls).then(async (url) => {
        if (!url) return;
        try {
          await updateAssetBySelector(projectId, sel, { persistentUrl: url });
          console.log(`[DB] Asset persisted: ${type}/${name} → ${url.slice(0, 60)}`);
        } catch (e) {
          console.warn(`[DB] persistent_url update failed (${type}/${name}):`, e);
        }
      }).catch(() => { /* swallow — persistFirstValid 已内部捕获 */ });
    }
    return true;
  } catch (e) {
    console.error(`[DB] Asset save failed (${type}/${name}):`, e);
    return false;
  }
}
