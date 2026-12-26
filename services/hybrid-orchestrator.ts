import { hasStoryboardImage, type CreationRequirements } from '@/lib/creation-requirements';
import OpenAI from 'openai';
import { refDropFor } from '@/lib/ref-capability';
import { findAngleRefs } from '@/lib/locked-characters';
import { refVideoOptsForShot, refVideoNoticeText, type RefVideoEvent } from '@/lib/shot-ref-video-store';
import { resolveVerifiedServeFilePath } from '@/lib/serve-file-sign';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { API_CONFIG, DEFAULT_SEEDREAM_MODEL } from '@/lib/config';
import { imageStageTimeout } from '@/lib/minimax-h3-image';
import { withVerticalHints } from '@/lib/vertical-composition';
// v2.18.1: 复用 polish 那套 4 级 JSON fallback (LLM 对中文长文本经常返回非法 JSON)
import { robustJsonParse } from '@/lib/polish-json';
import {
  Agent, AgentRole, DirectorPlan, Script, Storyboard, VideoClip, Character,
  // v12.225 神类拆分第一刀:agent 契约面类型(消公开方法签名上的 any)
  EditResult, DirectorReview, CharacterDesignerResult, SceneDesignerResult, GateData, GateResult,
} from '@/types/agents';
import { MinimaxService } from './minimax.service';
import { VeoService, hasVeo } from './veo.service';
import { VEO_SEGMENT_SEC } from '@/lib/veo-scene-extension';
import { createTaskBudget } from '@/lib/task-budget';
import { MidjourneyService, hasMidjourney } from './midjourney.service';
import { KlingService, hasKling } from './kling.service';
import { HappyHorseService, getHappyHorseService, happyHorseAspectSupported } from '@/services/happyhorse.service'; // v12.272 / v12.294 画幅门禁
import { FalFluxService, hasFalFlux } from './fal-flux.service';
import { ComfyUIService, hasComfyUI, hasComfyUIControlNet } from './comfyui.service';
import { runWriter as runWriterAgent, type WriterAgentCtx } from './agents/writer-agent';
import { runEditor as runEditorAgent, type EditorAgentCtx } from './agents/editor-agent';
import {
  getDirectorSystemPrompt, getMcKeeWriterPrompt,
  getCharacterVisualPrompt, getSceneVisualPrompt, getStoryboardVisualPrompt,
  getStoryboardSketchPrompt, getMusicPromptForEmotion,
  getStoryboardPlannerPrompt, getUnifiedStoryboardRenderPrompt,
  getConsistencyEnforcementPrompt,
  validateDirectorOutput, validateWriterOutput,
} from '@/lib/mckee-skill';
import {
  isFullScriptInput, parseScript,
  getDirectorScriptContext, getWriterScriptContext,
  type ParsedScript,
} from '@/lib/script-parser';
import { optimizeMidjourneyPrompt, toPlainPrompt } from '@/lib/prompt-filter';
import {
  enhanceCharacterPromptSeedance, enhanceScenePromptSeedance,
  buildProgressiveRefs, styleAnchorBlock,
} from '@/lib/seedance-enhance';
import { buildStyleBiblePrompt, prependStyleAnchor } from '@/lib/style-bible';
import type { ImageEngine } from '@/lib/image-router';
import {
  buildScreenwriterEnhanceUserBlock,
  inferVoiceFingerprintsFromCharacters,
  buildDefaultSceneBudgets,
} from '@/lib/screenwriter-enhance';
import {
  buildCharacterBible,
  renderCharacterBibleBlock,
  runContinuityAudit,
  buildAssetLedger,
  validateRuntimeBudget,
  validateRhythm,
  buildProducerEvaluationContext,
  type CharacterBibleEntry,
} from '@/lib/producer-enhance';
import { validateDirectorShotSpecs } from '@/lib/director-enhance';
import {
  buildMultiReferenceBundle,
  flattenBundleToUrls,
  applyCinemaToVisualPrompt,
  getEffectiveVisualPrompt,
  buildMusicVisualAnchor,
} from '@/lib/writer-enhance';
// v12.12.0(Phase 2):@元素注册表 + 跨引擎多参适配 + 同场景续接守卫
import { buildElementsRegistry, mountForShot, scenesLikelySame, subjectReferencesFromMount, type ElementsRegistry, type ShotMount } from '@/lib/elements-registry';
import { normalizeVideoAspect, parseRequestedAspect } from '@/lib/video-aspect'; // v12.14.0 横竖屏:把项目比例传给视频引擎
import { shouldDefaultToVertical } from '@/lib/drama-tropes';
import { StoryTemplate } from '@/lib/story-templates';
import { createError, normalizeError, PipelineError } from '@/lib/pipeline-error';
import { requestLlm } from '@/lib/llm-transport';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { extractLastFrame, extractMiddleFrame } from '@/lib/last-frame-extractor';
import { deriveProsody } from '@/lib/tts-prosody';
import { getLatestQualityScore, buildWriterFeedbackHint } from '@/lib/quality-scores';
// v12.4.0(阶段二十三):主管线视频/图像成本落库 —— 此前从不记,cost-attribution 视频/图像类目永远 0。
import { videoCharge, type ArkUsage } from '@/lib/ark-video-usage';
import { recordCostLog, estimateImageCostCny } from '@/lib/repos/cost-log-repo';
import { makePlaceholderImage } from '@/lib/placeholder-provenance';
// v12.6.1(#2):目标语种检测 —— 锁台词/旁白/TTS/口型语种,visualPrompt 仍英文。
import { detectLanguage, ttsLangCode, lipsyncLangCode, buildLanguageDirective, SUPPORTED_LANGUAGES, type TargetLanguage } from '@/lib/language-detect';
import { dialogueCharLimit } from '@/lib/project-language';
// issue #2:每一镜用谁的参考图、参考图怎么变成引擎取得到的形式,全在这两个模块
import { designedOf, designedSheetFor, fallbackCast, loadShotCast, lockedCastDirective, primaryAbsentFromShot, storyboardCrefs, subjectReferencesFor, subjectsForShot, userImageFor, type Cast } from '@/lib/character-refs';
import { klingWithCharacters } from '@/lib/kling-elements';
import { crefMissNotice, textOnlyNotice, toEngineRef, toEngineRefs } from '@/lib/engine-refs';
import { isEngineFrame, lostRefsNotice, noFrameNotice, noRefsNotice, pluginVideoRefs, splitNoFrame } from '@/lib/video-plugin-refs';
// v12.7.0:editor TTS 走注册表(默认 MiniMax;显式设了 VE_TTS_MODEL 时,OpenAI 兼容语音端点排在它前面)。
import { dispatchTTSGenerate, ttsEngineConfigured } from '@/lib/tts-providers/registry';
// v12.29.0(P1):原生音画一体 —— NATIVE_AV=1 时,真由原生音频引擎出片的有台词镜跳 TTS,用成片自带音轨。
import { nativeAudioEnabled, isNativeAudioProvider, nativeAudioShotNumbers, partitionDialogueShots } from '@/lib/native-av';
// v12.32.0:可调生成并发(场景/分镜/视频),默认 2 零回归;视频高并发会弱化关键帧链(见 gen-concurrency 注释)。
import { resolveConcurrency } from '@/lib/gen-concurrency';
// v12.8.0:provider 软熔断 —— 视频引擎池饱和/auth/配额失败 → 冷却跳过,跨镜不重复踩坑。
import { isProviderHealthy, markProviderDownIfFatal } from '@/lib/provider-health-cache';
// v12.8.1:视频引擎兜底链控制流(含软熔断)抽出来可单测。
import { runVideoEngineChain } from '@/lib/video-engine-chain';

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

/**
 * 把 base64 data URI 持久化到本地 tmp 文件，返回 /api/serve-file?path=... 的 URL。
 * 这样 SSE / Zustand 传输的只是一个短 URL 而不是几 MB 的 base64 字符串。
 */
function persistBase64ToFile(dataUri: string, label: string): string {
  try {
    const match = dataUri.match(/^data:image\/(\w+);base64,([\s\S]+)$/);
    if (!match) return dataUri; // 不是 base64 data URI，原样返回

    const ext = match[1] === 'svg+xml' ? 'svg' : (match[1] || 'png');
    const buf = Buffer.from(match[2], 'base64');
    // v12.124:落 data/media/images 持久目录(旧 os.tmpdir()/qf-images 会被 macOS GC → recompose 分镜图 404)
    const { persistentMediaDir } = require('@/lib/media-persist') as typeof import('@/lib/media-persist');
    const tmpDir = persistentMediaDir('images');
    const filePath = path.join(tmpDir, `${label.replace(/[^a-zA-Z0-9_-]/g, '_')}-${Date.now()}.${ext}`);
    fs.writeFileSync(filePath, buf);
    console.log(`[ImagePersist] Saved ${(buf.length / 1024).toFixed(0)}KB → ${filePath}`);
    return `${serveFilePathUrl(filePath)}`;
  } catch (e) {
    console.error('[ImagePersist] Failed to save base64:', e);
    return dataUri; // 失败则回退到原始 data URI
  }
}

/**
 * 判断 URL 是否为有效的可播放/可下载的视频地址
 * 支持 http(s) URL 和 /api/serve-file 本地代理 URL
 */
function isValidVideoUrl(url: string | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('data:')) return false;
  if (url.startsWith('http')) return true;
  if (url.startsWith('/api/serve-file')) return true;
  return false;
}

// v10.4.0: MOCK_ENGINES=1 全封闭(hermetic)— 即使配了真 LLM key 也走 fallbackScript 模板路径
// (零外部调用、确定性,journey e2e 与 CI 无 key 环境行为一致;媒体引擎由 mock provider 接管)
const hasLLM = !!API_CONFIG.openai.apiKey && !API_CONFIG.openai.apiKey.startsWith('your_') && process.env.MOCK_ENGINES !== '1';
const hasMinimax = !!API_CONFIG.minimax.apiKey && !API_CONFIG.minimax.apiKey.startsWith('your_');

// 进度回调类型
type ProgressCallback = (type: string, data: any) => void;

// ═══════════════════════════════════════════
// P2: 智能引擎路由 — 根据镜头类型自动选择最优引擎
// ═══════════════════════════════════════════
// v12.272:与 lib/engine-order.ts 的 VideoEngineName 保持同一集合 —— 两处此前各写各的,
// 漏改任一处都会让新引擎「配置得上、永远派发不到」。
type VideoEngine = 'veo' | 'minimax' | 'kling' | 'happyhorse' | 'modelhub';

interface EngineRouteResult {
  primary: VideoEngine;
  fallbacks: VideoEngine[];
  reason: string;
}

function routeVideoEngine(
  shotDescription: string,
  emotion: string,
  preferredEngine: string,
  availableEngines: VideoEngine[]
): EngineRouteResult {
  // 如果用户强制选择了引擎，优先使用
  if (preferredEngine && availableEngines.includes(preferredEngine as VideoEngine)) {
    const fallbacks = availableEngines.filter(e => e !== preferredEngine);
    return { primary: preferredEngine as VideoEngine, fallbacks, reason: '用户指定' };
  }

  const desc = (shotDescription + ' ' + emotion).toLowerCase();

  // 动作戏 → 可灵（运动理解强）
  if (desc.match(/打斗|追逐|爆炸|战斗|奔跑|跳跃|武|剑|拳|飞|combat|fight|action|chase|run/)) {
    const primary: VideoEngine = availableEngines.includes('kling') ? 'kling' : availableEngines[0];
    return { primary, fallbacks: availableEngines.filter(e => e !== primary), reason: '动作场景→可灵' };
  }

  // 风景/静态场景 → Veo（画质顶级）
  if (desc.match(/远景|全景|风景|山水|日落|星空|海洋|landscape|scenery|panorama|sunset|ocean/)) {
    const primary: VideoEngine = availableEngines.includes('veo') ? 'veo' : availableEngines[0];
    return { primary, fallbacks: availableEngines.filter(e => e !== primary), reason: '风景场景→Veo' };
  }

  // 人物对话/情感 → 海螺（角色一致性最强）
  if (desc.match(/对话|交谈|哭泣|拥抱|亲吻|表白|道别|dialogue|talk|cry|hug|emotion/)) {
    const primary: VideoEngine = availableEngines.includes('minimax') ? 'minimax' : availableEngines[0];
    return { primary, fallbacks: availableEngines.filter(e => e !== primary), reason: '情感对话→海螺' };
  }

  // 默认：按引擎可用性选择
  return {
    primary: availableEngines[0],
    fallbacks: availableEngines.slice(1),
    reason: '默认路由'
  };
}

// ═══════════════════════════════════════════
// P2: 指数退避重试策略
// ═══════════════════════════════════════════
async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelayMs: number = 5000,
  onRetry?: (attempt: number, error: Error) => void
): Promise<T> {
  let lastError: Error = new Error('Unknown error');
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      if (attempt < maxRetries) {
        const delay = baseDelayMs * Math.pow(2, attempt); // 5s, 10s, 20s
        onRetry?.(attempt + 1, lastError);
        console.log(`[Retry] Attempt ${attempt + 1}/${maxRetries} failed, retrying in ${delay / 1000}s: ${lastError.message}`);
        await sleep(delay);
      }
    }
  }
  throw lastError;
}

// ═══════════════════════════════════════════
// P1: 角色视觉锚点系统 — 提取角色3个标志性视觉特征
// ═══════════════════════════════════════════
interface CharacterVisualAnchor {
  name: string;
  visualTags: string[];    // 3 key visual tags e.g. ["silver hair", "red cape", "scar on left cheek"]
  primaryImageUrl: string; // First generated image as reference
  appearance: string;      // Full appearance description
}

function extractVisualAnchors(characters: any[]): CharacterVisualAnchor[] {
  return characters.map(c => {
    const name = c.character || c.name || '';
    const appearance = c.appearance || c.description || '';
    const imageUrl = c.imageUrl || '';

    // Extract visual keywords from appearance description (支持中英文)
    const visualTags: string[] = [];

    // Hair (English + Chinese)
    const hairMatchEn = appearance.match(/([\w]+\s*(?:hair|ponytail|braid|bun))/i);
    const hairMatchCn = appearance.match(/([\u4e00-\u9fa5]*(?:发|头发|长发|短发|马尾|辫|银发|黑发|白发|红发|金发)[\u4e00-\u9fa5]*)/);
    if (hairMatchEn) visualTags.push(hairMatchEn[1]);
    else if (hairMatchCn) visualTags.push(hairMatchCn[1]);

    // Clothing (English + Chinese)
    const clothMatchEn = appearance.match(/([\w]+\s*(?:robe|dress|armor|coat|cape|suit|cloak|vest|jacket))/i);
    const clothMatchCn = appearance.match(/([\u4e00-\u9fa5]*(?:衣|袍|甲|裙|衫|长袍|铠甲|战袍|汉服|旗袍|西装)[\u4e00-\u9fa5]*)/);
    if (clothMatchEn) visualTags.push(clothMatchEn[1]);
    else if (clothMatchCn) visualTags.push(clothMatchCn[1]);

    // Distinctive feature (English + Chinese)
    const featureMatchEn = appearance.match(/(scar|tattoo|eyepatch|glasses|mark|earring|necklace|ring|crown)/i);
    const featureMatchCn = appearance.match(/(伤疤|纹身|眼罩|眼镜|胎记|耳环|项链|戒指|冠|面纱|面具|独眼)/);
    if (featureMatchEn) visualTags.push(featureMatchEn[1]);
    else if (featureMatchCn) visualTags.push(featureMatchCn[1]);

    // Pad to at least 3 tags from appearance words (split both by English and Chinese delimiters)
    const words = appearance.split(/[\s,，、;；.。]+/).filter((w: string) => w.length > 1 && w.length < 20);
    while (visualTags.length < 3 && words.length > 0) {
      const w = words.shift()!;
      if (!visualTags.includes(w)) visualTags.push(w);
    }

    return { name, visualTags: visualTags.slice(0, 3), primaryImageUrl: imageUrl, appearance };
  });
}

function buildCharacterAnchorPrompt(anchors: CharacterVisualAnchor[], shotCharacterNames: string[]): string {
  const relevantAnchors = anchors.filter(a => shotCharacterNames.includes(a.name));
  if (relevantAnchors.length === 0) return '';
  return relevantAnchors.map(a =>
    `[CHARACTER: ${a.name} — key features: ${a.visualTags.join(', ')}. ${a.appearance}]`
  ).join(' ');
}

/**
 * v2.19 P1.2: 检测是否是 "reasoning" 类模型 — 会先吐 <think>...</think> 推理块,
 * 整段响应时间显著高于普通模型, 默认 LLM_TIMEOUT 需要从 300s 拉到 420s.
 *
 * 命中:
 *   - MiniMax 的 M 系列(MiniMax-M3 / M3.1-Flash / M4 …,默认带思考)
 *   - DeepSeek 的推理档(deepseek-v4-pro、deepseek-reasoner、deepseek-r1)
 *   - OpenAI o1 / o3 / o4 系列
 *   - 任何包含 "reasoning" 关键词的别名
 */
export function isReasoningModelName(model: string | null | undefined): boolean {
  if (!model) return false;
  return /\bm\d+(?:\.\d+)?\b|deepseek-(?:r1|reasoner|v\d+-pro)|^o1$|^o1-|^o3$|^o3-|^o4$|^o4-|reasoning/i.test(model);
}

/**
 * v12.47 兜底年代/题材识别(纯函数,可测)。LLM 失败走 fallback 时用它判 古装/赛博/现代。
 * 必须用「古装/赛博专属多字词」,严禁单字 —— 否则「修护/清爽/聪明/朝阳」等现代(尤其护肤/
 * 电商)常用字会被误判成古装,把现代商业片跑偏成古装戏(headless 实测实锤的真实 bug)。
 */
export function inferFallbackEra(text: string): { isAncient: boolean; isCyber: boolean } {
  const t = text || '';
  return {
    isAncient: /古装|古代|古风|武侠|仙侠|修仙|修真|玄幻|宫廷|皇宫|王朝|朝廷|皇帝|太子|公主|格格|大侠|江湖|衙门|书生|侯爷|将军|秦朝|唐朝|宋朝|明朝|清朝|穿越/.test(t),
    isCyber: /赛博朋克|赛博|科幻|末日|废土|机甲|太空|星际|外星|未来世界|星舰|克隆人/.test(t),
  };
}

export class HybridOrchestrator {
  private agents: Map<AgentRole, Agent>;
  private openai: OpenAI | null;
  private minimaxService: MinimaxService | null;
  private veoService: VeoService | null;
  /**
   * v12.413:单次出片任务的预算闸。与 budget-enforce(按用户按月)分工不同 ——
   * 那道闸粒度太粗:一次「一键成片」内部连着几十次付费调用,中途没有刹车点,
   * 等月上限拦住时这一单已经花掉了。这里是**任务内**的闸,超限**暂停待确认**
   * 而不是硬失败(硬失败会把前面已经花钱生成的东西一起丢掉,双输)。
   * 未设 TASK_BUDGET_CNY 时 limit=0 = 不拦,行为与此前完全一致。
   */
  private taskBudget = createTaskBudget();
  private mjService: MidjourneyService | null;
  private klingService: KlingService | null;
  private happyhorseService: HappyHorseService | null; // v12.272
  private falFluxService: FalFluxService | null;
  private comfyuiService: ComfyUIService | null;
  public onProgress?: ProgressCallback;

  // Pipeline intervention gate support
  private gateResolvers: Map<string, (data: any) => void> = new Map();

  // 存储创作过程中的风格关键词
  private styleKeywords: string = '';
  private genre: string = '';
  private characterImageUrls: string[] = []; // 角色图URL，用于 --cref/--sref 一致性

  // P1: 角色一致性增强
  private characterAnchors: CharacterVisualAnchor[] = [];
  private primaryCharacterRef: string = ''; // 第一个角色图URL，作为全局--cref基准
  // v2.9 P0 Cameo: 用户上传的主角脸参考图(锁死全片 IP,优先级高于 Character Designer 自动生成)
  // 一旦 lock=true,后续 Character Designer 不能覆盖它 —— 这是 Cameo 功能的核心语义
  private primaryCharacterRefLocked: boolean = false;
  // v2.12 Phase 2: 多角色锁脸 — 1-3 个角色,每个有自己的 name + role + cw + imageUrl。
  // pickConsistencyRefs 会按 shot.characters 匹配进来,命中即用该角色的 imageUrl 当 cref、
  // 用其 cw 当 --cw。比 primaryCharacterRef 优先级高(per-shot 路由 > 全局兜底)。
  private lockedCharacters: import('@/lib/consistency-policy').LockedCharacter[] = [];

  // v2.9 P1 Keyframes: 每个已生成 shot 的末帧持久化 URL(key = shotNumber)
  // 下一个 shot 会把 shotLastFrames.get(shotNumber - 1) 塞到 referenceImages
  // 让 video 模型把上一条 clip 的收尾姿态/光影当作本条的起点 —— 跨 shot 连续性
  private shotLastFrames: Map<number, string> = new Map();

  // v2.11 #3 智能插帧:全局风格锚点(中间帧)
  // 选一个"成熟"shot 的 middle frame 作为全片基调参考,挂在每个 shot 的 ref 里。
  // 防止 shotLastFrames 链式传递 N 次后出现的"第 10 shot 跟第 1 shot 像两部片"漂移。
  // 刷新策略:shot 1 完成就首次设置,之后每 3 shots 用最新中间帧覆盖一次(drift correction)
  private globalAnchorFrame: string = '';

  // v2.11 #4 Writer-Editor 闭环:projectId 注入后,Writer 可以查询本项目上一轮评分,
  // 对"分<70 的维度"注入针对性 cue。Editor 成片后也会把评分写回这个 projectId。
  private projectId: string = '';

  // Story template for guided generation
  private template: StoryTemplate | null = null;

  // P4: 渐进式一致性链 — 存储已渲染的分镜图URL，作为后续镜头的额外参考
  private renderedStoryboardUrls: string[] = [];

  // v12.62.0: 镜号 → 分镜图(视频生成失败镜的 Ken Burns 兜底取图用)
  private shotImageMap: Map<number, string> = new Map();

  // v12.66.0: 质量防线事件账本(gate/cameo/styleAudit/KenBurns…)→ 成片质检报告
  private qualityLedger: Array<{ shot: number; kind: string; detail: string }> = [];

  // v2.19 P0.2: 试拍图复用 — 用户在 create 页"试拍 1 镜"接受了某张图,把这张图
  // 直接当作第 1 镜的 storyboard 渲染结果, 跳过对应的 MJ 生成调用。
  // 只接受 http(s) URL, data:/svg/mock 图自动忽略。
  private previewSeedImage: string = '';
  private sceneRefImages: string[] = []; // v9.4.6: 多参「场景/道具」元素 → 分镜构图附加参考(低优先)
  private userPrimaryCw?: number; // v9.4.9: 多参角色元素的 cref 强度 (cw) 覆盖,仅多参路径设

  // v2.20 P0.1: Style Bible 帧 — 全片视觉锚点. Director plan 解析完后立刻渲染 1 张,
  // 作为 Character Designer / Scene Designer / Storyboard Renderer 的第 1 张 sref.
  // 失败时空字符串 (degraded: 老路径仍走 styleKeywords 文本不会 crash).
  private styleAnchorImageUrl: string = '';

  // v2.20: project 级宽高比(lib/video-aspect 的 PROJECT_ASPECTS 三种之一,默认 16:9). Style Bible / Character / Scene / Storyboard 都吃这个.
  private aspect: string = '16:9';
  private aspectExplicit = false; // v12.468:setAspect 指定过 → 不再按题材自动翻竖屏(修前显式选的 16:9 也会被翻)

  // v2.20 P0.2: 原始 idea 文本 — 让 Writer 知道用户的初始意图 (用于检测短剧 trope).
  // runDirector 调用时缓存, 后续 runWriter 用来注入 drama-tropes block.
  creationRequirements?: CreationRequirements;
  private originalIdea: string = '';

  // v2.21 P1.2: 角色 DNA 数字签名 — CharacterDesigner 完成三视图后, 给每张图过一次
  // vision API 抽 8 维 (eye/jaw/nose/mouth/hair style/hair color/skin/signature outfit),
  // 拼成短 prompt block, 在每个该角色出场的 shot 里追加. 与 cref/sref 双锁.
  private characterDnaMap: Map<string, import('@/lib/character-dna').CharacterDna> = new Map();
  /** v12.286:最近一次视觉漂移检测结果(供质检报告/前端读取;未开启嵌入则恒为 null) */
  public driftReport: import('@/lib/drift-detect').DriftResult | null = null;

  /**
   * v12.2.1 从 project_assets(type='character-dna')预载上次抽好的 DNA → 合并进 characterDnaMap。
   * rerun/重启不必重抽 vision;且分镜早镜(DNA 异步抽取未完成前)也能拿到上次的 DNA(不漏注入)。
   * 只补未在内存里的 key(不覆盖本次新鲜抽取的)。返回预载条数。
   */
  private async preloadCharacterDnaFromDb(): Promise<number> {
    if (!this.projectId) return 0;
    try {
      const { listAssetsByType } = await import('@/lib/repos/asset-repo');
      const rows = await listAssetsByType(this.projectId, 'character-dna');
      let n = 0;
      for (const r of rows) {
        const data = typeof (r as any).data === 'string' ? JSON.parse((r as any).data) : (r as any).data;
        const name: string | undefined = data?.name;
        const dna = data?.dna;
        if (name && dna?.promptBlock && !this.characterDnaMap.has(name)) { this.characterDnaMap.set(name, dna); n++; }
      }
      if (n > 0) console.log(`[CharacterDna] preloaded ${n} DNA from prior run (project_assets)`);
      return n;
    } catch (e) { console.warn('[CharacterDna] preload failed (non-blocking):', e instanceof Error ? e.message : e); return 0; }
  }

  // Parsed script data (when user provides a full script)
  private parsedScript: ParsedScript | null = null;

  // v2.13.5: Writer 产出的 script 缓存到 orchestrator, 让 Character/Scene 设计器能从
  // 真实剧本(而不只是 Director plan)里抽取角色特征 / 场景细节。
  // 这是用户反馈"编剧、角色、场景设计环节并没有按照输入剧本生成对应剧情"的修复:
  // 之前 idea 输入路径下 parsedScript 永远是 null, Character Designer 的 traits 抽取
  // 永远不触发, 所有角色都走通用兜底描述, 出图当然全部一样。
  private writerScript: Script | null = null;

  // Character appearance map for consistency enforcement
  private characterAppearanceMap: Record<string, string> = {};

  // v2.7: Character Bible — 制片人持有的跨 shot 一致性档案
  private characterBible: CharacterBibleEntry[] = [];

  setTemplate(template: StoryTemplate) {
    this.template = template;
    console.log(`[Hybrid] Story template set: ${template.name} (${template.id})`);
  }


  /** 读取某个 agent 的当前状态（测试 / 调试用） */
  getAgentState(role: AgentRole): Agent | undefined {
    return this.agents.get(role);
  }

  /**
   * v2.9 P0 Cameo: 项目级主角脸锁(从 projects.primary_character_ref 读入)。
   *
   * 必须在 runCharacterDesigner 之前调用,否则会被 Character Designer 的自动
   * 首帧覆盖。设置之后,整个 pipeline 的每个 shot 都会把这张图塞到
   * subject_reference[0],配合 Character Bible 把角色 ID 死死锁住。
   */
  setPrimaryCharacterRef(url: string) {
    if (!url) return;
    this.primaryCharacterRef = url;
    this.primaryCharacterRefLocked = true;
    console.log(`[Cameo] Primary character face locked from user: ${url.slice(0, 60)}...`);
  }

  /**
   * v9.4.6: 多参「场景/道具」元素 → 分镜构图附加参考图。低优先(排在 cref/sref/Style Bible 之后,
   * 只填 4 张参考上限里的剩余 slot,不挤占角色脸/画风锚),收公网与站内地址,上限 2。
   */
  setSceneReferences(urls: string[]) {
    this.sceneRefImages = (Array.isArray(urls) ? urls : [])
      .filter((u) => typeof u === 'string' && /^(https?:|\/(?!\/))/.test(u))
      .slice(0, 2);
    if (this.sceneRefImages.length) console.log(`[Scene-Ref] ${this.sceneRefImages.length} 多参场景/道具参考已挂(低优先构图条件)`);
  }

  /**
   * v9.4.9: 多参「角色」元素的强度(cref cw)覆盖。仅在多参角色路径(用户没用 CAMEO LOCK)由
   * create-stream 设置,故全片用同一主角 cw,不与 lockedCharacters 的 per-shot cw 冲突。25-125。
   */
  setPrimaryCharacterCw(cw: number) {
    if (typeof cw !== 'number' || !Number.isFinite(cw)) return;
    this.userPrimaryCw = Math.max(25, Math.min(125, Math.round(cw)));
    console.log(`[Cameo] Multi-ref character cw override: ${this.userPrimaryCw}`);
  }

  /**
   * v2.19 P0.2: 用户接受了 "试拍 1 镜" 的结果, 把那张图设为第 1 镜的 storyboard
   * 渲染产物, 省一次 MJ/Minimax 出图调用 (≈30-60s + ¥). 也作为后续镜头的 sref 链
   * 起点 (推入 renderedStoryboardUrls), 让整片画风跟用户拍板的那张图对齐。
   *
   * 必须在 runStoryboardRenderer 之前调用 (通常 create-stream 入口就 set 好)。
   * 只接受 http(s) URL — data:/svg/mock 不行 (远端 API 无法消费, 也无价值)。
   */
  /** v12.181:跨集画风锚注入(series_anchors 的 styleBible 帧;runStyleBibleArtist 成功会覆盖)。 */
  setStyleAnchorUrl(url: string) { if (/^(https?:|\/api\/serve-file)/.test(url || '')) this.styleAnchorImageUrl = url; }
  setPreviewSeedImage(url: string) {
    if (!url || typeof url !== 'string') return;
    if (!/^(https?:\/\/|\/api\/serve-file\?)/.test(url)) {   // 站内地址照收:自部署的上传图、试拍图都存在本机
      console.warn(`[PreviewSeed] Rejected URL: ${url.slice(0, 40)}`);
      return;
    }
    this.previewSeedImage = url;
    console.log(`[PreviewSeed] Shot 1 will reuse preview image: ${url.slice(0, 60)}...`);
  }

  /**
   * v2.20: 设置项目级宽高比. 影响 Style Bible / 角色三视图 / 场景图 / 分镜图, 以及视频生成的尺寸.
   * v12.468:引擎出不了的比例(2.35:1 等)按横竖就近归,不再整个拒掉后悄悄用默认值;设过即算用户指定。
   */
  setAspect(aspect: string) {
    const a = parseRequestedAspect(aspect);
    if (!a) { console.warn(`[setAspect] Rejected non-ratio: ${aspect}`); return; }
    if (a !== aspect.trim()) console.warn(`[setAspect] 视频引擎出不了 ${aspect},按 ${a} 出`);
    this.aspect = a;
    this.aspectExplicit = true;
    console.log(`[Hybrid] aspect ratio set to ${a}`);
  }
  /** v12.468:实际出片画幅(含题材自动翻竖屏之后)—— create-pipeline 用它回写 projects.aspect。 */
  getAspect(): string { return this.aspect; }

  /** v12.14.0 横竖屏:项目比例 → 视频引擎支持的 '16:9'|'9:16'|'1:1'(其它就近归 16:9)。所有视频引擎调用都带它。 */
  private videoAspect(): '16:9' | '9:16' | '1:1' {
    return normalizeVideoAspect(this.aspect);
  }

  /**
   * v2.12 Phase 2: 注入用户在创作工坊预先锁定的 1-3 个角色。
   * 必须在 runCharacterDesigner 之前调用 — pickConsistencyRefs 会优先按
   * shot.characters 匹配名字,命中就用该角色自己的 imageUrl + cw,不再统一用
   * primaryCharacterRef(那是单角色 Phase 1 的兜底)。
   *
   * Phase 2 行为:per-shot 路由,每个镜头根据出场角色名匹配独立 cref。
   * Phase 3 (待):Cameo retry 也按命中角色独立评分,而非统一用 primary。
   */
  setLockedCharacters(arr: Array<{ name: string; role: string; cw: number; imageUrl: string; traits?: unknown; refs?: Array<{ role: string; url: string }> }>) {
    if (!Array.isArray(arr)) return;
    const allowed: Array<'lead' | 'antagonist' | 'supporting' | 'cameo'> = ['lead', 'antagonist', 'supporting', 'cameo'];
    this.lockedCharacters = arr
      .filter(c => c && typeof c.name === 'string' && c.name.trim() && typeof c.imageUrl === 'string' && c.imageUrl)
      .slice(0, 3)
      .map(c => ({
        name: c.name.trim().slice(0, 40),
        role: (allowed as string[]).includes(c.role) ? (c.role as 'lead' | 'antagonist' | 'supporting' | 'cameo') : 'lead',
        cw: Number.isFinite(c.cw) ? Math.max(25, Math.min(125, Math.round(c.cw))) : 100,
        imageUrl: c.imageUrl,
        // v2.12 Sprint A.2: 透传 traits;sanitizer 已在 create-stream 做白名单校验
        ...(c.traits ? { traits: c.traits } : {}),
        ...(Array.isArray(c.refs) && c.refs.length ? { refs: c.refs } : {}), // v12.447:第二道白名单也得放行角度图
      }));
    if (this.lockedCharacters.length > 0) {
      const withTraits = this.lockedCharacters.filter(c => c.traits).length;
      console.log(`[Cameo] ${this.lockedCharacters.length} locked character(s) registered: ${this.lockedCharacters.map(c => `${c.name}(${c.role}/cw=${c.cw})`).join(', ')}${withTraits ? ` · ${withTraits} with AI-extracted traits` : ''}`);
    }
  }

  /**
   * v2.11 #4: 注入 projectId,让 Writer 能查上次评分 + Editor 能把本次评分写回表。
   * 必须在 runWriter 之前调用,否则 Writer 拿不到历史评分(等同于第一次跑)。
   */
  setProjectId(id: string) {
    if (!id) return;
    this.projectId = id;
  }

  // v12.4.0(阶段二十三):注入计费用户,让主管线视频/图像成本能落库(cost_log.user_id 是 FK,缺则跳过)。
  private userId: string = '';
  setUserId(id: string) {
    if (id) this.userId = id;
  }

  // v12.6.1(#2):目标语种 —— 从原始创意自动判,锁台词/旁白/TTS/口型语种;visualPrompt 仍英文。
  private _targetLanguage: TargetLanguage | null = null;
  private targetLanguage(): TargetLanguage {
    if (!this._targetLanguage) this._targetLanguage = detectLanguage(this.originalIdea || '');
    return this._targetLanguage;
  }
  /** 允许调用方显式覆盖语种(用户「要求」优先于自动检测)。 */
  setTargetLanguage(lang: TargetLanguage) { this._targetLanguage = lang; }

  // v12.143(对标阅文分镜面板主链):全片草图锁 —— 每镜先出粗线稿草图,再以草图锁构图渲染分镜。
  private sketchLockAll = false;
  setSketchLockAll(v: boolean) { this.sketchLockAll = v; }

  /**
   * v2.13.5: 把 Writer 产出的 script 注入 orchestrator,让 Character/Scene 设计器
   * 在 idea-input 路径(无 parsedScript)下也能拿到真实剧本文本做 trait 抽取 / 场景细节。
   * 一般在 runWriter 成功后由调用方(create-stream route 或 runFullPipeline)调用。
   */
  setWriterScript(script: Script | null) {
    this.writerScript = script || null;
  }

  /**
   * v2.14 P1.1: 全局默认镜头语言 (CAMERA_LANGUAGE_PRESETS id),
   * runComposeOrders / shot 渲染时把对应专业 prompt 拼到每个 shot 的视觉 prompt 后段。
   * 不在白名单里就忽略 (兼容前端传脏值)。
   */
  private cameraDefault: string | null = null;
  setCameraDefault(presetId: string | null) {
    if (!presetId || typeof presetId !== 'string') {
      this.cameraDefault = null;
      return;
    }
    // 校验是否在预设白名单, 防止脏数据污染下游 prompt
    const validIds = new Set([
      'push-in', 'pull-out', 'orbit', 'dolly-zoom', 'whip-pan', 'crash-zoom',
      'handheld', 'locked-tripod', 'crane-up', 'tilt-down', 'tracking', 'arc',
    ]);
    this.cameraDefault = validIds.has(presetId) ? presetId : null;
  }

  /**
   * v2.14 P1.1: 取已设的全局镜头语言 prompt 段, 给 shot 视觉 prompt / I2V 调用用。
   * 没设返回空串, 调用方就不要追加。
   */
  getCameraDefaultPromptFragment(): string {
    if (!this.cameraDefault) return '';
    // 复用 prompt-templates 里的预设映射 (避免常量重复)
    // 同步加载, 避免 await 污染调用方签名
    const presets: Record<string, string> = {
      'push-in': 'Camera: slow steady push-in toward the main subject (10% zoom over duration), ease-in-out.',
      'pull-out': 'Camera: smooth pull-out revealing surrounding environment (10% zoom-out over duration), ease-out.',
      'orbit': 'Camera: 90-degree orbit around the subject, constant radius, smooth arc.',
      'dolly-zoom': 'Camera: dolly-zoom (Vertigo effect) — physical push-in while zooming out at the same rate, subject stays same size, background warps.',
      'whip-pan': 'Camera: rapid whip-pan to the right, motion blur, ~0.3s.',
      'crash-zoom': 'Camera: aggressive crash-zoom into subject (40% zoom in 0.4s), startle effect.',
      'handheld': 'Camera: handheld with subtle jitter and breath-like sway, documentary feel.',
      'locked-tripod': 'Camera: locked tripod, completely still, subject does all the motion.',
      'crane-up': 'Camera: crane-up from ground level rising to reveal the wide scene, smooth vertical lift.',
      'tilt-down': 'Camera: tilt-down from sky to ground, gradual reveal of the main subject.',
      'tracking': 'Camera: lateral tracking shot following the subject, constant distance, smooth dolly track.',
      'arc': 'Camera: gentle 30-degree arc move around the subject while slightly pushing in, cinematic.',
    };
    return presets[this.cameraDefault] || '';
  }

  /** v12.447:引擎吃不下的角度图如实说出来(不说,用户会以为多角度生效了);上报本身出错绝不拖垮出片 */
  private reportRefUsage(engine: string, subjects: Array<{ refImageUrls?: string[] }>, shotNumber?: number): void {
    try {
      const usage = refDropFor(engine, subjects);
      if (!usage) return;
      console.warn(`[Refs] 第 ${shotNumber ?? '?'} 镜:${usage.reason}`);
      this.emit('refUsage', { shotNumber, ...usage });
      this.refNotice(`⚠️ 第 ${shotNumber ?? '?'} 镜:${usage.reason}`);
    } catch (e) { console.warn('[Refs] 上报失败(不影响出片):', e instanceof Error ? e.message : e); }
  }

  /** v12.448:结局要让人看得见 —— 整片生成的对话流读 agentTalk,单镜重生的状态行读 status(refUsage/refVideo 事件前端还没人接) */
  private refNotice(text: string): void {
    this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text });
    this.emit('status', { message: text });
  }
  private onRefVideo(e: RefVideoEvent): void { this.emit('refVideo', e); this.refNotice(refVideoNoticeText(e)); }

  /** 这部片的角色参考(lib/character-refs 按镜头分配) */
  private cast(extra?: Partial<Cast>): Cast {
    return { lockedCharacters: this.lockedCharacters, primaryRef: this.primaryCharacterRef, primaryLocked: this.primaryCharacterRefLocked, ...extra };
  }
  /** names = 这一镜出场的人;不给就返回全部锁定角色 */
  getLockedSubjectReferences(names?: string[], extra?: Partial<Cast>): Array<{ type: 'character'; imageUrl: string; name?: string; refImageUrls?: string[] }> {
    return subjectReferencesFor(names, { lockedCharacters: this.lockedCharacters, primaryRef: this.primaryCharacterRef, primaryLocked: this.primaryCharacterRefLocked, ...extra });
  }

  /**
   * v2.13.5: 把 Writer 的 script.shots / synopsis 拼成一段"伪 raw script"文本,
   * 给 extractCharacterTraits 用 — 这样 idea 输入路径下角色特征也能从真实剧情抽。
   * 没有 writerScript 时返回空串。
   */
  private synthesizeWriterScriptText(): string {
    const s = this.writerScript;
    if (!s) return '';
    const lines: string[] = [];
    if (s.title) lines.push(`【标题】${s.title}`);
    if (s.synopsis) lines.push(`【梗概】${s.synopsis}`);
    const shots = Array.isArray(s.shots) ? s.shots : [];
    for (const sh of shots) {
      const head = `[镜${sh.shotNumber ?? '-'}]`;
      const scene = sh.sceneDescription ? ` ${sh.sceneDescription}` : '';
      const action = sh.action ? `\n△画面：${sh.action}` : '';
      const characters = Array.isArray(sh.characters) && sh.characters.length > 0
        ? `\n出场：${sh.characters.join('、')}`
        : '';
      const dialogue = sh.dialogue ? `\n${sh.characters?.[0] || '角色'}：${sh.dialogue}` : '';
      const subtext = sh.subtext ? `\n[潜文本] ${sh.subtext}` : '';
      const emotion = sh.emotion ? `\n[情绪] ${sh.emotion}` : '';
      lines.push(`${head}${scene}${characters}${action}${dialogue}${subtext}${emotion}`);
    }
    return lines.join('\n\n');
  }

  getProjectId(): string {
    return this.projectId;
  }

  // ── v12.0.4 用户一句指令调剪辑风格(快节奏燃向/慢叙抒情...)→ 喂确定性剪辑管线 ──
  private editStyleInstruction: string = '';
  setEditStyle(instruction: string) { this.editStyleInstruction = (instruction || '').trim(); }

  // v12.437:题材技能的 BGM 风格词。修前 create-pipeline 用 `(orchestrator as any).bgmStyleHint = ...`
  // 写进来,但编辑 agent 从不读 —— 现在是有类型的字段,编辑 agent 两条配乐路径都读它。
  bgmStyleHint: string = '';
  setBgmStyleHint(hint: string) { this.bgmStyleHint = (hint || '').trim(); }

  // v12.437:命中的导演技能正文,拼进导演 system prompt 末尾(与语种指令同一种拼法)
  private skillDirectiveBlock: string = '';
  setSkillDirectives(block: string) { this.skillDirectiveBlock = block || ''; }

  // ── 用户选定画风 → 覆盖自动检测 ──
  private userSelectedStyle: string = '';
  setUserStyle(style: string) {
    this.userSelectedStyle = style;
    // 将画风 ID 映射为 prompt 关键词（用于所有图片/视频生成）
    const styleMap: Record<string, { keywords: string; genre: string }> = {
      'Poetic Mist':  { keywords: 'ethereal Chinese watercolor ink wash painting, misty soft diffused light, delicate brush strokes, muted pastels', genre: '诗意水墨' },
      'Neo Noir':     { keywords: 'film noir cinematic, high contrast chiaroscuro lighting, dark moody shadows, rain-soaked atmosphere, dramatic silhouettes', genre: '黑色悬疑' },
      'Ink Wash':     { keywords: 'traditional Chinese sumi-e ink painting, minimal brushwork, flowing ink gradients, rice paper texture, Song Dynasty style', genre: '水墨丹青' },
      'Dreamwave':    { keywords: 'surreal dreamscape, vaporwave iridescent gradients, pastel neon purple and pink, dreamy soft focus, otherworldly', genre: '梦境幻想' },
      'Cyber Neon':   { keywords: 'cyberpunk neon-lit cityscape, holographic glowing circuitry, electric blue and magenta, futuristic sci-fi, blade runner style', genre: '赛博科幻' },
      'Anime 3D':     { keywords: 'high-quality 3D donghua Chinese animation, dramatic volumetric lighting, CG animation, ornate detailed characters', genre: '3D国创' },
      'Cinematic':    { keywords: 'photorealistic cinematic wide shot, Roger Deakins cinematography, anamorphic lens, film grain 35mm, epic scale', genre: '电影写实' },
      'Ghibli':       { keywords: 'Studio Ghibli hand-painted watercolor animation, warm golden light, whimsical pastoral, Hayao Miyazaki style, gentle and cozy', genre: '吉卜力' },
      // v9.5.5: 对齐风格画廊新增画风(en 与「LOOK · 画风预设」一致,keywords 复用画廊 promptFragment)
      'American Comic':       { keywords: 'American superhero comic book style, bold black ink outlines, dramatic cross-hatching, Ben-Day halftone dots, dynamic foreshortening, saturated primary colors, Marvel DC graphic novel aesthetic', genre: '美漫' },
      'Game Anime (miHoYo)':  { keywords: 'anime game cinematic render, polished 3D cel shading, miHoYo Genshin Impact Honkai aesthetic, gacha fantasy character design, vibrant gradient rim lighting, glossy highlights, open world JRPG splash art', genre: '原神崩坏' },
      'Ink-Wash Action':      { keywords: 'Chinese ink-wash donghua, sumi-e brush strokes, dynamic wuxia martial action, splattered flying ink, bold negative space, monochrome with a single vivid accent color, Fog Hill of Five Elements aesthetic', genre: '雾山水墨' },
      'Ethereal Donghua':     { keywords: 'ethereal Chinese donghua, lush painterly backgrounds, warm tungsten lantern glow, Fujian tulou roundhouse architecture, flowing hanfu silk, dreamlike folklore atmosphere, soft bloom, Big Fish Begonia aesthetic', genre: '海棠唯美' },
    };
    const matched = styleMap[style];
    if (matched) {
      this.styleKeywords = matched.keywords;
      this.genre = matched.genre;
      console.log(`[Hybrid] User style applied: ${style} → keywords="${this.styleKeywords.slice(0, 60)}..."`);
    } else {
      console.log(`[Hybrid] Unknown style "${style}", will use auto-detect`);
    }
  }

  constructor() {
    this.agents = new Map();
    this.openai = hasLLM ? new OpenAI({ apiKey: API_CONFIG.openai.apiKey, baseURL: API_CONFIG.openai.baseURL, timeout: 180_000, maxRetries: 1 }) : null;
    this.minimaxService = hasMinimax ? new MinimaxService() : null;
    this.veoService = hasVeo() ? new VeoService() : null;
    this.mjService = hasMidjourney() ? new MidjourneyService() : null;
    this.klingService = hasKling() ? new KlingService() : null;
    this.happyhorseService = getHappyHorseService(); // v12.272:无 key 返回 null,链序自动跳过
    this.falFluxService = hasFalFlux() ? new FalFluxService() : null;
    this.comfyuiService = hasComfyUI() ? new ComfyUIService() : null;
    this.initializeAgents();
    const minimaxCaps: string[] = [];
    if (this.minimaxService?.isImageAvailable()) minimaxCaps.push('IMG');
    if (this.minimaxService?.isVideoAvailable()) minimaxCaps.push('VID');
    if (this.minimaxService) minimaxCaps.push('TTS');
    const minimaxLabel = this.minimaxService
      ? (minimaxCaps.length > 0 ? minimaxCaps.join('+') : 'TTS-ONLY')
      : 'OFF';
    console.log(`[Hybrid] LLM: ${this.openai ? 'Claude' : 'OFF'}, MJ: ${this.mjService ? 'ON' : 'OFF'}, Minimax: ${minimaxLabel}, Veo: ${this.veoService ? 'ON' : 'OFF'}, Kling: ${this.klingService ? 'ON' : 'OFF'}, HappyHorse: ${this.happyhorseService ? 'ON' : 'OFF'}, FalFlux: ${this.falFluxService ? 'ON' : 'OFF'}, ComfyUI: ${this.comfyuiService ? 'ON' : 'OFF'}`);

    // v3.2 P1: 注册内置 image providers + 自动加载 IMAGE_PROVIDERS_DIR.
    // 异步 fire-and-forget — 不阻塞 orchestrator 创建.
    void (async () => {
      try {
        await import('@/lib/image-providers/builtins');
        const customDir = process.env.IMAGE_PROVIDERS_DIR;
        if (customDir) {
          const { autoDiscoverProviders } = await import('@/lib/image-providers/registry');
          const n = await autoDiscoverProviders(customDir);
          if (n > 0) console.log(`[Hybrid] auto-loaded ${n} custom image provider(s) from ${customDir}`);
        }
      } catch (e) {
        console.warn('[Hybrid] image-provider init failed (non-fatal):', e instanceof Error ? e.message : e);
      }
    })();

    // v3.2 P2: 注册内置 video providers + 自动加载 VIDEO_PROVIDERS_DIR.
    void (async () => {
      try {
        await import('@/lib/video-providers/builtins');
        const customDir = process.env.VIDEO_PROVIDERS_DIR;
        if (customDir) {
          const { autoDiscoverProviders } = await import('@/lib/video-providers/registry');
          const n = await autoDiscoverProviders(customDir);
          if (n > 0) console.log(`[Hybrid] auto-loaded ${n} custom video provider(s) from ${customDir}`);
        }
      } catch (e) {
        console.warn('[Hybrid] video-provider init failed (non-fatal):', e instanceof Error ? e.message : e);
      }
    })();

    // v3.2 P2: 注册内置 TTS providers + 自动加载 TTS_PROVIDERS_DIR.
    void (async () => {
      try {
        await import('@/lib/tts-providers/builtins');
        const customDir = process.env.TTS_PROVIDERS_DIR;
        if (customDir) {
          const { autoDiscoverProviders } = await import('@/lib/tts-providers/registry');
          const n = await autoDiscoverProviders(customDir);
          if (n > 0) console.log(`[Hybrid] auto-loaded ${n} custom tts provider(s) from ${customDir}`);
        }
      } catch (e) {
        console.warn('[Hybrid] tts-provider init failed (non-fatal):', e instanceof Error ? e.message : e);
      }
    })();
  }

  private initializeAgents() {
    const a = (role: AgentRole, id: string, name: string, avatar: string): [AgentRole, Agent] =>
      [role, { id, role, name, avatar, status: 'idle' as const, progress: 0 }];
    this.agents = new Map([
      a(AgentRole.DIRECTOR, 'director-001', '张导', '/avatars/beaver-crown.jpg'),
      a(AgentRole.WRITER, 'writer-001', '李编剧', '/avatars/beaver-happy.jpg'),
      a(AgentRole.CHARACTER_DESIGNER, 'character-001', '王设计师', '/avatars/frog-3d.jpg'),
      a(AgentRole.SCENE_DESIGNER, 'scene-001', '陈场景师', '/avatars/beaver-sleepy.jpg'),
      a(AgentRole.STORYBOARD, 'storyboard-001', '赵分镜师', '/avatars/frog-cartoon.jpg'),
      a(AgentRole.VIDEO_PRODUCER, 'video-001', '孙制作', '/avatars/frog-3d.jpg'),
      a(AgentRole.EDITOR, 'editor-001', '周剪辑', '/avatars/beaver-crown.jpg'),
      a(AgentRole.PRODUCER, 'producer-001', '钱制片', '/avatars/frog-cartoon.jpg'),
    ]);
  }

  getAllAgents(): Agent[] { return Array.from(this.agents.values()); }

  private update(role: AgentRole, u: Partial<Agent>) {
    const a = this.agents.get(role);
    if (a) Object.assign(a, u);
  }

  private emit(type: string, data: any) {
    this.onProgress?.(type, data);
  }

  // Called by the API route when user approves/edits at a gate
  resolveGate(gateId: string, data: any) {
    const resolver = this.gateResolvers.get(gateId);
    if (resolver) {
      resolver(data);
      this.gateResolvers.delete(gateId);
    }
  }

  /**
   * 等待用户在人工闸门放行。
   *
   * v12.227(多实例就绪):除本地 resolver 外**同时订阅 event-bus 的 gate 频道**。
   * 病根:原实现只认 `activeOrchestrators`(进程内 Map)—— 多实例下用户点「审核通过」的
   * POST 可能落到没有该编排器的实例,直接 404,流水线挂死到 5 分钟超时。
   * 现在 gate 路由改为向总线 emit:单机时总线就是同进程 EventEmitter(emit 即达,行为不变),
   * 配了 REDIS_URL 则经 Redis 桥跨实例投递。两条路径先到先得,重复放行被 `done` 去重。
   */
  async waitForGate(gateId: string, gateData: GateData): Promise<GateResult> {
    this.emit('gate', { gateId, ...gateData });
    const { subscribe, gateChannel } = await import('@/lib/event-bus');
    const projectId = this.projectId;
    return new Promise((resolve) => {
      let done = false;
      let unsub: (() => void) | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (r: GateResult) => {
        if (done) return;
        done = true;
        try { unsub?.(); } catch { /* 退订失败不影响放行 */ }
        if (timer) clearTimeout(timer);
        this.gateResolvers.delete(gateId);
        resolve(r);
      };
      // ① 同进程直调路径(resolveGate)—— 保留,向后兼容既有调用方
      this.gateResolvers.set(gateId, (data: any) => finish(data as GateResult));
      // ② 总线路径 —— 跨实例;无 projectId(单测/演示态)时跳过订阅
      if (projectId) {
        unsub = subscribe(gateChannel(projectId), (ev) => {
          if (ev.gateId !== gateId) return;
          finish({ action: String(ev.action ?? 'continue'), editedData: (ev as any).editedData });
        });
      }
      // ③ 5 分钟超时自动放行(兜底,防用户离开导致流水线永久挂起)
      timer = setTimeout(() => finish({ action: 'continue' }), 5 * 60 * 1000);
    });
  }

  // ── Claude LLM 调用（带超时和心跳）──
  // 关键修复: 使用子进程运行 LLM 调用，绕过 Next.js Turbopack 运行时的 fetch 阻塞问题
  private async callLLM(systemPrompt: string, userMessage: string, json = true, useCreativeModel = false, opts?: { maxTokens?: number; timeoutMs?: number }): Promise<string> {
    // v10.4.0: MOCK_ENGINES=1 全封闭 —— 返回空串走「无 key」同款模板兜底路径
    // (所有调用方都已处理 ''/异常 → fallbackScript/基础模板;这保证 journey 确定性 + 零外部调用)
    if (process.env.MOCK_ENGINES === '1') return '';
    const cfg = API_CONFIG.openai as any;
    // v12.61.0 P0-2:统一尝试链(主 → 同网关备用模型 OPENAI_ALT_MODELS → MiniMax 全局兜底)
    // + 健康缓存跳过冷却中的饱和模型 —— 主模型 429/503 时秒级切同网关健康模型,不再每次白撞饱和模型。
    const { buildLLMAttempts } = await import('@/lib/llm-client');
    const { filterHealthyAttempts } = await import('@/lib/llm-health');
    const llmAttempts = filterHealthyAttempts(buildLLMAttempts(useCreativeModel, cfg, false));
    if (llmAttempts.length === 0) return '';
    const primaryAttempt = llmAttempts[0];

    const model = primaryAttempt.model;
    const callId = `llm-${Date.now()}`;
    // v2.18.4: maxTokens 默认 8192 (智能升级模式).
    // v2.18.3 把默认拉到 16384 是为了不被截断, 但实测每个项目消耗翻 3-4x, 用户 quota 烧得
    // 飞快. 改成: 默认 8192 (大多数 case 够), 若 callLLM 检测到 finish=length 截断,
    // 调用方可以传 opts.maxTokens=16384 retry. 这样简单项目省 50%+ token, 复杂项目仍能完成.
    // 可用 env OPENAI_MAX_TOKENS 全局覆盖默认值 (例如紧 quota 时设 6144 更省).
    const envDefault = parseInt(process.env.OPENAI_MAX_TOKENS || '', 10);
    const defaultMaxTokens = Number.isFinite(envDefault) && envDefault > 0 ? envDefault : 8192;
    const maxTokens = opts?.maxTokens ?? defaultMaxTokens;

    // v2.19 P1.2: reasoning 模型 (MiniMax-M2 / deepseek-r1 / o1 等) 在正式输出前会先
    // 吐一大段 <think>...</think> 推理块, 实测 8192 maxTokens 下首字节往往要 60-180s,
    // 整段响应 200-360s 不夸张. 默认 300s 对它们偏紧 — 给一档 420s 的余量,
    // 减少"该出但卡推理"的超时浪费.
    const isReasoning = isReasoningModelName(model);
    const defaultTimeout = isReasoning ? 420_000 : 300_000;
    const LLM_TIMEOUT = opts?.timeoutMs ?? defaultTimeout;
    console.log(`[LLM:${callId}] 开始调用 | model=${model}${isReasoning ? ' (reasoning)' : ''} | system=${systemPrompt.length}chars, user=${userMessage.length}chars, json=${json}, maxTokens=${maxTokens}, timeout=${LLM_TIMEOUT / 1000}s`);

    // v2.19 P1.2: 心跳分两档 —
    //   - 0-30s: "LLM 正在思考..."
    //   - 30s+: 推理模型 → "推理模型正在展开思路..." (让用户知道这不是卡死, 是 think 块在写)
    const heartbeatStart = Date.now();
    const heartbeat = setInterval(() => {
      const elapsed = Math.floor((Date.now() - heartbeatStart) / 1000);
      const msg = isReasoning && elapsed > 30
        ? `推理模型展开思路中... (已 ${elapsed}s, 上限 ${LLM_TIMEOUT / 1000}s)`
        : 'LLM 正在思考...';
      this.emit('heartbeat', { message: msg });
      console.log(`[LLM:${callId}] ⏳ ${elapsed}s elapsed${isReasoning ? ' (reasoning)' : ''}`);
    }, 8000);

    try {
      const finalSystem = json
        ? systemPrompt + '\n\n重要：直接输出纯 JSON，不要用 ```json 等 markdown 代码块包裹。'
        : systemPrompt;

      let finalUser = userMessage;
      if (finalUser.length > 30000) {
        console.warn(`[LLM:${callId}] user message 过长(${finalUser.length}), 截断`);
        finalUser = finalUser.slice(0, 30000) + '\n\n[... 已截断 ...]';
      }

      // 依次尝试 主 → MiniMax 兜底; 第一个成功即用.
      const unreachableEndpoints = new Set<string>();
      let parsed: any = null;
      let lastErr = 'no attempt';
      let elapsed = '0';
      for (let ai = 0; ai < llmAttempts.length; ai++) {
        const a = llmAttempts[ai];
        if (unreachableEndpoints.has(a.baseURL)) continue;
        const aStart = Date.now();
        console.log(`[LLM:${callId}] 尝试 ${ai + 1}/${llmAttempts.length} [${a.label}] model=${a.model} base=${a.baseURL}`);
        const r = await requestLlm({ baseURL: a.baseURL, apiKey: a.apiKey, model: a.model,
          system: finalSystem, user: finalUser, json, maxTokens, timeout: LLM_TIMEOUT });
        elapsed = ((Date.now() - aStart) / 1000).toFixed(1);
        if (/^(?:ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)$/.test(r?.transportCode || '')) {
          unreachableEndpoints.add(a.baseURL);
        }
        if (r?.ok && typeof r.content === 'string' && r.content.length > 0) {
          parsed = r;
          if (ai > 0) {
            console.log(`[LLM:${callId}] ✅ 兜底成功 [${a.label}] | ${elapsed}s`);
            this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `主 LLM 异常,已自动兜底到 ${a.label} 继续` });
          }
          try {
            const { recordApiCall } = await import('@/lib/api-usage-tracker');
            await recordApiCall({ provider: 'openai', model: a.model, method: 'chat.completions', success: true, projectId: this.projectId });
          } catch { /* ignore */ }
          break;
        }
        lastErr = (r && r.error) || 'empty';
        console.warn(`[LLM:${callId}] ⚠️ 尝试 [${a.label}] 失败: ${lastErr} | ${elapsed}s`);
        // v12.61.0 P0-2:瞬时错误(429/503/超时)→ 标记该模型冷却,同片后续 LLM 调用直接跳过它(不再白撞)
        try {
          const { isTransientLLMError } = await import('@/lib/llm-client');
          const { markLLMDown, llmKey } = await import('@/lib/llm-health');
          if (isTransientLLMError(lastErr) || lastErr === 'timeout') markLLMDown(llmKey(a));
        } catch { /* ignore */ }
        try {
          const { recordApiCall } = await import('@/lib/api-usage-tracker');
          await recordApiCall({ provider: 'openai', model: a.model, method: 'chat.completions', success: false, errorMessage: String(lastErr).slice(0, 200), projectId: this.projectId });
        } catch { /* ignore */ }
      }

      if (!parsed) {
        const errMsg = String(lastErr);
        console.error(`[LLM:${callId}] ❌ 全部尝试失败 (主+兜底) | ${errMsg}`);
        if (errMsg.includes('insufficient_quota') || errMsg.includes('quota')) {
          this.emit('status', { message: '⚠️ LLM API 余额不足 (主+兜底均失败)' });
          this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: '❌ LLM 余额不足,无法继续创作。' });
        } else if (errMsg === 'timeout') {
          this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `LLM 响应超时,跳过此步骤...` });
        } else {
          this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `LLM 出错: ${errMsg.slice(0, 80)}` });
        }
        return '';
      }

      let content = parsed.content || '';
      const finishReason = parsed.finishReason || parsed.finish_reason || '';
      console.log(`[LLM:${callId}] ✅ 完成 | ${elapsed}s | 响应=${content.length}chars | finish=${finishReason}`);

      // v2.18.2: 截断侦测 — finishReason='length' = OpenAI 明确告诉我们 maxTokens 撞顶
      // 或 json 模式下尾部不是 } / ] (说明 LLM 输出被打断在 mid-string)
      if (json && content) {
        const lastChar = content.trim().slice(-1);
        const looksTruncated =
          finishReason === 'length' ||
          (lastChar !== '}' && lastChar !== ']');
        if (looksTruncated) {
          console.warn(`[LLM:${callId}] ⚠️ 输出疑似被截断 (finish=${finishReason}, lastChar="${lastChar}", len=${content.length}). ` +
            `调用方需要预备 robustJsonParse 兜底. 如频繁出现请进一步提 maxTokens.`);
        }
      }

      return content;
    } catch (e: any) {
      const errMsg = e?.message || String(e);
      if (errMsg.includes('timeout')) {
        console.error(`[LLM:${callId}] ❌ 请求超时 (${LLM_TIMEOUT / 1000}s)`);
        this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `LLM 响应超时，跳过此步骤...` });
      } else {
        console.error(`[LLM:${callId}] ❌ 调用失败:`, errMsg);
        this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `LLM 出错: ${errMsg.slice(0, 80)}` });
      }
      return '';
    } finally {
      clearInterval(heartbeat);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // 图片生成 — 智能路由（2026-04 Minimax 官方优先版）
  //
  // 引擎可用性（实测验证）：
  //   ✅ Minimax 官方 image-01          — 直接返回 URL，速度快，优先使用
  //   ✅ vectorengine MJ (mj_imagine)   — 画质最佳
  //   ✅ vectorengine flux.1-kontext-pro — 稳定，支持参考图
  //   ✅ qingyuntop（新 key）           — 备选 fallback
  //
  // 路由策略（MJ 画质最佳，Minimax 做 fallback）：
  //   无参考图 → MJ → Minimax image-01 → flux.1-kontext-pro
  //   有参考图 → MJ(--cref) → Minimax image-01 → flux.1-kontext-pro
  // ═══════════════════════════════════════════════════════════════════
  private async generateImage(prompt: string, opts?: {
    aspectRatio?: string; label?: string;
    cref?: string; sref?: string; cw?: number; crefAlt?: string; // crefAlt:cref 送不进去时的替补(定妆图,公网地址),只有 MJ 用
    referenceImages?: string[];
    sketchUrl?: string; sketchLock?: boolean; sketchMeta?: { shotSize?: string; angle?: string; movement?: string }; // v12.135 镜头语言草图锁
  }): Promise<string> {
    // 参考图先换成引擎取得到的形式:本机存储的图(用户上传的角色、Gemini / Seedream 出的图)外部引擎打不开,原来在半路被静默丢掉
    if (opts && process.env.MOCK_ENGINES !== '1') { // 演示模式不发引擎,也就没有「送不送得到」可说
      const r = await toEngineRefs(opts);
      if (opts.cref && !r.refs.cref) this.imageRefNotice(`${opts.label || '这张图'}:角色参考图读不出来,只能按文字描述画`);
      opts = r.refs;
    }
    // v3.2 P3.1: 通过 PLUGIN_CHAIN_MODE env 决定是否先试 plugin chain.
    // off (默认) → 直接走老主路径, 行为完全不变.
    // shadow     → 老主路径正常出结果, plugin 异步采样跑收集 telemetry.
    // primary    → 先试 plugin, 失败才落老主路径.
    // 老主路径整段塞进 doLegacyGenerateImage 闭包, 不动一行业务逻辑.
    const { withImagePlugin } = await import('@/lib/plugin-chain-router');
    const url = await withImagePlugin(
      {
        prompt,
        aspectRatio: opts?.aspectRatio as any,
        cref: opts?.cref,
        sref: opts?.sref,
        cw: opts?.cw,
        referenceImages: opts?.referenceImages,
        label: opts?.label,
      },
      () => this.doLegacyGenerateImage(prompt, opts),
      () => this.imageRefNotice(`${opts?.label || '这张图'}:已配置的出图引擎都收不了角色参考图,只按文字画了`),
    );
    // v12.4.0:图像成本落库(每张真生成的图记一笔;mock 模式零成本不记)。fire-and-forget,记账失败不阻断。
    // v12.239(第五轮复检):正则原为 /^(https?:|\/api\/serve-file)/ —— 而 v12.238 新接的
    // gemini-image / gpt-image 都返回 **data: URI**(b64_json / inlineData),一律不匹配 →
    // 这两条付费路径**从不记账**,预算护栏与成本面板对它们完全失明。补上 data: 前缀。
    if (url && /^(https?:|data:|\/api\/serve-file)/.test(url) && process.env.MOCK_ENGINES !== '1') {
      const _imgCost = estimateImageCostCny();
      // v12.413:先问再花 —— 花完再拦就没意义了
      const _imgGate = this.taskBudget.request(_imgCost, '分镜出图');
      if (!_imgGate.allowed) {
        this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `⏸ ${_imgGate.message}` });
        throw new Error(`任务预算暂停:${_imgGate.message}`);
      }
      void recordCostLog({ userId: this.userId, projectId: this.projectId, engine: 'image', costCny: _imgCost, metadata: { label: opts?.label } });
    }
    // GPT Image / Gemini 经注册表返回 base64 真图:先落盘换站内地址(调用方一直拿 data: 判「占位图」,真图被当失败丢掉);占位图不是 base64,原样返回
    return (await import('@/lib/inline-image')).persistInlineImage(url);
  }

  private imageRefNotices = new Set<string>();
  /** 角色参考没送到引擎:每种情况说一次(原来和送到了看起来一模一样) */
  private imageRefNotice(text: string): void {
    const kind = text.replace(/^[^:]*:/, '');
    if (this.imageRefNotices.has(kind)) return;
    this.imageRefNotices.add(kind);
    console.warn(`[Refs] ${text}`);
    this.emit('agentTalk', { role: AgentRole.STORYBOARD, text: `⚠️ ${text}` });
    this.emit('status', { message: `⚠️ ${text}` });
  }

  /**
   * v3.2 P3.1: 老 `generateImage` 主体抽这里, 当作 plugin chain 的 fallback.
   * 内容 一字未改 — 只是把外层函数 rename + 包了个 wrapper.
   */
  private async doLegacyGenerateImage(prompt: string, opts?: {
    aspectRatio?: string; label?: string;
    cref?: string; sref?: string; cw?: number; crefAlt?: string; // crefAlt:cref 送不进去时的替补(定妆图,公网地址),只有 MJ 用
    referenceImages?: string[];
    sketchUrl?: string; sketchLock?: boolean; sketchMeta?: { shotSize?: string; angle?: string; movement?: string }; layoutRef?: string; layoutEngines?: ImageEngine[]; // v12.135 草图锁;layout*:v12.465 草图(引擎可取的形式)+ 能按它构图的引擎
    /** v12.416:这一镜要在**画面里**渲染的确切文字(片头字卡/对白框/招牌)。
     *  没有确切文字就无从验证画对没有,那会退化成「让模型自由发挥写点像字的东西」。 */
    onScreenText?: string;
  }): Promise<string> {
    // v12.135(issue #2 调研落地,默认关):镜头语言草图锁 —— 某镜带草图且开启时,
    // 把草图作首要构图参考并入 refs + 追加「锁定构图/机位」提示,让出图遵循草图空间布局。
    // 复用 v12.133 修好的真图输入通道(参考图软构图约束);ComfyUI ControlNet 硬锁为后续。
    if (opts?.sketchUrl) {
      const { shouldSketchLock, buildSketchDirective, mergeSketchIntoRefs, sketchTargets } = await import('@/lib/storyboard-sketch');
      if (shouldSketchLock(process.env, opts.sketchLock)) {
        // v12.317:草图也要过 toEngineImage —— 本地存储给的是 `/api/serve-file?key=…`,引擎够不着,草图锁会**静默失效**
        // (提示词照样加了 [STORYBOARD LOCK],图却没送到;原先 AI 生成 / 用户上传恰好都是 http,所以一直没暴露)。
        // 补在草图进引擎的唯一入口,所有来源一并受益。
        const { toEngineImage } = await import('@/lib/first-frame');
        const engSketch = toEngineImage(opts.sketchUrl) || opts.sketchUrl;
        const sketchTo = sketchTargets(engSketch, { falflux: !!this.falFluxService, seedream: !!API_CONFIG.qingyuntop.apiKey && !(await import('@/lib/gateway-budget')).isGatewayOutOfCredits(API_CONFIG.qingyuntop.baseURL), mj: !!this.mjService, kontext: !!(API_CONFIG.openai.apiKey || API_CONFIG.qingyuntop.apiKey) });
        if (sketchTo.length) opts = { ...opts, referenceImages: mergeSketchIntoRefs(engSketch, opts.referenceImages), layoutRef: engSketch, layoutEngines: sketchTo };
        prompt = `${prompt}${sketchTo.length ? buildSketchDirective(opts.sketchMeta) : ''}`; // v12.463 送不到不谎称;v12.465 只算真会按草图构图的引擎(MiniMax 只当人像参考)
        console.log(`[SketchLock] ${sketchTo.length ? `草图交给 ${sketchTo.join(' / ')}` : '草图没有引擎能用,不锁'}: ${opts.label || 'image'}`);
      }
    }
    const hasRefImages = !!(opts?.cref || opts?.sref || opts?.referenceImages?.length);
    const label = opts?.label || 'image';
    const veKey = API_CONFIG.openai.apiKey;
    const veBase = 'https://api.vectorengine.ai';
    const qytKey = API_CONFIG.qingyuntop.apiKey;
    const qytBase = API_CONFIG.qingyuntop.baseURL;

    // vectorengine / qingyuntop 通用 OpenAI 兼容图片生成
    const apiImage = async (model: string, apiBase: string, apiKey: string, size?: string, i2iRefs?: string[]): Promise<string> => {
      const sizeMap: Record<string, Record<string, string>> = {
        'flux.1-kontext-pro': { '16:9': '1024x1024', '9:16': '1024x1024', '1:1': '1024x1024' },
      };
      const finalSize = size || sizeMap[model]?.[opts?.aspectRatio || '16:9'] || '1024x1024';
      const gateway = apiBase.includes('vectorengine') ? 'vectorengine' : 'qingyuntop';
      // v12.128:配额感知 —— 该网关已破产则秒失败,别再撞 90s 超时/403
      const { isGatewayOutOfCredits, markGatewayOutOfCredits, isOutOfCreditsError } = await import('@/lib/gateway-budget');
      if (isGatewayOutOfCredits(apiBase)) throw new Error(`${gateway} 配额耗尽(跳过 ${model})`);
      console.log(`[ImageRouter] → ${gateway} ${model} (${finalSize}) for: ${label}`);

      // v12.140(P0-3):doubao-seedream 系支持 i2i(image 参考图数组)—— 带 refs 时附上,
      // 角色/草图参考直达 seedream 档(此前该档纯 t2i,一致性靠 prompt 文本)。
      const i2iBody = i2iRefs && i2iRefs.length > 0 ? { image: i2iRefs.length === 1 ? i2iRefs[0] : i2iRefs } : {};
      const res = await fetch(`${apiBase}/v1/images/generations`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt, n: 1, size: finalSize, ...i2iBody }),
        signal: AbortSignal.timeout(90_000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 401 || res.status === 402 || res.status === 403 || isOutOfCreditsError(errBody)) markGatewayOutOfCredits(apiBase); // v12.164:401 key 失效同样冷却,别每镜撞
        throw createError('ENGINE_FAILED', `${model} 图像生成失败 (${res.status})`, {
          stage: 'storyboard',
          retryable: true,
          details: { status: res.status, body: errBody.slice(0, 120), model, label },
        });
      }

      const json = await res.json();
      if (json.data?.[0]?.b64_json) {
        console.log(`[ImageRouter] ✅ ${model} (base64) for: ${label}`);
        const dataUri = `data:image/png;base64,${json.data[0].b64_json}`;
        return persistBase64ToFile(dataUri, `${model}-${label}`);
      }
      if (json.data?.[0]?.url) {
        console.log(`[ImageRouter] ✅ ${model} succeeded for: ${label}`);
        return json.data[0].url;
      }
      throw createError('INVALID_RESPONSE', `${model} 未返回图像 URL`, {
        stage: 'storyboard', retryable: true, details: { model, label },
      });
    };

    // flux.1-kontext-pro（参考图一致性最佳）
    const kontextImage = async (base: string, key: string): Promise<string> => {
      const gateway = base.includes('vectorengine') ? 'vectorengine' : 'qingyuntop';
      // v12.128:配额感知 —— 破产网关秒失败,交下一档
      const { isGatewayOutOfCredits, markGatewayOutOfCredits, isOutOfCreditsError } = await import('@/lib/gateway-budget');
      if (isGatewayOutOfCredits(base)) throw new Error(`${gateway} 配额耗尽(跳过 kontext)`);
      console.log(`[ImageRouter] → ${gateway} flux.1-kontext-pro for: ${label}`);
      const refUrls: string[] = [...(opts?.referenceImages || [])];
      if (opts?.cref && !refUrls.includes(opts.cref)) refUrls.push(opts.cref);
      if (opts?.sref && !refUrls.includes(opts.sref)) refUrls.push(opts.sref);
      const validRefs = refUrls.filter(u => u.startsWith('http')).slice(0, 4);
      const refHint = validRefs.length > 0 ? ` [Reference images: ${validRefs.join(' , ')}]` : '';
      // v12.133(issue #2 Fix A-2):网关文生图端点默认无图像字段,参考图只能作 prompt 文本(模型看不到图)。
      // 首选路径是 falFlux(见 preferFalFluxForRefs);此处仅当用户确认其网关支持图像输入时,
      // 用 KONTEXT_GATEWAY_IMAGE_INPUT=1 附上 image_url/image_urls(默认关,避免不支持的网关 422)。
      const gatewayImg = process.env.KONTEXT_GATEWAY_IMAGE_INPUT === '1' && validRefs.length > 0
        ? { image_url: validRefs[0], image_urls: validRefs }
        : {};

      const res = await fetch(`${base}/v1/images/generations`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'flux.1-kontext-pro', prompt: prompt + refHint, n: 1, size: '1024x1024', ...gatewayImg }),
        signal: AbortSignal.timeout(90_000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 401 || res.status === 402 || res.status === 403 || isOutOfCreditsError(errBody)) markGatewayOutOfCredits(base); // v12.164:401 同冷却
        throw createError('ENGINE_FAILED', `flux.1-kontext-pro 失败 (${res.status})`, {
          stage: 'storyboard', retryable: true,
          details: { status: res.status, body: errBody.slice(0, 120), label },
        });
      }

      const json = await res.json();
      if (json.data?.[0]?.b64_json) {
        console.log(`[ImageRouter] ✅ flux.1-kontext-pro (base64) for: ${label}`);
        return persistBase64ToFile(`data:image/png;base64,${json.data[0].b64_json}`, `kontext-${label}`);
      }
      if (json.data?.[0]?.url) {
        console.log(`[ImageRouter] ✅ flux.1-kontext-pro succeeded for: ${label}`);
        return json.data[0].url;
      }
      throw createError('INVALID_RESPONSE', 'flux.1-kontext-pro 未返回图像 URL', {
        stage: 'storyboard', retryable: true, details: { label },
      });
    };

    // ═══ v2.20 P0.3: 智能路由 — 按 refs 数量分流 ═══
    // 关键改进: refs ≥ 3 时优先走 Minimax multi-ref (能用全部 4 张), 而不是 MJ 退化成 2 张.
    // 这样 Style Bible + 主角 + 配角 + 场景 可以同时锁住, 不再每镜舍弃一半参考.
    const { decideImageRoute, collectValidRefs, appendSeedreamTier, preferFalFluxForRefs, preferInlineRefEngines, refsForEngine, isInlineImage, stripSketchLock } = await import('@/lib/image-router');
    const validRefs = collectValidRefs({
      cref: opts?.cref,
      sref: opts?.sref,
      referenceImages: opts?.referenceImages, allowInline: true, // v12.463:本地草图(内联图)也算参考图
    });
    // v12.133(issue #2 Bug A):有参考图时把 falFlux 提为一等引擎(原生 image_url),
    // 插到不认参考图的 kontext/minimax-single 之前 —— 修「角色参考被忽略」。
    const route = preferInlineRefEngines(appendSeedreamTier(preferFalFluxForRefs(decideImageRoute({
      validRefs,
      mjAvailable: !!this.mjService,
      minimaxAvailable: !!this.minimaxService?.isImageAvailable(),
      kontextAvailable: !!veKey || !!qytKey,
    }), validRefs.length, !!this.falFluxService)), validRefs.some(isInlineImage), opts?.layoutEngines); // v12.463 内联图 → 认得的引擎在前;v12.465 有草图 → 能按草图构图的在前
    // v12.416:这一镜要不要在**画面里**写汉字。
    // libass 字幕是后期叠加的一层字;片头字卡 / 对白框 / 招牌上的字得长在画面里、
    // 跟着透视和光线走 —— 叠一层替代不了。而通用图像模型画汉字基本是乱码,
    // 它不报错,只画出一堆像汉字的鬼画符:又一个「失败长得像成功」。
    // 所以有确切文字时,把这一镜交给有字形对齐能力的引擎;没有这种引擎就
    // **明确回落到叠字并说明原因**,而不是让通用模型硬画。
    const { detectTextInFrame, routeTextInFrame } = await import('@/lib/text-in-frame');
    const textNeed = detectTextInFrame({
      shotType: opts?.label,
      description: prompt,
      onScreenText: opts?.onScreenText,
    });
    if (textNeed.kind !== 'none') {
      const textRoute = routeTextInFrame(textNeed, [route.primary, ...route.fallbacks]);
      console.log(`[TextInFrame] ${label}: ${textRoute.reason}`);
      if (textRoute.engine) {
        route.fallbacks = [route.primary, ...route.fallbacks].filter((e) => e !== textRoute.engine);
        route.primary = textRoute.engine as typeof route.primary;
        if (textRoute.promptSuffix) prompt = `${prompt}\n${textRoute.promptSuffix}`;
      }
    }

    console.log(`[ImageRouter] ${label}: refs=${validRefs.length} → primary=${route.primary} fallbacks=[${route.fallbacks.join(',')}] (${route.reason})`);

    // engine 执行器 — 每个 engine 抽成一个 thunk, router 按顺序串行 try
    const tryEngine = async (eng: ImageEngine): Promise<string> => {
      switch (eng) {
        case 'mj': {
          if (!this.mjService) throw new Error('mj not available');
          this.mjService.onProgress = (progress, status) => { this.emit('mjProgress', { progress, status, label }); };
          if (hasRefImages) {
            return await this.mjService.generateImage(prompt, {
              aspectRatio: opts?.aspectRatio, cref: refsForEngine([opts?.cref, opts?.crefAlt], 'mj')[0], sref: refsForEngine([opts?.sref], 'mj')[0], cw: opts?.cw ?? 100, imagePrompts: opts?.layoutEngines?.includes('mj') ? [opts.layoutRef!] : undefined,
            });
          }
          return await this.mjService.generateImage(prompt, { aspectRatio: opts?.aspectRatio });
        }
        case 'minimax-multi': {
          if (!this.minimaxService) throw new Error('minimax not available');
          return await this.minimaxService.generateImageWithRefs(prompt, validRefs.filter((u) => u !== opts?.layoutRef), { // v12.465:草图不当人像参考
            aspectRatio: opts?.aspectRatio || '16:9',
          });
        }
        case 'minimax-single': {
          if (!this.minimaxService) throw new Error('minimax not available');
          // v12.133(issue #2 Fix C):有参考图时走 generateImageWithRefs(此前 minimax-single 静默丢 refs)
          if (hasRefImages && validRefs.length > 0) {
            return await this.minimaxService.generateImageWithRefs(prompt, validRefs.filter((u) => u !== opts?.layoutRef), { aspectRatio: opts?.aspectRatio || '16:9' }); // v12.465:草图不当人像参考
          }
          return await this.minimaxService.generateImage(prompt, { aspectRatio: opts?.aspectRatio || '16:9' });
        }
        case 'falflux': {
          // v12.133(issue #2 Bug A):fal.ai FLUX Kontext 原生用 image_url/image_urls 传真参考图。
          if (!this.falFluxService) throw new Error('falflux not available');
          return await this.falFluxService.generateImage(prompt, {
            referenceImages: falRefs(), // v12.463:fal 认内联图
            aspectRatio: (opts?.aspectRatio as '16:9' | '9:16' | '1:1' | '4:3' | '3:4') || '16:9',
          });
        }
        case 'kontext': {
          const km = process.env.IMAGE_KONTEXT_MODEL || 'flux.1-kontext-pro'; // v12.109 env 可换 flux-2-pro
          if (veKey) return hasRefImages ? await kontextImage(veBase, veKey) : await apiImage(km, veBase, veKey);
          if (qytKey) return hasRefImages ? await kontextImage(qytBase, qytKey) : await apiImage(km, qytBase, qytKey);
          throw new Error('no kontext gateway key');
        }
        case 'seedream': {
          // v12.109:Seedream 4.5(Dreamina 同家,I2V 双榜第一的 t2i)—— 实测 14s 出图,
          // 竖屏 720x1280 直出(画幅比 MJ 准);qingyuntop images/generations 形态。
          if (!qytKey) throw new Error('no qingyuntop key for seedream');
          const sm = process.env.IMAGE_SEEDREAM_MODEL || DEFAULT_SEEDREAM_MODEL; // 4.5 已于 2026-11-24 关停,见 lib/config
          const size = opts?.aspectRatio === '9:16' ? '720x1280' : opts?.aspectRatio === '1:1' ? '1024x1024' : '1280x720';
          // v12.140(P0-3):有参考图先走 i2i(角色/草图参考直达);网关拒 image 字段自动退纯 t2i
          if (hasRefImages && validRefs.length > 0 && process.env.SEEDREAM_I2I_DISABLE !== '1') {
            try {
              const u = await apiImage(sm, qytBase, qytKey, size, refsForEngine(validRefs, 'seedream').slice(0, 4));
              // v12.148:seedream i2i 输出跟随参考图尺寸、忽略 size(实测 9:16 项目出 2848x1600)
              // —— 画幅守门:漂移则中央 cover 裁切到目标,失败原图透传。
              const { ensureImageAspect } = await import('@/lib/image-aspect-guard');
              return await ensureImageAspect(u, opts?.aspectRatio || '16:9', label);
            } catch (e) {
              console.warn(`[ImageRouter] seedream i2i 失败,退回 t2i:`, e instanceof Error ? e.message.slice(0, 80) : e);
            }
          }
          return await apiImage(sm, qytBase, qytKey, size);
        }
      }
    };

    // 给 fal 的顺序:构图草图 → 角色 → 其余(画风、场景、前几镜)。原来画风图排第一,而 Kontext 主要照第一张画
    const falRefs = () => refsForEngine([...new Set([opts?.layoutRef, opts?.cref, ...(opts?.referenceImages || []), opts?.sref])], 'falflux').slice(0, 4);
    const engineChain: ImageEngine[] = [route.primary, ...route.fallbacks];
    let lastErr: unknown = null; const mjLocked = prompt, lockedPrompt = toPlainPrompt(prompt); // v12.465:没拿到草图的引擎不带草图锁那句(Seedream 额度耗尽退到 MiniMax 时,提示词还在说「按草图」);v12.471:MJ 语法只给 MJ(出口再挪到末尾、去重),其余引擎与下面的兜底档收纯文本
    for (const eng of engineChain) {
      try {
        const base = eng === 'mj' ? mjLocked : lockedPrompt; prompt = !opts?.layoutEngines || opts.layoutEngines.includes(eng) ? base : stripSketchLock(base);
        const url = await tryEngine(eng);
        const miss = crefMissNotice(eng, opts?.cref);
        if (miss) this.imageRefNotice(`${label}:${miss}`);
        return url;
      } catch (e) {
        lastErr = e;
        console.warn(`[ImageRouter] ${eng} failed for ${label}:`, e instanceof Error ? e.message : e);
      }
    } // engineChain 全炸了, 落到下面的 falFlux 兜底

    // 5️⃣ fal.ai / ComfyUI（本地）
    if (this.falFluxService) {
      try {
        return await this.falFluxService.generateImage(lockedPrompt, { // fal 拿得到草图(参考图里第一张),带锁
          referenceImages: falRefs(),
          aspectRatio: (opts?.aspectRatio as '16:9' | '9:16' | '1:1' | '4:3' | '3:4') || '16:9',
        });
      } catch (e) { console.warn(`[ImageRouter] FalFlux failed for ${label}:`, e); }
    }
    // v12.260 草图 ControlNet 硬锁:有草图 + 启用 ControlNet 时,用 Canny 边缘作**刚性构图约束**
    // (比 IP-Adapter 软参考更严);否则走 IP-Adapter 软参考(需参考图)。硬锁失败回落 IP-Adapter。
    const wantControlNet = !!(opts?.sketchUrl && hasComfyUIControlNet());
    if (this.comfyuiService && (hasRefImages || wantControlNet)) {
      if (wantControlNet) {
        try {
          return await this.comfyuiService.generateWithControlNet(lockedPrompt, { // ControlNet 拿着草图(硬锁),带锁
            controlImageUrl: opts!.sketchUrl!,
            characterRefImage: opts?.cref, sceneRefImage: opts?.sref,
            width: 1344, height: 768,
          });
        } catch (e) { console.warn(`[ImageRouter] ComfyUI ControlNet failed for ${label}, 回落 IP-Adapter:`, e); }
      }
      if (hasRefImages) {
        try {
          return await this.comfyuiService.generateWithIPAdapter(stripSketchLock(lockedPrompt), { // 没拿到草图,不带锁
            characterRefImage: opts?.cref, sceneRefImage: opts?.sref,
            consistencyMode: opts?.cref ? 'full_character' : 'style_transfer',
            width: 1344, height: 768,
          });
        } catch (e) { console.warn(`[ImageRouter] ComfyUI failed for ${label}:`, e); }
      }
    }

    // v12.96.0 P0-2:OpenRouter 图像档(跨网关,provider 级自动 failover)—— mock 前最后真实档。
    // MJ parameter error 整组翻车时不再直接掉占位图;OPENROUTER_API_KEY 未配自动跳过。
    try {
      const { generateOpenRouterImage } = await import('@/lib/image-providers/openrouter-image');
      const orImg = await generateOpenRouterImage(stripSketchLock(lockedPrompt), { aspectRatio: opts?.aspectRatio }); // 没拿到草图,不带锁
      if (orImg) {
        console.log(`[ImageRouter] ✅ openrouter-image for: ${label}`);
        if (opts?.cref) this.imageRefNotice(`${label}:OpenRouter 这一档只收文字,角色参考图没有送到`);
        return orImg;
      }
    } catch (e) { console.warn(`[ImageRouter] openrouter-image failed for ${label}:`, e instanceof Error ? e.message : e); }

    // 最后备用：Mock SVG
    console.warn(`[ImageRouter] All engines failed, using mock for: ${label}`);
    await sleep(800);
    return makePlaceholderImage({ width: 1024, height: 576, colors: ['#1e1b4b', '#7c3aed'], label: label });
  }

  // ══════════════════════════════════════
  // 导演（Claude LLM）
  // ══════════════════════════════════════
  async runDirector(idea: string): Promise<DirectorPlan> {
    // v2.20 P0.2: 缓存原始 idea, runWriter 用它检测短剧 trope
    this.originalIdea = idea || '';
    this.update(AgentRole.DIRECTOR, { status: 'thinking', currentTask: '分析创意，制定拍摄计划', progress: 10 });

    // ── P3: 检测是否为完整剧本输入 ──
    const isScript = isFullScriptInput(idea);
    if (isScript) {
      const parsed = parseScript(idea);
      // v2.12 fix: parseScript self-validate. 即使 isFullScriptInput 误判通过,
      // parseScript 没解析出任何角色 + 没有真实场景(全 location='未标注'),
      // 就降级到普通创意路径,不要让"[1-1未标注]"垃圾流入 fallback。
      const allLocationsUnknown = parsed.scenes.length === 0 ||
        parsed.scenes.every(s => !s.location || s.location === '未标注');
      const isUselessParse = parsed.stats.characterCount === 0 || allLocationsUnknown;
      if (isUselessParse) {
        console.log(`[Director] parseScript 命中但产出退化(${parsed.stats.characterCount} 角色, ${parsed.scenes.length} 场景, allUnknown=${allLocationsUnknown}),按普通创意处理`);
        this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: '让我看看这个创意...🤔' });
      } else {
        this.parsedScript = parsed;
        console.log(`[Director] 检测到完整剧本输入！${this.parsedScript.stats.sceneCount}个场景, ${this.parsedScript.stats.characterCount}个角色, ${this.parsedScript.stats.dialogueCount}句台词`);
        this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `检测到完整剧本！${this.parsedScript.stats.sceneCount}个场景、${this.parsedScript.stats.characterCount}个角色，正在深度解析...📖` });
      }
    } else {
      this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: '让我看看这个创意...🤔' });
    }

    let plan: DirectorPlan;

    if (this.openai) {
      this.update(AgentRole.DIRECTOR, { progress: 30 });

      // 根据是否为完整剧本，构建不同的用户提示
      let userPrompt: string;
      if (this.parsedScript) {
        const scriptContext = getDirectorScriptContext(this.parsedScript);
        const directorTemplateHint = this.template
          ? `\n\n【故事模板】类型：${this.template.name}（${this.template.category}）；风格推荐：${this.template.styleRecommendation}；镜头数量建议：${this.template.shotCount.min}~${this.template.shotCount.max}个`
          : '';
        userPrompt = `${scriptContext}${directorTemplateHint}`;
      } else {
        const directorTemplateHint = this.template
          ? `\n\n【故事模板】类型：${this.template.name}（${this.template.category}）；风格推荐：${this.template.styleRecommendation}；镜头数量建议：${this.template.shotCount.min}~${this.template.shotCount.max}个`
          : '';
        userPrompt = `用户创意：${idea}${directorTemplateHint}`;
      }

      // v12.57.0 商业广告硬锚:健康 Director 也会把「高级感/冷色调/琥珀/铜」等词过度风格化成
      // 「现代古装融合风」(实测冷萃咖啡广告跑成 genre=古装职业 + 汉服宫廷)。商业题材强制当代现实主义,
      // 明令禁古装/年代戏/奇幻 —— 改 userPrompt(非脚本改编时),不动 system 模板,零回归。
      {
        const { isCommercialIdea, commercialDirectorAnchor } = await import('@/lib/end-card');
        if (!this.parsedScript && isCommercialIdea(idea)) {
          userPrompt += commercialDirectorAnchor();
        }
      }

      userPrompt += lockedCastDirective(this.lockedCharacters);   // 导演原来不知道用户锁了谁、叫什么,剧本里的名字对不上
      // 注入用户选定画风到 Director 提示中
      if (this.userSelectedStyle) {
        userPrompt += `\n\n【重要：用户指定画风】用户已选定画风为"${this.userSelectedStyle}"（${this.genre}），你的所有视觉描述、角色设计、场景设计必须严格遵循此画风。styleKeywords 必须包含: ${this.styleKeywords}`;
      }

      // 构建导演 system prompt（传入适配模式参数）
      // v12.322:导演也要知道目标语种。此前只有 Writer 收到语种指令,而**导演产出的
      // 场景描述/故事结构正是 Writer 的素材** —— 素材是中文、却要求 Writer 写英文,
      // 等于让它边翻译边创作,质量与一致性都受损(事后语种守门也因此更常触发)。
      const directorSystemPrompt = getDirectorSystemPrompt(this.parsedScript ? {
        isScriptAdaptation: true,
        parsedCharacterCount: this.parsedScript.stats.characterCount,
        parsedSceneCount: this.parsedScript.stats.sceneCount,
      } : undefined) + buildLanguageDirective(this.targetLanguage()) + this.skillDirectiveBlock;

      // v2.18.4: Director 是 known-heavy call (5 角色 + 8 场景 + 8 shotSpec nested) — 12-19K chars 输出
      // 实测必须给 16384 cap 否则 8192 default 必截断. Writer Pass-2 同理.
      const raw = await this.callLLM(directorSystemPrompt, userPrompt, true, true, { maxTokens: 16384 });
      this.update(AgentRole.DIRECTOR, { progress: 70 });

      try {
        // v2.18.1 修复: 用 robustJsonParse (4 级降级 — markdown fence / 取最外层 {} /
        // 全角引号 / 修复字符串内裸控制字符 / 平衡括号截取). raw JSON.parse 经常因 LLM
        // 在中文长字段里塞裸 \n / 用全角引号 而炸, 落到 fallback Director plan 出占位内容。
        const parsed = robustJsonParse(raw);
        if (!parsed || typeof parsed !== 'object') {
          // v2.18.2: dump raw 到 tmp 文件方便排查 — 不阻塞流程
          try {
            const fs = await import('fs');
            const path = await import('path');
            const tmpFile = path.join('/tmp', `llm-fail-director-${Date.now()}.txt`);
            fs.writeFileSync(tmpFile, raw);
            console.error(`[Director] raw 输出已 dump 到 ${tmpFile} (用 cat 查看完整内容)`);
          } catch { /* swallow */ }
          throw new Error(`robustJsonParse 也无法解析 LLM 输出 (raw=${raw.length} chars, head="${raw.slice(0, 80)}...", tail="${raw.slice(-80)}")`);
        }
        plan = parsed as DirectorPlan;

        // v2.18.6: 角色名兜底 — LLM (尤其 MiniMax-M2) 容易把 name 字段填成 "主角"/"伙伴"
        // /"男主"/"女主"/"反派" 这种角色定位标签, 哪怕 prompt 明确禁止. 这里硬性侦测 +
        // 替换成具体名字, 保证下游 saveAsset / global_assets 能按"真名"去重和复用.
        const GENERIC_NAMES = /^(主角|男主|女主|主人公|男一号|女一号|男二号|女二号|男主角|女主角|伙伴|配角|对手|反派|路人甲|路人乙|男配|女配)$/;
        const FALLBACK_NAMES_MALE = ['李弼', '陈淮安', '裴砚', '沈砺', '萧承', '阿衡', '周隅', '陆昭', '宋彦', '徐衍'];
        const FALLBACK_NAMES_FEMALE = ['苏念之', '林婉', '叶清辞', '阿宁', '柳晚棠', '顾舒', '楚瑶', '白蘅', '安姝', '陶宛宁'];
        const usedNames = new Set<string>();
        if (Array.isArray(plan.characters)) {
          plan.characters = plan.characters.map((char: any, idx: number) => {
            const origName = char?.name?.trim() || '';
            const looksGeneric = !origName || GENERIC_NAMES.test(origName);
            if (looksGeneric) {
              // v12.41 改编模式:绝不套中文化兜底 —— 优先用原剧本解析出的同序角色名,
              // 原剧本也无具体名才保留原值(可能是 role 词),避免把原作人名换皮成中式名。
              if (this.parsedScript) {
                const parsedName = (this.parsedScript.characters?.[idx]?.name || '').trim();
                if (parsedName && !GENERIC_NAMES.test(parsedName)) {
                  usedNames.add(parsedName);
                  return { ...char, name: parsedName, originalRoleLabel: origName };
                }
                return char; // 保留原值,改编模式不强行中文化
              }
              // 原创模式:中文名兜底(原逻辑)
              // 用 visual.age + role 推断性别 → 取对应库一个未用过的名字
              const ageHint = (char?.visual?.age || '').toString();
              const roleHint = (char?.role || origName || '').toString();
              const isFemaleHint = /女|girl|female|姐|妹|娘子/i.test(roleHint + ageHint);
              const pool = isFemaleHint ? FALLBACK_NAMES_FEMALE : FALLBACK_NAMES_MALE;
              let pick = pool.find((n) => !usedNames.has(n)) || `${isFemaleHint ? '阿' : '小'}${idx + 1}`;
              usedNames.add(pick);
              console.warn(`[Director] 角色 #${idx} name="${origName}" 是占位标签 → 自动改名 "${pick}" (role=${roleHint})`);
              return { ...char, name: pick, originalRoleLabel: origName };
            }
            usedNames.add(origName);
            return char;
          });
        }

        // 仅当用户未选定画风时，才使用 LLM 返回的风格
        if (!this.userSelectedStyle) {
          this.styleKeywords = parsed.styleKeywords || '';
          this.genre = parsed.genre || '';
        }

        // ── P3: 输出质量验证 + 自动修正 ──
        const validation = validateDirectorOutput(parsed);
        if (!validation.passed) {
          console.log(`[Director] 输出验证未通过 (${validation.issues.length}个问题)，请求修正...`);
          this.update(AgentRole.DIRECTOR, { currentTask: '检查质量标准，补充不足内容', progress: 80 });
          this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `自检发现${validation.issues.length}处不达标，正在修正...🔧` });

          try {
            const fixRaw = await this.callLLM(
              directorSystemPrompt,
              `你之前的输出存在以下问题：\n${validation.fixInstructions}\n\n原始输出：\n${raw}\n\n请修正以上所有问题，输出完整的修正后JSON。`
            );
            const fixedPlan = robustJsonParse(fixRaw);
            if (!fixedPlan || typeof fixedPlan !== 'object') {
              throw new Error('Director fix-pass JSON 也解析失败');
            }
            plan = fixedPlan as DirectorPlan;
            if (!this.userSelectedStyle) {
              this.styleKeywords = fixedPlan.styleKeywords || this.styleKeywords;
              this.genre = fixedPlan.genre || this.genre;
            }
            console.log('[Director] 修正完成');
            this.qualityLedger.push({ shot: 0, kind: 'director-fix', detail: `${validation.issues.length}问题已修正` }); // v12.111
          } catch {
            console.warn('[Director] 修正失败，使用原始输出');
            this.qualityLedger.push({ shot: 0, kind: 'director-fix', detail: `${validation.issues.length}问题修正失败,沿用首稿` }); // v12.111
          }
        }

        // 存储角色外观映射，供一致性系统使用
        if (plan.characters) {
          for (const char of plan.characters) {
            if (char.appearance) {
              this.characterAppearanceMap[char.name] = char.appearance;
            }
          }
        }
      } catch (e) {
        // v2.12 fix: 旧版静默 fallback 让用户看不出是 LLM 失败。
        // 显式 emit 错误 + 用户友好提示,让用户知道是上游 API 出问题(quota / 网络),
        // 而不是把 idea.slice(0,20) 当角色名包装成"角色设计"。
        const errMsg = e instanceof Error ? e.message : String(e);
        console.error('[Director] LLM call failed, using fallback:', errMsg);
        const isQuota = /quota|insufficient|余额|user quota is not enough|429|insufficient_quota/i.test(errMsg);
        const friendly = isQuota
          ? `⚠️ LLM 余额/quota 不足,无法生成完整剧本。请去 vectorengine 后台充值后重试,或换 OPENAI_API_KEY。当前先按基础模板继续,角色/场景为占位内容。`
          : `⚠️ LLM 调用失败(${errMsg.slice(0, 80)}),按基础模板继续,角色/场景为占位内容。建议检查 OPENAI_API_KEY / OPENAI_BASE_URL 后重试。`;
        this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: friendly });
        plan = this.fallbackDirectorPlan(idea);
      }
    } else {
      await sleep(1500);
      this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: '⚠️ 未配置 OPENAI_API_KEY,使用基础模板生成。请在 .env.local 配置 LLM 后重试。' });
      plan = this.fallbackDirectorPlan(idea);
    }

    // ═══ v2.7: 构建 Character Bible — 跨 shot 一致性档案 ═══
    // 把 Director plan 的 characters 压缩为 CharacterBibleEntry[]，
    // 每次下游 agent 生图/审核时可 renderCharacterBibleBlock 注入 prompt，
    // 保证角色英文 anchor / 配色 / 标志道具 跨 shot 不漂移。
    if (plan.characters?.length) {
      this.characterBible = buildCharacterBible(plan.characters);
      console.log(`[Director] Character Bible 生成: ${this.characterBible.length} 条`);
    }

    // ═══ v12.64.0 商业 plan 确定性净化(锚点的硬保险)═══
    // 锚点(v12.57/58)是软约束,LLM(尤其兜底模型)仍可能违反 → 零 LLM 零延迟兜住关键字段:
    // genre 古装→现代商业;style/styleKeywords 剔古装/3D 渲染词 + 补 photoreal。同步内部状态。
    try {
      const { isCommercialIdea, sanitizeCommercialPlan } = await import('@/lib/end-card');
      if (isCommercialIdea(this.originalIdea || idea)) {
        const fix = sanitizeCommercialPlan(plan as any);
        if (fix.changed) {
          this.genre = plan.genre || this.genre;
          this.styleKeywords = (plan as any).styleKeywords || this.styleKeywords;
          console.warn(`[Director] v12.64 商业 plan 净化: ${fix.fixes.join(' / ')}`);
          this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `🛡️ 商业片风格保险已生效(${fix.fixes.join('、')})` });
        }
      }
    } catch { /* 非阻塞 */ }

    // ═══ v2.7: ShotBench 8 维规格校验(soft warn,不阻塞) ═══
    // 只有当 Director 输出了 shots 数组时才校验(有些 plan 只有 characters+scenes 没有 shots)
    try {
      const specValidation = validateDirectorShotSpecs(plan);
      if (!specValidation.passed && specValidation.issues.length > 0) {
        console.log(`[Director] ShotSpec 校验提示 (${specValidation.issues.length}项):`);
        specValidation.issues.slice(0, 3).forEach((i) => console.log(`  · ${i}`));
      }
    } catch {
      // 静默失败 — plan 结构可能还没到 shots 阶段
    }

    this.update(AgentRole.DIRECTOR, { status: 'completed', progress: 100, output: plan });
    this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `计划定了！${plan.genre}风格，${plan.characters.length}个角色，开拍！🎬` });
    return plan;
  }

  private fallbackDirectorPlan(idea: string): DirectorPlan {
    // v12.47:古装/赛博检测用「古装专属多字词」(见 inferFallbackEra),不能用单字 —— 否则
    // 「修护/清爽/聪明/朝阳」等现代(尤其护肤/电商)常用字会误判成古装,把现代商业片跑偏。
    const { isAncient, isCyber } = inferFallbackEra(idea);
    // 仅当用户未选定画风时，才自动检测
    if (!this.userSelectedStyle) {
      this.genre = isAncient ? '古装历史' : isCyber ? '赛博科幻' : '现代剧情';
      this.styleKeywords = isAncient ? 'cinematic 3D Chinese animation style' : isCyber ? 'cyberpunk neon style' : 'cinematic realistic style';
    }

    // 如果有解析过的剧本数据，使用剧本中的角色和场景（而非写死2个角色+2个场景）
    if (this.parsedScript) {
      // 从类型推断中获取年代背景
      const detectedGenre = this.parsedScript.genreHints[0] || this.genre || '';
      const eraSrc = detectedGenre + this.parsedScript.rawText.slice(0, 500);
      const { isAncient: isAncientScript, isCyber: isCyberScript } = inferFallbackEra(eraSrc);
      const eraPrefix = isAncientScript ? '古装人物，身着传统汉服/古装服饰，' :
                         isCyberScript ? '未来科幻人物，赛博朋克服饰，' : '';
      const eraAppearance = isAncientScript
        ? 'ancient Chinese character, traditional hanfu clothing, historical hairstyle, NO modern clothing NO hoodie NO sneakers NO cap, '
        : isCyberScript
        ? 'cyberpunk futuristic character, high-tech sci-fi outfit, '
        : '';

      const characters = this.parsedScript.characters.map(c => ({
        name: c.name,
        description: `${eraPrefix}${c.descriptionHints.join('；') || `${c.name}，台词${c.dialogueCount}句`}`,
        appearance: `${eraAppearance}${c.descriptionHints.join('; ') || c.name}`,
      }));
      const scenes = this.parsedScript.scenes.slice(0, 15).map((s, i) => {
        // 构建场景描述：以「地点（时间）」为标题 + 核心氛围
        const timeLabel = s.timeOfDay ? `（${s.timeOfDay}）` : '';
        const emotionLabel = s.emotionalArc ? `，氛围：${s.emotionalArc}` : '';
        // 从动作中提取环境描写（过滤掉角色对白/动作，只保留场景氛围描写）
        const envActions = s.actions
          .filter(a => a.length > 6 && !a.match(/^[\u4e00-\u9fa5]{1,4}[：:]/))
          .slice(0, 2);
        const envDesc = envActions.length > 0 ? `。${envActions.join('；')}` : '';
        return {
          id: s.id || `s${i + 1}`,
          description: `${s.location}${timeLabel}${emotionLabel}${envDesc}`,
          location: s.location || `场景${i + 1}`,
        };
      });
      const totalShots = Math.max(4, Math.min(scenes.length, 20));
      console.log(`[Director] Fallback using parsed script: ${characters.length} characters, ${scenes.length} scenes, ${totalShots} shots`);
      return {
        genre: this.parsedScript.genreHints[0] || this.genre,
        style: isAncient ? '3D国创画风' : isCyber ? '赛博霓虹' : '电影写实',
        characters: characters.length > 0 ? characters : [
          { name: '主角', description: `${idea.slice(0, 20)}中的核心人物`, appearance: '' },
        ],
        scenes: scenes.length > 0 ? scenes : [
          { id: 's1', description: '开场远景', location: '主场景' },
        ],
        storyStructure: { acts: 3, totalShots },
      };
    }

    return {
      genre: this.genre,
      style: isAncient ? '3D国创画风' : isCyber ? '赛博霓虹' : '电影写实',
      characters: fallbackCast(idea, this.lockedCharacters),
      scenes: [
        { id: 's1', description: '开场远景', location: '主场景' },
        { id: 's2', description: '冲突场所', location: '关键场所' },
      ],
      storyStructure: { acts: 3, totalShots: 4 },
    };
  }

  // ══════════════════════════════════════
  // v2.20 P0.1: Style Bible Artist — 渲染 1 张全片视觉锚点帧
  // ══════════════════════════════════════
  //
  // 设计动机:
  //   之前每个 shot 独立生成, MJ/Flux 看到的"风格"只有一段文字 + 最近 2 张图.
  //   结果 6 个 shot 看起来像 6 部不同的剧.
  //
  // 解法:
  //   Director plan 拿到后立刻渲染 1 张 canonical "key art" 帧 — 把 styleKeywords
  //   / genre / 主题情绪凝固成视觉锚点. 后续 Character / Scene / Storyboard
  //   每一次 generateImage 都把这张图作为第 1 张 sref, 整片画风 drift 接近 0.
  //
  // 容错:
  //   失败时 this.styleAnchorImageUrl 留空, 老路径 styleKeywords 文本仍生效不 crash.
  async runStyleBibleArtist(plan: DirectorPlan): Promise<string> {
    // 没风格关键词就跳过 — 用户没选 style, Director 也没出, 没必要白烧一次 image 调用
    if (!this.styleKeywords || this.styleKeywords.length < 5) {
      console.log('[StyleBible] no styleKeywords yet, skipping bible frame render');
      return '';
    }

    // v2.20 P0.2: 漫剧/短剧自动默认 9:16 竖屏 (用户没显式 setAspect 时;v12.468 前只看 aspect==='16:9',显式选的也被翻)
    // v12.468:改静态 import —— 原来的 require('@/...') 在 vitest 里解析失败、被 catch 吞掉,测试里这段从没执行过
    if (!this.aspectExplicit && this.aspect === '16:9' && shouldDefaultToVertical(this.genre, this.originalIdea)) {
      console.log('[StyleBible] drama genre detected, defaulting aspect 16:9 → 9:16');
      this.aspect = '9:16';
    }

    this.update(AgentRole.DIRECTOR, { currentTask: '渲染 Style Bible 帧 — 锁定全片视觉锚点', progress: 95 });
    this.emit('agentTalk', {
      role: AgentRole.DIRECTOR,
      text: '🎨 先画一张 Style Bible — 把整片画风钉死, 后续每个镜头都以它为基准',
    });

    const moodHint = [
      (plan as any).hookStrategy,
      (plan as any).emotion,
      (plan as any).synopsis?.slice(0, 60),
      (plan as any)?.theme,
    ].filter(Boolean).join(' · ').slice(0, 100);

    const biblePrompt = buildStyleBiblePrompt({
      styleKeywords: this.styleKeywords,
      genre: this.genre,
      moodHint,
      aspect: this.aspect,
    });

    // 限时 90s — Style Bible 一旦超时就放弃, 不阻塞主流程 (degraded fallback OK);启用 H3 出图时再加 10 分钟(见 imageStageTimeout)
    const BIBLE_TIMEOUT = imageStageTimeout(90_000);
    let imageUrl = '';
    try {
      imageUrl = await Promise.race([
        this.generateImage(biblePrompt, {
          aspectRatio: this.aspect || '16:9',
          label: 'Style Bible Key Art',
        }),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error('Style Bible timeout')), BIBLE_TIMEOUT),
        ),
      ]);
    } catch (e) {
      console.warn(`[StyleBible] render failed: ${e instanceof Error ? e.message : e}, falling back to text-only style`);
      return '';
    }

    // 只接受真图(公网 / 存在本机的)— mock/data: 占位图不能作 sref
    if (!/^(https?:|\/api\/serve-file)/.test(imageUrl || '')) {
      console.warn('[StyleBible] got no real image, treating as fallback');
      return '';
    }

    this.styleAnchorImageUrl = imageUrl;
    console.log(`[StyleBible] anchor frame locked: ${imageUrl.slice(0, 80)}...`);
    this.emit('styleBible', { url: imageUrl, prompt: biblePrompt });
    this.emit('agentTalk', {
      role: AgentRole.DIRECTOR,
      text: '✅ Style Bible 已锁定 — 后续 6 个镜头都会以这张图作 sref 锚定画风',
    });
    return imageUrl;
  }

  // ══════════════════════════════════════
  // 编剧（Claude LLM + 麦基方法论）
  // ══════════════════════════════════════
  async runWriter(plan: DirectorPlan): Promise<Script> {
    // v12.261:实现抽到 services/agents/writer-agent.ts(神类瘦身);行为不变,ctx 即 this。
    return runWriterAgent(this as unknown as WriterAgentCtx, plan);
  }

  private fallbackScript(plan: DirectorPlan): Script {
    // 如果有解析过的剧本，基于原始剧本生成 fallback
    // 将每个场景按对话数量拆分为多个镜头，确保至少4个镜头
    if (this.parsedScript && this.parsedScript.scenes.length > 0) {
      const scenes = this.parsedScript.scenes.slice(0, Math.min(this.parsedScript.scenes.length, 20));
      const shots: any[] = [];
      let shotNum = 1;

      for (const scene of scenes) {
        // 每个场景至少1个镜头，每3句对白额外增加1个镜头
        const dialogueGroups = [];
        const dialogues = scene.dialogues;
        const groupSize = 3;
        for (let j = 0; j < Math.max(1, dialogues.length); j += groupSize) {
          dialogueGroups.push(dialogues.slice(j, j + groupSize));
        }

        for (let g = 0; g < dialogueGroups.length; g++) {
          const group = dialogueGroups[g];
          const actionIdx = Math.min(g, scene.actions.length - 1);
          shots.push({
            shotNumber: shotNum++,
            sceneDescription: `${scene.location}（${scene.timeOfDay}）。${scene.actions[actionIdx >= 0 ? actionIdx : 0] || '场景画面'}`,
            characters: group.length > 0
              ? [...new Set(group.map(d => d.character))]
              : (scene.characters.length > 0 ? scene.characters : [plan.characters[0]?.name || '主角']),
            dialogue: group[0]?.line?.slice(0, dialogueCharLimit(this.targetLanguage())) || '',
            action: scene.actions[actionIdx >= 0 ? actionIdx : 0] || '角色动作',
            emotion: scene.emotionalArc || '平静',
          });
        }
      }

      // 确保至少4个镜头
      while (shots.length < 4 && shots.length > 0) {
        const last = shots[shots.length - 1];
        shots.push({
          ...last,
          shotNumber: shots.length + 1,
          sceneDescription: `${last.sceneDescription}（延续）`,
        });
      }

      return {
        title: `${plan.genre}短片`,
        synopsis: this.parsedScript.plotSummary || `一部基于用户剧本改编的${plan.genre}风格短片。`,
        shots,
      };
    }
    const totalShots = Math.max(4, plan.storyStructure.totalShots);
    return {
      title: `${plan.genre}短片`,
      synopsis: `一部${plan.genre}风格的AI漫剧短片。`,
      shots: Array.from({ length: totalShots }, (_, i) => ({
        shotNumber: i + 1,
        sceneDescription: `${plan.style}风格，镜头${i + 1}`,
        characters: [plan.characters[0]?.name || '主角'],
        dialogue: '', action: '动作', emotion: '情绪',
      })),
    };
  }

  // ══════════════════════════════════════
  // 角色设计师（Midjourney 三视图）
  // ══════════════════════════════════════
  async runCharacterDesigner(characters: Character[]): Promise<CharacterDesignerResult[]> {
    this.update(AgentRole.CHARACTER_DESIGNER, { status: 'working', currentTask: `设计 ${characters.length} 个角色三视图`, progress: 0 });
    this.emit('agentTalk', { role: AgentRole.CHARACTER_DESIGNER, text: '开始画角色三视图，正面侧面背面一个不少~ 🎨' });

    // ═══ v2.11 #3 / v2.13.5: 角色多维特征抽取 ═══
    // 用户痛点: fallbackDirectorPlan 走通用前缀 ("古装人物，身着传统汉服/古装服饰，") 后,
    // 所有角色描述完全一样 → MJ 出图也完全一样, 一致性/辨识度无救。
    // 这里在画图前, 先用 LLM 从原剧本里逆向推理每个角色的 6-8 维特征(性别/年龄/体型/肤色/外观/服饰/性格),
    // 把结果塞进 character.visual, 让 getCharacterVisualPrompt 走结构化分支拼出有差异的 prompt。
    //
    // v2.13.5 修复: 之前只在 parsedScript 路径下抽取(=用户必须手动粘贴完整剧本),
    // 而 idea-input 路径(用户敲一句"唐朝长安城...")下 parsedScript=null, 抽取永远不触发,
    // 所有角色都走通用兜底, 出图全一样。
    // 现在 fallback 到 Writer 产出的 script — 这样 idea-input 路径也能拿到真实剧情做 traits。
    const sourceScriptText = this.parsedScript?.rawText || this.synthesizeWriterScriptText();
    if (sourceScriptText && characters.length > 0) {
      try {
        const { extractCharacterTraits, traitsToVisual, traitsToDescription } = await import('@/lib/character-traits');
        const sourceLabel = this.parsedScript?.rawText ? '原剧本' : 'Writer产出剧本';
        this.emit('agentTalk', {
          role: AgentRole.CHARACTER_DESIGNER,
          text: `先做一遍角色档案(数据源: ${sourceLabel}): 性别/年龄/体型/肤色/服饰/性格逐项抽取... 📋`,
        });
        const traits = await extractCharacterTraits(
          sourceScriptText,
          characters.map((c) => c.name),
          { timeoutMs: 90_000 },
        );
        if (traits && traits.length > 0) {
          let enriched = 0;
          for (const c of characters) {
            const t = traits.find((x) => x.name === c.name);
            if (!t || !t.confident) continue;
            // 已经有结构化 visual (导演路径) 就跳过, 不覆盖更精的源
            if (!(c as any).visual || Object.keys((c as any).visual || {}).length === 0) {
              (c as any).visual = traitsToVisual(t);
            }
            // description / appearance 也用更具体的覆盖回来 (UI 列表展示也跟着差异化)
            const richDesc = traitsToDescription(t);
            if (richDesc.length > (c.description || '').length) {
              c.description = richDesc;
            }
            if (!c.appearance || c.appearance.length < 30) {
              const v = (c as any).visual || {};
              c.appearance = [v.bodyType, v.skinTone, v.hair, v.outfit, v.props]
                .filter((x: any) => typeof x === 'string' && x).join(', ');
            }
            enriched++;
          }
          if (enriched > 0) {
            this.emit('agentTalk', {
              role: AgentRole.CHARACTER_DESIGNER,
              text: `档案完成: ${enriched}/${characters.length} 个角色拿到了结构化特征 ✓`,
            });
          } else {
            this.emit('agentTalk', {
              role: AgentRole.CHARACTER_DESIGNER,
              text: `角色档案 LLM 没拿到足量线索, 走原描述兜底 (这是正常的 — 剧本若没明确写人物长相, 强求会跑偏)`,
            });
          }
        }
      } catch (e) {
        // 档案抽取失败不阻塞主流程, 走原 description 兜底
        console.warn('[CharDesigner] traits extraction failed, falling back:', e);
      }
    }

    const results = [];
    const totalSteps = characters.length;
    // ★ Seedance 风格: 累积已生成的角色图,供后续角色做风格基准
    const generatedCharRefs: string[] = [];
    const designCast = this.cast({ protagonistName: characters[0]?.name, designed: new Map(characters.map((c) => [c.name, ''] as [string, string])) });

    for (let i = 0; i < characters.length; i++) {
      const char = characters[i];
      // 总体进度计算
      const overallProgress = Math.round((i / totalSteps) * 100);
      this.update(AgentRole.CHARACTER_DESIGNER, {
        currentTask: `设计角色：${char.name}（三视图）`,
        progress: overallProgress
      });

      const basePrompt = getCharacterVisualPrompt(char.name, char.description, char.appearance || '', this.styleKeywords, {
        genre: this.genre,
        visual: (char as any).visual,  // 展平 McKee 11 维结构到英文 prompt
      });

      // ★ Seedance 2.0 借鉴: 多机位 turnaround + 显式一致性锚点 + 风格锚点复读
      const enhancedPrompt = enhanceCharacterPromptSeedance(basePrompt, char.name)
        + '. ' + styleAnchorBlock(this.styleKeywords);

      // ★ Seedance 风格: 渐进参考链 — 前一个角色图作为风格基准,保证所有角色画风一致
      // 第 1 个角色无参考; 第 2 个起,用前一个角色图作 --sref (风格基准)
      const priorCharRef = generatedCharRefs[generatedCharRefs.length - 1];
      const baseRefs = buildProgressiveRefs({
        primaryCharRef: priorCharRef,
        maxRefs: 2,
      });
      // v2.20 P0.1: Style Bible 图作首位 sref, 保证所有角色三视图都对齐到全片画风
      // 用户给这个角色传过图 → 定妆图照着它画(原来不看:画出来是另一个人,再从定妆图抽外貌文字写进每一镜,和参考图打架)
      const userImg = userImageFor(char.name, designCast);
      const progressiveRefs = [...(userImg ? [userImg] : []), ...prependStyleAnchor(this.styleAnchorImageUrl, baseRefs)].slice(0, userImg ? 4 : 3);

      // 单角色限时 3 分钟，超时则降级为 mock(启用 H3 出图时再加 10 分钟)
      const CHAR_TIMEOUT = imageStageTimeout(180_000);
      const imageUrl = await Promise.race([
        this.generateImage(userImg ? `${enhancedPrompt}, the exact same character as the reference image, identical appearance, outfit and colors` : enhancedPrompt, {
          aspectRatio: this.aspect || '16:9',
          label: `${char.name} 三视图`,
          ...(userImg ? { cref: userImg, cw: 100 } : {}),
          // v2.20 P0.1: 第 1 张 sref 永远是 Style Bible (如果有) — 锁全片画风;
          // 没有时 fallback 到前序角色图 (老路径)
          sref: progressiveRefs.find((u) => u !== userImg),
          referenceImages: progressiveRefs,
        }),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error(`Char timeout: ${char.name}`)), CHAR_TIMEOUT)
        ),
      ]).catch(err => {
        console.warn(`[CharDesigner] ${char.name} 超时/失败: ${err.message}, 降级 mock`);
        return makePlaceholderImage({ width: 768, height: 768, colors: ['#4c1d95', '#7c3aed'], label: char.name });
      });

      // 一个角色只输出一张三视图
      results.push({ character: char.name, prompt: enhancedPrompt, imageUrl });

      // ★ Seedance 累积: 把刚生成的真实 http 图推入引用链,第 N+1 个角色会引用它做风格基准
      if (imageUrl && !imageUrl.startsWith('data:')) {
        generatedCharRefs.push(imageUrl);
      }

      // 更新总体进度
      const completedProgress = Math.round(((i + 1) / totalSteps) * 100);
      this.update(AgentRole.CHARACTER_DESIGNER, { progress: completedProgress });
    }

    this.update(AgentRole.CHARACTER_DESIGNER, { status: 'completed', progress: 100, output: results });
    // 存储角色图URL，供后续 --cref/--sref 使用
    this.characterImageUrls = results.map(r => r.imageUrl).filter(u => u && !u.startsWith('data:'));

    // P1: 构建角色视觉锚点系统
    this.characterAnchors = extractVisualAnchors(results);
    // v2.9 P0 Cameo: 用户上传的主角脸参考图优先级最高 —— 绝不能被 Character Designer 盖掉
    if (!this.primaryCharacterRefLocked) {
      this.primaryCharacterRef = this.characterImageUrls[0] || '';
    }
    if (this.primaryCharacterRef) {
      const src = this.primaryCharacterRefLocked ? 'user cameo' : 'auto from Character Designer';
      console.log(`[P1-CharConsistency] Primary character ref locked (${src}): ${this.primaryCharacterRef.slice(0, 60)}...`);
      console.log(`[P1-CharConsistency] ${this.characterAnchors.length} character anchors built: ${this.characterAnchors.map(a => `${a.name}[${a.visualTags.join(',')}]`).join('; ')}`);
    }

    this.emit('agentTalk', { role: AgentRole.CHARACTER_DESIGNER, text: `三视图画完了，${results.length}个角色帅到我自己都心动~ ✨\n角色锚点已锁定，后续镜头将严格保持一致性 🔒` });

    // v2.21 P1.2: 异步抽 Character DNA — 不阻塞主流程, 给后续 storyboard 用
    void (async () => {
      try {
        const { extractCharacterDnaBatch } = await import('@/lib/character-dna');
        // 外貌签名从用户传的图抽(有的话),没有才看定妆图;本机存的图也转成视觉模型取得到的形式
        const httpChars = (await Promise.all(results.map(async (r) => {
          const src = userImageFor(r.character, designCast) || (r.imageUrl?.startsWith('data:') ? '' : r.imageUrl);
          return { name: r.character, imageUrl: (await toEngineRef(src)) || '' };
        }))).filter((c) => c.imageUrl);
        if (httpChars.length === 0) return;
        const dnaMap = await extractCharacterDnaBatch(httpChars);
        if (dnaMap.size > 0) {
          for (const [k, v] of dnaMap) this.characterDnaMap.set(k, v); // 合并不替换(与预载共存)
          console.log(`[CharacterDna] extracted DNA for ${dnaMap.size}/${httpChars.length} characters`);
          // v12.2.1 持久化 DNA → project_assets(type='character-dna'),供 rerun/重启预载 + 早镜补注入
          if (this.projectId) {
            try {
              const { upsertAsset } = await import('@/lib/repos/asset-repo');
              const { normalizeCharacterName } = await import('@/lib/character-dna');
              for (const [name, dna] of dnaMap) {
                await upsertAsset({ projectId: this.projectId, type: 'character-dna', name: normalizeCharacterName(name) || name, data: { name, dna } });
              }
            } catch (e) { console.warn('[CharacterDna] persist failed (non-blocking):', e instanceof Error ? e.message : e); }
          }
          // v2.23 P0.3: per-character DNA 透传给 SSE — 让 create-stream 能落 character asset 上,
          // UI 节点可显示 "DNA 8/8 字段" + 缺失维度高亮
          const perCharacter = Array.from(dnaMap.entries()).map(([name, dna]) => {
            const sig = dna.signature;
            const dims: (keyof typeof sig)[] = [
              'eyeShape', 'jawShape', 'noseShape', 'mouthShape',
              'hairStyle', 'hairColor', 'skinTone', 'signatureOutfit',
            ];
            const filled = dims.filter((k) => sig[k] && (sig[k] as string).length > 0);
            const missing = dims.filter((k) => !sig[k] || (sig[k] as string).length === 0);
            return {
              name,
              filledCount: filled.length,
              totalCount: dims.length,
              missing,
              signature: sig,
              promptBlock: dna.promptBlock,
            };
          });
          this.emit('characterDna', { count: dnaMap.size, total: httpChars.length, perCharacter });
          this.emit('agentTalk', {
            role: AgentRole.CHARACTER_DESIGNER,
            text: `🧬 ${dnaMap.size}/${httpChars.length} 个角色抽完 DNA 签名 — 后续每个出场镜头会拼上结构化 anchor, 锁脸更稳`,
          });
        }
      } catch (e) {
        console.warn('[CharacterDna] batch extraction failed (non-blocking):', e instanceof Error ? e.message : e);
      }
    })();

    return results;
  }

  // ══════════════════════════════════════
  // 场景设计师（Midjourney，--sref 保持画风一致）
  // ══════════════════════════════════════
  async runSceneDesigner(scenes: { id: string; description: string; location: string; visual?: unknown }[]): Promise<SceneDesignerResult[]> {
    // ═══ 限制场景数量（防止 15 个场景串行生成导致超长等待）═══
    const MAX_SCENES = 8;
    const trimmedScenes = scenes.length > MAX_SCENES
      ? this.deduplicateScenes(scenes).slice(0, MAX_SCENES)
      : scenes;

    if (trimmedScenes.length < scenes.length) {
      console.log(`[SceneDesigner] 裁剪场景 ${scenes.length} → ${trimmedScenes.length}（去重 + 限制 ${MAX_SCENES}）`);
    }

    this.update(AgentRole.SCENE_DESIGNER, { status: 'working', currentTask: `设计 ${trimmedScenes.length} 个场景`, progress: 0 });
    this.emit('agentTalk', { role: AgentRole.SCENE_DESIGNER, text: `场景概念图开画（${trimmedScenes.length}个），画风和角色保持一致 🏔️` });

    // P1: 使用主角色参考图作为风格基准（--sref），确保画风一致
    const srefUrl = this.primaryCharacterRef || this.characterImageUrls[0] || undefined;

    // ═══ 并发生成场景图（2路并发，大幅加速）═══
    // ★ Seedance 风格进化: 串行链 (1路) 允许"风格传递链" — 场景 N 引用场景 N-1
    //   但并发 2 路才能保证速度, 所以策略: 第 1 批 2 场景并发(无场景间 ref),
    //   后续批次可以拿到前批的产出做参考。暂保留 2 并发,通过 worker 内累积 refs。
    const CONCURRENCY = resolveConcurrency('scene'); // v12.32.0 可调:GEN_CONCURRENCY_SCENE(默认 2)
    const SCENE_TIMEOUT = imageStageTimeout(180_000); // 单个场景 3 分钟超时(启用 H3 出图时再加 10 分钟)
    const results: { sceneId: string; name: string; description: string; imageUrl: string }[] = [];
    let completed = 0;
    // ★ 已完成场景图池 - 后续场景从池中取最近的一张做风格传递
    const completedSceneRefs: string[] = [];

    const generateSingleScene = async (scene: typeof trimmedScenes[0]): Promise<typeof results[0]> => {
      const basePrompt = getSceneVisualPrompt(scene.description, scene.location, this.styleKeywords, (scene as any).visual);

      // ★ Seedance 2.0 借鉴: 多机位预演 + 风格锚点复读
      const enhancedPrompt = enhanceScenePromptSeedance(basePrompt)
        + '. ' + styleAnchorBlock(this.styleKeywords);

      // ★ Seedance 渐进参考链:
      //   styleRef (用户上传) > 主角色图 > 最近场景图 > 次角色图
      //   flux.1-kontext-pro 最多吃 4 张, MJ 只吃 2 张 (--cref + --sref)
      const prevSceneRef = completedSceneRefs[completedSceneRefs.length - 1];
      const baseRefs = buildProgressiveRefs({
        primaryCharRef: srefUrl,
        prevSceneRef,
        secondaryCharRef: this.characterImageUrls[1],
        maxRefs: 4,
      });
      // v9.4.9: 多参「场景/道具」元素 → 场景设计阶段附加参考(场景图最该吃场景参考,优先于次角色)
      for (const u of this.sceneRefImages) if (u && !baseRefs.includes(u)) baseRefs.push(u);
      // v2.20 P0.1: Style Bible 作为首位 sref — 锁全片画风
      const progressiveRefs = prependStyleAnchor(this.styleAnchorImageUrl, baseRefs).slice(0, 4);
      const finalSref = progressiveRefs[0] || srefUrl;

      // 单场景限时：如果超时则返回 mock
      const imageUrl = await Promise.race([
        this.generateImage(enhancedPrompt, {
          aspectRatio: this.aspect || '16:9', label: scene.location,
          sref: finalSref, // v2.20: Style Bible 优先, fallback 到主角色图
          referenceImages: progressiveRefs,
        }),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error(`Scene timeout: ${scene.location}`)), SCENE_TIMEOUT)
        ),
      ]).catch(err => {
        console.warn(`[SceneDesigner] ${scene.location} failed: ${err.message}, using mock`);
        return makePlaceholderImage({ width: 1024, height: 576, colors: ['#1e1b4b', '#7c3aed'], label: scene.location });
      });

      // ★ 把成功产出加入风格传递池 (公网 / 存在本机的真图, 去除 mock SVG)
      if (/^(https?:|\/api\/serve-file)/.test(imageUrl || '')) {
        completedSceneRefs.push(imageUrl);
      }

      completed++;
      this.update(AgentRole.SCENE_DESIGNER, {
        currentTask: `已完成 ${completed}/${trimmedScenes.length} 个场景`,
        progress: Math.round((completed / trimmedScenes.length) * 100),
      });

      return { sceneId: scene.id, name: scene.location, description: scene.description, imageUrl };
    };

    // Worker-based 并发调度器
    const orderedResults: (typeof results[0] | null)[] = new Array(trimmedScenes.length).fill(null);
    const indexedQueue = trimmedScenes.map((scene, idx) => ({ scene, idx }));
    const workers: Promise<void>[] = [];

    for (let w = 0; w < Math.min(CONCURRENCY, indexedQueue.length); w++) {
      workers.push((async () => {
        while (indexedQueue.length > 0) {
          const item = indexedQueue.shift();
          if (!item) break;
          const result = await generateSingleScene(item.scene);
          orderedResults[item.idx] = result;
        }
      })());
    }

    await Promise.all(workers);

    const finalResults = orderedResults.filter((r): r is typeof results[0] => r !== null);

    this.update(AgentRole.SCENE_DESIGNER, { status: 'completed', progress: 100, output: finalResults });
    this.emit('agentTalk', { role: AgentRole.SCENE_DESIGNER, text: `${finalResults.length}个场景画好了，氛围感拉满！🌄` });
    return finalResults;
  }

  /** 去重：合并相同/相似 location 的场景 */
  private deduplicateScenes(scenes: { id: string; description: string; location: string; visual?: any }[]): typeof scenes {
    const seen = new Map<string, typeof scenes[0]>();
    for (const scene of scenes) {
      // 提取核心场景名（去掉时间/氛围后缀）
      const coreLocation = scene.location.replace(/[（(].*?[）)]/, '').trim();
      if (!seen.has(coreLocation)) {
        seen.set(coreLocation, scene);
      }
    }
    return Array.from(seen.values());
  }

  // ══════════════════════════════════════
  // 分镜师 第1阶段：纯文本分镜规划（不生成图片）
  // ══════════════════════════════════════
  async runStoryboardArtist(script: Script, characters: any[], scenes?: any[]): Promise<Storyboard[]> {
    const shots = script.shots || [];
    this.update(AgentRole.STORYBOARD, { status: 'working', currentTask: `规划 ${shots.length} 个分镜描述`, progress: 0 });
    this.emit('agentTalk', { role: AgentRole.STORYBOARD, text: `先规划每个分镜的详细视觉描述，稍后统一渲染确保一致性~ 📝` });

    let storyboardPlans: any[] = [];

    if (API_CONFIG.openai.apiKey) {
      this.update(AgentRole.STORYBOARD, { progress: 20 });

      // 构建角色外观描述（让分镜师了解角色长什么样）
      const charDescBlock = characters.map(c => {
        const name = c.character || c.name;
        const appearance = this.characterAppearanceMap[name] || c.description || '';
        const anchors = this.characterAnchors.find(a => a.name === name);
        const tags = anchors ? ` [视觉锚点: ${anchors.visualTags.join(', ')}]` : '';
        return `  - ${name}: ${appearance}${tags}`;
      }).join('\n');

      // 构建场景视觉描述
      const sceneDescBlock = (scenes || []).map(s =>
        `  - ${s.name || s.location}: ${s.description || ''}`
      ).join('\n');

      const context = `剧本标题：${script.title}
剧本简介：${script.synopsis}
风格关键词：${this.styleKeywords}
类型：${this.genre}

【角色外观详情】（分镜中必须体现角色的辨识性特征）
${charDescBlock}

【场景视觉详情】
${sceneDescBlock}

【镜头列表】（共${shots.length}个镜头）
${shots.map((s, i) => {
  const shotNum = s.shotNumber || i + 1;
  const charNames = s.characters?.join('、') || '';
  return `镜头${shotNum}: ${s.sceneDescription}${s.dialogue ? ` [台词: "${s.dialogue}"]` : ''} [情绪: ${s.emotion || ''}] [动作: ${s.action || ''}]${charNames ? ` [角色: ${charNames}]` : ''}`;
}).join('\n')}`;

      const raw = await this.callLLM(getStoryboardPlannerPrompt(), context);
      this.update(AgentRole.STORYBOARD, { progress: 70 });

      try {
        // v2.18.1: robustJsonParse + 数组兜底 — Storyboard LLM 偶尔返裸数组(无外层 {}),
        // robustJsonParse 默认只接对象 → 这里手工补一层数组解析
        let parsed: any = robustJsonParse(raw);
        if (!parsed) {
          // 数组兜底: LLM 可能直出 [{...}, {...}], robustJsonParse 不接受顶层 array
          try {
            const m = raw.match(/\[[\s\S]*\]/);
            if (m) parsed = JSON.parse(m[0]);
          } catch { /* swallow */ }
        }
        if (!parsed) throw new Error('robustJsonParse + array fallback 都失败');
        // 兼容 LLM 可能输出 cameraWork 或 cameraAngle 两种字段名
        storyboardPlans = (Array.isArray(parsed) ? parsed : [parsed]).map((p: any) => ({
          ...p,
          cameraAngle: p.cameraAngle || p.cameraWork || '',
        }));
      } catch {
        console.error('[Storyboard] JSON parse failed, using fallback plans');
        storyboardPlans = [];
      }
    }

    // Fallback: LLM 没返回/解析失败/部分截断,用专业分镜规则引擎生成描述。
    // v12.167:此前只有**全空**才兜底 —— plans JSON 截断被救回只剩前缀(如 1/4)时会静默
    // 只渲 1 镜(live 实测成片 4.4s/预期 26s)。改为「缺多少补多少」,任何缺口都规则补齐。
    const buildRulePlans = () => shots.map((shot, i) => {
        const totalShots = shots.length;
        const position = i / Math.max(1, totalShots - 1); // 0→1 归一化位置

        // 专业景别递进：开场远景 → 中景叙事 → 紧张段近景 → 高潮特写 → 余韵远景
        let cameraAngle: string;
        let lighting: string;
        let composition: string;
        let shotDuration: number;

        if (i === 0) {
          // 开场：大远景或全景，建立世界观
          cameraAngle = 'Extreme Wide Shot, slight crane down, establishing shot';
          lighting = 'Natural ambient light, atmospheric haze, volumetric';
          composition = 'Wide composition, subject small in frame, negative space emphasizing scale';
          shotDuration = 10;
        } else if (i === totalShots - 1) {
          // 结尾：远景拉远，余韵留白
          cameraAngle = 'Wide Shot, slow dolly out / crane up, farewell framing';
          lighting = 'Golden hour backlighting, warm rim light, silhouette tendency';
          composition = 'Subject receding into distance, leading lines, vast negative space';
          shotDuration = 12;
        } else if (position > 0.6 && position < 0.85) {
          // 高潮段落：近景→特写，最高张力
          cameraAngle = 'Close-Up, low angle, slow push in to Extreme Close-Up';
          lighting = 'Low-key dramatic lighting, Rembrandt, strong contrast';
          composition = 'Face fills 2/3 frame, tight crop, shallow depth of field';
          shotDuration = 4;
        } else if (position > 0.35 && position <= 0.6) {
          // 紧张升级：中近景，景别收紧
          cameraAngle = 'Medium Close-Up, eye level, slight handheld movement';
          lighting = 'Split warm/cold lighting, tension building';
          composition = 'Rule of thirds, character slightly off-center, foreground element';
          shotDuration = 6;
        } else {
          // 正常叙事：中景
          cameraAngle = 'Medium Shot, eye level, steady tracking';
          lighting = 'Natural light with subtle fill';
          composition = 'Standard rule of thirds, balanced framing';
          shotDuration = 7;
        }

        const emotion = shot.emotion || '平静';
        // 根据情绪调整光影
        if (emotion.match(/紧张|恐惧|危机|恐怖/)) {
          lighting = 'Low-key lighting, under lighting, deep shadows, cold blue tones';
        } else if (emotion.match(/温暖|希望|幸福|释然/)) {
          lighting = 'Golden hour, warm high-key lighting, soft diffusion';
        } else if (emotion.match(/悲伤|孤独|绝望/)) {
          lighting = 'Desaturated, overcast diffuse light, cold grey tones, silhouette';
        }

        return {
          shotNumber: shot.shotNumber || i + 1,
          visualDescription: `${shot.sceneDescription}。${shot.action || ''}。角色表情传达${emotion}。`,
          cameraAngle,
          composition,
          lighting,
          colorTone: '根据情绪自动调色',
          characterAction: shot.action || '站立',
          shotDuration,
          tensionLevel: Math.round(position <= 0.3 ? 3 + position * 10 : position <= 0.7 ? 5 + position * 5 : 10 - (position - 0.7) * 20),
          transitionNote: i === 0 ? '开场淡入' : i === totalShots - 1 ? '淡出黑场' : '匹配切',
        };
      });

    // v12.167:任何缺口(全空或部分截断)都用规则引擎补齐缺失镜
    if (storyboardPlans.length < shots.length) {
      const have = new Set(storyboardPlans.map((p: any) => p.shotNumber));
      const added = buildRulePlans().filter((p: any) => !have.has(p.shotNumber));
      if (storyboardPlans.length > 0 && added.length > 0) {
        console.warn(`[Storyboard] plans 截断 ${storyboardPlans.length}/${shots.length},规则引擎补齐镜:`, added.map((p: any) => p.shotNumber).join(','));
        this.emit('agentTalk', { role: AgentRole.STORYBOARD, text: `⚠️ 分镜规划输出被截断(${storyboardPlans.length}/${shots.length}),缺失镜已按专业规则引擎补齐` });
      }
      storyboardPlans = [...storyboardPlans, ...added].sort((a: any, b: any) => (a.shotNumber ?? 0) - (b.shotNumber ?? 0));
    }

    // 输出纯文本分镜（imageUrl 暂时留空，后续渲染阶段填充）
    const storyboards: Storyboard[] = storyboardPlans.map((plan: any) => ({
      shotNumber: plan.shotNumber,
      imageUrl: '', // 暂无图片，等待统一渲染
      prompt: plan.visualDescription,
      // 附加规划数据供渲染阶段使用
      planData: {
        cameraAngle: plan.cameraAngle || plan.cameraWork || '',
        composition: plan.composition,
        lighting: plan.lighting,
        colorTone: plan.colorTone,
        characterAction: plan.characterAction,
        shotDuration: plan.shotDuration,
        tensionLevel: plan.tensionLevel,
        transitionNote: plan.transitionNote,
      },
    }));

    this.update(AgentRole.STORYBOARD, { status: 'completed', progress: 100, output: storyboards });
    // 计算张力曲线摘要
    const tensionValues = storyboards.map((sb: any) => sb.planData?.tensionLevel || 5);
    const maxTension = Math.max(...tensionValues);
    const avgTension = Math.round(tensionValues.reduce((a: number, b: number) => a + b, 0) / tensionValues.length);

    this.emit('agentTalk', {
      role: AgentRole.STORYBOARD,
      text: `${storyboards.length}个分镜描述规划完成！张力曲线: 平均${avgTension}/10, 峰值${maxTension}/10 🎬\n景别递进+镜头语言已注入, 接下来统一渲染确保一致性 📐`
    });

    // 通过 SSE 发送分镜描述供前端展示
    for (const sb of storyboards) {
      this.emit('storyboardPlan', {
        shotNumber: sb.shotNumber,
        description: sb.prompt,
        planData: (sb as any).planData,
      });
    }

    return storyboards;
  }

  // ══════════════════════════════════════
  // 分镜渲染 第2阶段：统一渲染分镜图（角色/场景/画风一致性）
  // ══════════════════════════════════════
  async runStoryboardRenderer(
    storyboards: Storyboard[],
    script: Script,
    characters: any[],
    scenes?: any[]
  ): Promise<Storyboard[]> {
    this.update(AgentRole.STORYBOARD, { status: 'working', currentTask: `统一渲染 ${storyboards.length} 个分镜图`, progress: 0 });
    this.emit('agentTalk', { role: AgentRole.STORYBOARD, text: `开始统一渲染分镜图，严格保持角色和画风一致性！🎨` });

    // 构建角色名→图片URL映射
    const castInFilm = this.cast({ protagonistName: characters[0]?.character || characters[0]?.name, designed: designedOf(characters) });
    const charUrlMap = new Map([...castInFilm.designed!].filter(([, url]) => url));

    // 构建场景名→图片URL映射
    const sceneUrlMap = new Map<string, string>();
    if (scenes) {
      for (const s of scenes) {
        if (s.imageUrl && !s.imageUrl.startsWith('data:')) {
          sceneUrlMap.set(s.name, s.imageUrl);
        }
      }
    }

    // v2.11 #5: 场景锚点注册表 — 把每个场景概念图按 location/name + description 双 key 登记进去,
    // 后续每个 shot 通过 location 字段精确查锚点 (而不是脆弱的 sceneDesc.includes 模糊匹配),
    // 同 location 多个 shot 一定拿同一张 sref 复用, 风格不漂移。
    const { SceneAnchorRegistry, pickConsistencyRefs } = await import('@/lib/consistency-policy');
    const sceneAnchors = new SceneAnchorRegistry();
    // v12.2.1 先从 DB 预载持久化的一致性记忆(DNA + 场景锚),rerun/重启复用,早镜不漏注入
    await this.preloadCharacterDnaFromDb();
    if (this.projectId) {
      try {
        const { listAssetsByType } = await import('@/lib/repos/asset-repo');
        const rows = await listAssetsByType(this.projectId, 'scene-anchor');
        for (const r of rows) {
          const data = typeof (r as any).data === 'string' ? JSON.parse((r as any).data) : (r as any).data;
          if (data?.entries) sceneAnchors.seed(data.entries);
        }
        if (sceneAnchors.size() > 0) console.log(`[SceneAnchor] seeded ${sceneAnchors.size()} anchors from prior run`);
      } catch { /* 无锚或解析失败 → 忽略,本次重新登记 */ }
    }
    if (scenes) {
      for (const s of scenes) {
        if (!s.imageUrl || s.imageUrl.startsWith('data:')) continue;
        sceneAnchors.register(s.name || s.location || '', { url: s.imageUrl, description: s.description });
        // 同一图也按 location 再登一次, 方便不同写法都能查到
        if (s.location && s.location !== s.name) {
          sceneAnchors.register(s.location, { url: s.imageUrl, description: s.description });
        }
      }
    }
    // v12.2.1 持久化场景锚 → project_assets(type='scene-anchor'),供 rerun/重启 seed
    if (this.projectId && sceneAnchors.size() > 0) {
      try {
        const { upsertAsset } = await import('@/lib/repos/asset-repo');
        await upsertAsset({ projectId: this.projectId, type: 'scene-anchor', name: 'scene-anchors', data: { entries: sceneAnchors.toEntries() } });
      } catch (e) { console.warn('[SceneAnchor] persist failed (non-blocking):', e instanceof Error ? e.message : e); }
    }

    // ═══ 并发渲染分镜图（可调并发 + 每张3分钟超时）═══
    const CONCURRENCY = resolveConcurrency('storyboard'); // v12.32.0 可调:GEN_CONCURRENCY_STORYBOARD(默认 2)
    const SB_TIMEOUT = imageStageTimeout(180_000); // 3 分钟(启用 H3 出图时再加 10 分钟)
    const orderedResults: (Storyboard | null)[] = new Array(storyboards.length).fill(null);
    let completedCount = 0;

    const renderSingleShot = async (sb: Storyboard, i: number): Promise<Storyboard> => {
      const shot = script.shots?.find(s => s.shotNumber === sb.shotNumber) || script.shots?.[i];
      const planData = (sb as any).planData || {};

      this.update(AgentRole.STORYBOARD, {
        currentTask: `渲染第 ${sb.shotNumber} 镜（角色一致性 + 画风一致性）`,
        progress: Math.round((completedCount / storyboards.length) * 100),
      });

      // v2.19 P0.2: 第 1 镜如果有试拍图,直接用,跳过 generateImage 调用。
      // 这张图被用户主动接受过, 是 "ground truth" 第一帧, 后续 sref 链自然以它为起点。
      if (i === 0 && this.previewSeedImage) {
        const seedUrl = this.previewSeedImage;
        this.renderedStoryboardUrls.push(seedUrl);
        completedCount++;
        this.update(AgentRole.STORYBOARD, {
          progress: Math.round((completedCount / storyboards.length) * 100),
        });
        this.emit('agentTalk', {
          role: AgentRole.STORYBOARD,
          text: `📸 第 1 镜复用试拍图, 跳过 MJ 出图 (省 ≈30s + 1 次调用), 后续镜头将以它为风格基准`,
        });
        console.log(`[Renderer] Shot ${sb.shotNumber} reused preview seed: ${seedUrl.slice(0, 60)}...`);
        return { shotNumber: sb.shotNumber, imageUrl: seedUrl, prompt: sb.prompt };
      }

      // v2.11 #5: 用集中的一致性策略选取 cref/sref/cw —— 锁脸 → cw 125 / 主角 100 / 配角 80
      const shotCharacters = shot?.characters || [];
      const sceneDesc = shot?.sceneDescription || sb.prompt;
      const isProtagonistShot = shotCharacters.length > 0 && (
        shotCharacters[0] === characters[0]?.character ||
        shotCharacters[0] === characters[0]?.name
      );
      const refsPick = pickConsistencyRefs({
        primaryCharacterRef: this.primaryCharacterRef,
        primaryCharacterRefLocked: this.primaryCharacterRefLocked,
        charUrlMap,
        sceneAnchors,
        shotCharacterNames: shotCharacters,
        shotLocation: (shot as any)?.location,
        shotSceneDescription: sceneDesc,
        fallbackSceneRef: scenes && scenes[0]?.imageUrl && !scenes[0].imageUrl.startsWith('data:') ? scenes[0].imageUrl : undefined,
        isProtagonistShot,
        primaryAbsent: primaryAbsentFromShot(shotCharacters, castInFilm), knownNames: [...castInFilm.designed!.keys()],
        // v2.12 Phase 2: per-shot 角色路由 — pickConsistencyRefs 会按 shot.characters
        // 匹配 lockedCharacters[].name,命中就用该角色独立的 imageUrl 与 cw
        lockedCharacters: this.lockedCharacters,
      });
      const crefUrl = refsPick.cref, crefAlt = designedSheetFor(crefUrl, shotCharacters, castInFilm);
      const srefUrl = refsPick.sref;
      const matched = refsPick.reason.matchedLockedName ? ` matched=${refsPick.reason.matchedLockedName}` : '';
      console.log(`[Renderer] Shot ${sb.shotNumber} consistency policy: cref=${refsPick.reason.crefSource}${matched} sref=${refsPick.reason.srefSource} cw=${refsPick.cw}(${refsPick.reason.cwTier})${refsPick.extraCrefs?.length ? ` +${refsPick.extraCrefs.length} extra cref(s)` : ''}`);

      // 使用统一渲染提示词
      let renderPrompt = getUnifiedStoryboardRenderPrompt(
        sb.prompt,
        planData.cameraAngle || 'Medium Shot, eye level',
        planData.lighting || 'Natural ambient lighting',
        planData.colorTone || 'neutral tones',
        this.styleKeywords,
        shotCharacters,
        Object.keys(this.characterAppearanceMap).length > 0 ? this.characterAppearanceMap : undefined,
        planData.colorPalette || undefined
      );

      if (planData.composition) {
        renderPrompt = `${renderPrompt}, composition: ${planData.composition}`;
      }
      if (planData.characterAction) {
        renderPrompt = `${renderPrompt}, character action: ${planData.characterAction}`;
      }

      // v10.6.0 竖屏优先:9:16 注入竖构图模板(单主体居中/头部留白/底部 20% 留字幕区);
      // 画幅参数只决定"图多大",构图思维要靠 prompt —— 其他画幅零注入(横屏零回归)。
      renderPrompt = withVerticalHints(renderPrompt, this.aspect);

      // P1: 注入角色视觉锚点
      const anchorPrompt = buildCharacterAnchorPrompt(this.characterAnchors, shotCharacters);
      if (anchorPrompt) {
        renderPrompt = `${renderPrompt}. ${anchorPrompt}`;
      }

      // v2.12 Sprint A.2: 把命中 lockedCharacter 的 6 维档案合进 prompt,
      // 让 MJ/Minimax 看到的不光是参考图,还有自然语言描述,提升角色辨识度。
      if (refsPick.reason.matchedLockedName) {
        const matched = this.lockedCharacters.find(c => c.name === refsPick.reason.matchedLockedName);
        const matchedTraits = matched?.traits as { confident?: boolean } | undefined;
        if (matched && matchedTraits && matchedTraits.confident) {
          try {
            const { traitsToDescription } = await import('@/lib/character-traits');
            const desc = traitsToDescription(matched.traits as any);
            if (desc) renderPrompt = `${renderPrompt}, ${matched.name}: ${desc}`;
          } catch { /* 模块加载失败也不阻塞,traits 只是增强项 */ }
        }
      }

      // P1: 主角色参考图回退已在 pickConsistencyRefs 里完成 (crefSource=first-character),
      // 不再在这里重复; 见 lib/consistency-policy.ts 的优先级实现。

      if (crefUrl) {
        renderPrompt = `${renderPrompt}, consistent character design, same character as reference, identical facial features and outfit`;
      }
      if (srefUrl) {
        renderPrompt = `${renderPrompt}, consistent scene style, same environment as reference`;
      }

      // v2.21 P1.2: 注入 Character DNA — 给本镜出场的角色拼上结构化签名 (eyes/jaw/hair/...)
      // 让模型同时收到"参考图 + 自然语言锚点", 双层锁脸
      if (this.characterDnaMap.size > 0) {
        try {
          const { injectDnaIntoPrompt } = await import('@/lib/character-dna');
          renderPrompt = injectDnaIntoPrompt(renderPrompt, shotCharacters, this.characterDnaMap);
        } catch { /* 加载失败不阻塞 */ }
      }

      renderPrompt = optimizeMidjourneyPrompt(await (await import('@/lib/project-format-store')).withColorSpace(this.projectId, renderPrompt)); // v12.466 项目色彩空间(下面三种重出在这句上追加,一并带上)

      // P4: 渐进式一致性链（并发安全 — 读取当前已完成的分镜图）
      // v2.20 P0.1: Style Bible 永远作首位 sref — 锁全片画风, 不被后续镜头覆盖.
      // Refs 优先级 (从前到后):
      //   styleAnchor (全片 look bible) > crefUrl (主角) > extra cref (配角)
      //   > srefUrl (场景) > 最近 2 张已渲染分镜
      const progressiveRefs: string[] = [];
      if (crefUrl) progressiveRefs.push(crefUrl);
      // v2.12 Phase 2: 同一镜头里其他匹配上的 lockedCharacters 的脸图也塞 referenceImages,
      // 让 MJ/Minimax 同时看到 A 和 B 的脸,避免多角色同框时把 B 也画成 A
      if (refsPick.extraCrefs?.length) {
        for (const u of refsPick.extraCrefs) if (u && !progressiveRefs.includes(u)) progressiveRefs.push(u);
      }
      if (srefUrl) progressiveRefs.push(srefUrl);
      // v9.4.6: 多参「场景/道具」元素作低优先构图附加参考(排在 cref/sref 之后, 只填 4 张上限的剩余 slot)
      for (const u of this.sceneRefImages) if (u && !progressiveRefs.includes(u)) progressiveRefs.push(u);
      const recentRendered = this.renderedStoryboardUrls.slice(-2);
      for (const url of recentRendered) {
        if (!progressiveRefs.includes(url)) {
          progressiveRefs.push(url);
        }
      }
      // v2.20 P0.1: Style Bible 插入首位, 取代 srefUrl 作 --sref 通道 (画风优先于场景)
      const refsWithBible = prependStyleAnchor(this.styleAnchorImageUrl, progressiveRefs);
      // 画风图优先;但它存在本机、而场景图是公网的 → 用场景图:MJ 只收得到公网的那张,别的引擎从参考图列表里照样拿得到画风图
      const anchor = this.styleAnchorImageUrl.startsWith('data:') ? '' : this.styleAnchorImageUrl;
      const finalSref = [anchor, srefUrl].find((u) => u?.startsWith('http')) || anchor || srefUrl;

      console.log(`[P4-Chain] Shot ${sb.shotNumber}: ${refsWithBible.length} reference images (styleBible=${!!this.styleAnchorImageUrl}, cref=${!!crefUrl}, sref=${!!srefUrl}, chain=${recentRendered.length})`);

      // v12.143(全片草图锁,默认关):先出该镜粗线稿构图草图 → 作首要构图参考渲染分镜。
      // 失败不阻塞(退回常规渲染);草图经 emit 落 storyboard-sketch 资产(面板展示/复用)。
      let sketchUrlForShot: string | undefined;
      if (this.sketchLockAll) {
        try {
          const { buildSketchGenPrompt } = await import('@/lib/storyboard-sketch');
          const sketchPrompt = buildSketchGenPrompt(sb.prompt || '', {
            shotSize: (sb as any).shotSize, movement: (sb as any).cameraMovement,
          });
          const su = await this.generateImage(sketchPrompt, { aspectRatio: this.aspect || '16:9', label: `Shot ${sb.shotNumber} 草图` });
          if (su && su.startsWith('http')) {
            sketchUrlForShot = su;
            this.emit('storyboardSketch', { shotNumber: sb.shotNumber, sketchUrl: su });
            this.emit('agentTalk', { role: AgentRole.STORYBOARD, text: `📐 第 ${sb.shotNumber} 镜构图草图就绪,按草图锁构图渲染` });
          }
        } catch (e) { console.warn(`[SketchLockAll] shot ${sb.shotNumber} 草图失败(退回常规渲染):`, e instanceof Error ? e.message.slice(0, 60) : e); }
      }

      // 单张分镜限时见 SB_TIMEOUT; cw 由 policy 决定 (锁脸 125, 主角 100, 配角 80)
      const imageUrl = await Promise.race([
        this.generateImage(renderPrompt, {
          aspectRatio: this.aspect || '16:9',
          label: `Shot ${sb.shotNumber}`,
          cref: crefUrl, crefAlt,
          cw: this.userPrimaryCw ?? refsPick.cw, // v9.4.9: 多参角色元素 cw 覆盖(仅多参路径设)
          sref: finalSref,
          referenceImages: refsWithBible.length > 0 ? refsWithBible : undefined,
          sketchUrl: sketchUrlForShot, sketchLock: !!sketchUrlForShot, // v12.143 草图锁构图
          sketchMeta: { shotSize: (sb as any).shotSize, movement: (sb as any).cameraMovement },
        }),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error(`Storyboard timeout: Shot ${sb.shotNumber}`)), SB_TIMEOUT)
        ),
      ]).catch(err => {
        console.warn(`[Renderer] Shot ${sb.shotNumber} failed: ${err.message}, using mock`);
        return makePlaceholderImage({ width: 1344, height: 768, colors: ['#1e1b4b', '#7c3aed'], label: `Shot ${sb.shotNumber}` });
      });

      // ── v2.12 Sprint A.1 · Cameo Vision Auto-Retry (< 75 触发重生) ───────
      // 真实 mj/dalle 生成的 http 图才走 retry; mock svg / data: URI 跳过 (省 vision token)
      let finalImageUrl = imageUrl;
      let cameoOutcome: Awaited<ReturnType<typeof import('@/services/cameo-retry').evaluateAndRetry>> | null = null;
      const isRealRender = imageUrl && !imageUrl.startsWith('data:') && !imageUrl.startsWith('<svg');
      if (isRealRender && crefUrl) {
        try {
          const { evaluateAndRetry } = await import('@/services/cameo-retry');
          // 取同角色最近 2 张已成功的分镜图作为额外 sref —— 强化一致性链
          const sameCharRecent = this.renderedStoryboardUrls.slice(-2).filter((u) => u !== imageUrl);
          // v2.12 Phase 3: 多角色独立评分 — 把 refsPick.extraCrefs 配上 lockedCharacters 名字
          // 喂给 evaluateAndRetry, 每个角色独立 vision scoring, 综合分数取 min(防"主角好,配角崩")
          const additionalRefs: Array<{ url: string; name?: string }> = (refsPick.extraCrefs || [])
            .map(url => {
              const lc = this.lockedCharacters.find(c => c.imageUrl === url);
              return lc ? { url, name: lc.name } : { url };
            });
          cameoOutcome = await evaluateAndRetry({
            shotImageUrl: imageUrl,
            referenceImageUrl: crefUrl,
            characterName: refsPick.reason.matchedLockedName || shotCharacters[0],
            originalCw: refsPick.cw,
            sameCharacterRecentShots: sameCharRecent,
            shotNumber: sb.shotNumber,
            additionalReferences: additionalRefs.length > 0 ? additionalRefs : undefined,
            regenerate: async (boostedCw, extraRefs) => {
              const reinforcedPrompt = `${renderPrompt}, IDENTICAL face structure to reference, same character identity, ${shotCharacters[0] || 'same protagonist'}`;
              // v2.20 P0.1: cameo-retry 也带上 Style Bible 锚点
              const reinforcedRefs = prependStyleAnchor(
                this.styleAnchorImageUrl,
                [...progressiveRefs, ...extraRefs].filter((u, idx, arr) => u && arr.indexOf(u) === idx),
              );
              return await this.generateImage(reinforcedPrompt, {
                aspectRatio: this.aspect || '16:9',
                label: `Shot ${sb.shotNumber} (cameo-retry cw${boostedCw})`,
                cref: crefUrl, crefAlt,
                cw: boostedCw,
                sref: finalSref,
                referenceImages: reinforcedRefs.length > 0 ? reinforcedRefs : undefined,
              });
            },
          });
          finalImageUrl = cameoOutcome.finalImageUrl;
          if (cameoOutcome.retried) {
            this.qualityLedger.push({ shot: sb.shotNumber ?? 0, kind: 'cameo-retry', detail: `${cameoOutcome.firstScore ?? '?'}→${cameoOutcome.finalScore ?? '?'}` }); // v12.66
            this.emit('agentTalk', {
              role: AgentRole.STORYBOARD,
              text: cameoOutcome.finalScore != null
                ? `🎯 第 ${sb.shotNumber} 镜一致性自动重生: ${cameoOutcome.firstScore} → ${cameoOutcome.finalScore} (cw ${refsPick.cw}→${cameoOutcome.finalCw})`
                : `🎯 第 ${sb.shotNumber} 镜一致性自动重生 (cw ${refsPick.cw}→${cameoOutcome.finalCw})`,
            });
          }
        } catch (e) {
          // retry 模块自身崩了 (vision 网络问题等), 不影响主流程, 用原图
          console.warn(`[Renderer] cameo-retry shot ${sb.shotNumber} threw, fallback to original:`, e instanceof Error ? e.message : e);
        }
      }

      // ── v12.60.0 P0-1 · 逐镜风格质量门禁(仿真人度 + 烤字 + 画质崩坏)──────────
      // cameo 验脸、styleAudit 验画风,本门禁验「仿真人 vs 3D塑料 / 有无烤入乱码文字 / 脸手崩坏」。
      // 只对商业仿真人片 + 真图跑;不达标重生 1 次(图是杠杆,视频继承);vision 挂了放行不阻塞。
      try {
        const { isCommercialIdea } = await import('@/lib/end-card');
        const isRealImg = finalImageUrl && finalImageUrl.startsWith('http');
        const { resolveGateConfig, evaluateShotStyle } = await import('@/lib/shot-quality-gate');
        const gateCfg = resolveGateConfig(); // v12.75 env 可调阈值/开关
        if (isRealImg && gateCfg.enabled && isCommercialIdea(this.originalIdea || '')) {
          const gate = await evaluateShotStyle({
            imageUrl: finalImageUrl,
            gateOpts: { requirePhotoreal: true, photorealMin: gateCfg.photorealMin, qualityMin: gateCfg.qualityMin },
            maxRetries: gateCfg.maxRetries,
            regenerate: async (attempt, fixHint) => {
              const fixedPrompt = `${renderPrompt}. ${fixHint}`;
              return await this.generateImage(fixedPrompt, {
                aspectRatio: this.aspect || '16:9',
                label: `Shot ${sb.shotNumber} (quality-gate #${attempt})`,
                cref: crefUrl || undefined, crefAlt,
                cw: refsPick.cw,
                sref: finalSref,
                referenceImages: progressiveRefs.length > 0 ? progressiveRefs : undefined,
              });
            },
          });
          if (gate.retried && gate.finalUrl) {
            finalImageUrl = gate.finalUrl;
            this.qualityLedger.push({ shot: sb.shotNumber ?? 0, kind: 'shot-gate', detail: gate.reasons.join('/') }); // v12.66
            this.emit('agentTalk', {
              role: AgentRole.STORYBOARD,
              text: `🔎 第 ${sb.shotNumber} 镜质量门禁重生(${gate.reasons.join('/')})→ photoreal ${gate.firstScore?.photoreal ?? '?'}→${gate.finalScore?.photoreal ?? '?'}`,
            });
          }
        }
      } catch (e) {
        console.warn(`[ShotGate] shot ${sb.shotNumber} non-blocking:`, e instanceof Error ? e.message : e);
      }

      // ── v2.23 P0.1 · Style Bible Vision Audit (画风一致性) ────────────────
      // 跟 cameo-retry 平级: cameo 验"脸像不像", styleAudit 验"画风对得上 bible 吗"
      // 只在有 styleAnchorImageUrl + 真图时跑; <70 触发 1 次重生.
      let styleAuditResult: Awaited<ReturnType<typeof import('@/lib/style-audit').auditShotStyle>> = null;
      let styleAuditRetried = false;
      const canAudit = this.styleAnchorImageUrl
        && this.styleAnchorImageUrl.startsWith('http')
        && finalImageUrl
        && finalImageUrl.startsWith('http');
      if (canAudit) {
        try {
          const { auditShotStyle, buildRegenHintFromAudit } = await import('@/lib/style-audit');
          styleAuditResult = await auditShotStyle(finalImageUrl, this.styleAnchorImageUrl);
          if (styleAuditResult && styleAuditResult.shouldRegen) {
            // 重生: 在 renderPrompt 末尾追加针对性 hint (palette / lighting / etc), 重跑 1 次
            const styleHint = buildRegenHintFromAudit(styleAuditResult);
            const correctedPrompt = `${renderPrompt}. ${styleHint}`;
            try {
              const newImg = await this.generateImage(correctedPrompt, {
                aspectRatio: this.aspect || '16:9',
                label: `Shot ${sb.shotNumber} (style-regen)`,
                cref: crefUrl, crefAlt,
                cw: refsPick.cw,
                sref: finalSref,
                referenceImages: refsWithBible.length > 0 ? refsWithBible : undefined,
              });
              if (newImg && newImg.startsWith('http')) {
                // 再审一次, 取分高的版本 — 防"重生反而更差"
                const reAudit = await auditShotStyle(newImg, this.styleAnchorImageUrl);
                if (reAudit && reAudit.score >= styleAuditResult.score) {
                  finalImageUrl = newImg;
                  styleAuditResult = reAudit;
                  styleAuditRetried = true;
                  this.qualityLedger.push({ shot: sb.shotNumber ?? 0, kind: 'style-audit', detail: `score→${reAudit.score}` }); // v12.66
                  this.emit('agentTalk', {
                    role: AgentRole.STORYBOARD,
                    text: `🎨 第 ${sb.shotNumber} 镜画风自动重生: ${styleAuditResult.score < reAudit.score ? styleAuditResult.score : '?'} → ${reAudit.score} (修偏: ${reAudit.reasoning.slice(0, 30)})`,
                  });
                }
              }
            } catch (e) {
              console.warn(`[StyleAudit] regen shot ${sb.shotNumber} failed:`, e instanceof Error ? e.message : e);
            }
          }
        } catch (e) {
          console.warn(`[StyleAudit] shot ${sb.shotNumber} audit threw:`, e instanceof Error ? e.message : e);
        }
      }

      // P4: 将成功渲染的图片加入一致性链
      if (finalImageUrl && !finalImageUrl.startsWith('data:')) {
        this.renderedStoryboardUrls.push(finalImageUrl);
        if (typeof sb.shotNumber === 'number') this.shotImageMap.set(sb.shotNumber, finalImageUrl); // v12.62.0 兜底取图
      }

      completedCount++;
      this.update(AgentRole.STORYBOARD, { progress: Math.round((completedCount / storyboards.length) * 100) });

      // 把 cameo retry 痕迹挂到 storyboard 上 — A.4 仪表盘 (分镜 tab) 直接消费这些字段
      const out: Storyboard = { shotNumber: sb.shotNumber, imageUrl: finalImageUrl, prompt: renderPrompt };
      if (cameoOutcome) {
        if (cameoOutcome.finalScore != null) out.cameoScore = cameoOutcome.finalScore;
        if (cameoOutcome.retried) {
          out.cameoRetried = true;
          out.cameoFinalCw = cameoOutcome.finalCw;
        }
        out.cameoAttempts = cameoOutcome.attempts;
        if (cameoOutcome.reasoning) out.cameoReason = cameoOutcome.reasoning;
        if (cameoOutcome.needsHumanReview) out.cameoNeedsReview = true; // v12.2.8 待人工复核
        // v2.12 Phase 3 → A.4: 多角色独立评分透传到 storyboard,前端 popover 画 per-char 分数条
        if (cameoOutcome.perCharacterScores && cameoOutcome.perCharacterScores.length > 0) {
          out.cameoPerCharacterScores = cameoOutcome.perCharacterScores.map(p => ({
            name: p.name,
            score: p.score,
            reasoning: p.reasoning || undefined,
          }));
        }
      }
      // v2.23 P0.1: 把 style audit 透传给前端 (workshop 卡 / 节奏 tab 都能消费)
      if (styleAuditResult) {
        out.styleAuditScore = styleAuditResult.score;
        out.styleAuditRetried = styleAuditRetried;
        out.styleAuditReason = styleAuditResult.reasoning || undefined;
        out.styleAuditDims = styleAuditResult.dimensions;
      }
      return out;
    };

    // Worker-based 并发调度器
    const indexedQueue = storyboards.map((sb, idx) => ({ sb, idx }));
    const workers: Promise<void>[] = [];

    for (let w = 0; w < Math.min(CONCURRENCY, indexedQueue.length); w++) {
      workers.push((async () => {
        while (indexedQueue.length > 0) {
          const item = indexedQueue.shift();
          if (!item) break;
          orderedResults[item.idx] = await renderSingleShot(item.sb, item.idx);
        }
      })());
    }

    await Promise.all(workers);

    const rendered = orderedResults.filter((r): r is Storyboard => r !== null);

    // ── v12.286:视觉漂移检测接进主管线 ──────────────────────────────────────
    // 病根:`detectDriftOutliers` 全仓**只被手动端点 /drift-check 调用**,主管线一次都不跑 ——
    // 用户必须自己想起来去点一下才知道哪镜跑偏了,等于这个能力对正常出片流程不存在。
    //
    // 默认零成本:`hasImageEmbeddingKey()` 要求**显式配 IMAGE_EMBED_MODEL**(多模态嵌入端点),
    // 没配就整段跳过 —— 不给未开启的用户增加任何 API 调用或耗时。
    // 本版只做**检测 + 落账 + 推送**,不自动重生:自动重生要按漂移分反复重跑镜头,
    // 成本与失控风险都高,留给用户在看到结果后自行决定(诚实边界,不假装做了)。
    try {
      const { hasImageEmbeddingKey, embedImage } = await import('@/lib/asset-embedding');
      if (hasImageEmbeddingKey() && rendered.length >= 2) {
        const { detectDriftOutliers } = await import('@/lib/drift-detect');
        const embeddings: Array<{ shotNumber: number; vector: number[] }> = [];
        for (const sb of rendered) {
          const url = (sb as any)?.imageUrl;
          if (!url || !/^https?:\/\//.test(url)) continue;
          const emb = await embedImage(url);
          if (emb?.vector) embeddings.push({ shotNumber: (sb as any).shotNumber, vector: emb.vector });
        }
        const drift = detectDriftOutliers(embeddings);
        if (drift.available) {
          this.driftReport = drift;
          this.emit('driftCheck', drift);
          if (drift.outliers.length > 0) {
            this.emit('agentTalk', {
              role: AgentRole.STORYBOARD,
              text: `⚠️ 视觉漂移检测:第 ${drift.outliers.join('、')} 镜与全片风格偏离较大(平均漂移 ${drift.meanDrift.toFixed(2)}),建议重生这几镜`,
            });
            this.qualityLedger.push({
              shot: drift.outliers[0],
              kind: 'visual-drift',
              detail: `漂移镜 ${drift.outliers.join(',')};全片平均漂移 ${drift.meanDrift.toFixed(3)}`,
            });
          }
        }
      }
    } catch (e) {
      console.warn('[Drift] 漂移检测失败(非阻塞):', e instanceof Error ? e.message.slice(0, 80) : e);
    }

    this.update(AgentRole.STORYBOARD, { status: 'completed', progress: 100, output: rendered });
    this.emit('agentTalk', {
      role: AgentRole.STORYBOARD,
      text: `分镜图已生成 ${rendered.filter(b => hasStoryboardImage(b.imageUrl)).length}/${rendered.length} 张`
    });
    return rendered;
  }

  // ══════════════════════════════════════
  // 视频制作（增强一致性：角色图+场景图+分镜脚本→Veo）
  // ══════════════════════════════════════
  async runVideoProducer(
    storyboards: Storyboard[],
    videoProvider: string,
    characters?: any[],
    scenes?: any[],
    script?: Script
  ): Promise<VideoClip[]> {
    // ★ 2026-04 priority flip: Veo primary, Minimax fallback (Veo vectorengine more stable)
    const providerLabel = videoProvider || '自动';
    this.update(AgentRole.VIDEO_PRODUCER, { status: 'working', currentTask: `制作 ${storyboards.length} 个视频`, progress: 0 });

    // v2.11 #1: 向前端报告总 shot 数,让 ConsistencyPanel 算 X/N 时分母准确
    this.emit('runMeta', { totalShots: storyboards.length });

    // ═══════════════════════════════════════════════════════════════
    // 业界最佳实践："首帧锚定 + 角色参考" 双保险模式
    //
    //   角色参考图(subject_reference) → 锁定面部/服装/体型（S2V-01）
    //   场景参考图(first_frame_image)  → 锁定构图/背景/氛围
    //
    // 路由优先级：
    //   有角色图 + 有场景图 → S2V-01(双锚) > video-01(首帧) > Veo > Kling
    //   仅有场景图         → video-01(首帧) > Veo(首帧) > Kling(首帧)
    //   无参考图           → video-01(纯文) > Veo(纯文) > Kling(纯文)
    // ═══════════════════════════════════════════════════════════════

    // 构建角色名→图片URL映射（仅保留真实URL，排除 mock SVG data URI）
    const charUrlMap = new Map<string, string>();
    if (characters) {
      for (const c of characters) {
        const name = c.character || c.name;
        if (c.imageUrl && !c.imageUrl.startsWith('data:') && (c.imageUrl.startsWith('http') || c.imageUrl.startsWith('/api/serve-file')) && name) {
          charUrlMap.set(name, c.imageUrl);
        }
      }
    }
    const videoCast = this.cast({ protagonistName: characters?.[0]?.character || characters?.[0]?.name, designed: designedOf(characters) });

    // v12.176(KLING_MULTISHOT=1,默认关):连续镜分组 —— 组≥2 时首镜以 v3 15s 一次调用产整段,
    // 组员镜复用组产物(mergedInto),composer 拼接时长已含。A/B 实测定去留。
    const { groupContinuousShots } = await import('@/lib/multi-shot-merge');
    const msGroups = process.env.KLING_MULTISHOT === '1' && script?.shots
      ? groupContinuousShots(script.shots as any[])
      : null;
    const msGroupOfShot = new Map<number, { headShot: number; groupSize: number; totalSec: number }>();
    if (msGroups) {
      for (const g of msGroups) {
        if (g.shots.length < 2) continue;
        for (const sh of g.shots) msGroupOfShot.set(sh.shotNumber, { headShot: g.shots[0].shotNumber, groupSize: g.shots.length, totalSec: g.totalSec });
      }
    }
    const msProducedByHead = new Map<number, string>(); // 组首镜产物,组员复用


    // 构建场景名→图片URL映射
    const sceneUrlMap = new Map<string, string>();
    if (scenes) {
      for (const s of scenes) {
        if (s.imageUrl && !s.imageUrl.startsWith('data:') && (s.imageUrl.startsWith('http') || s.imageUrl.startsWith('/api/serve-file'))) {
          sceneUrlMap.set(s.name || s.location, s.imageUrl);
        }
      }
    }

    this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text:
      `${storyboards.length}个镜头开始生成视频 🎥\n` +
      `• 角色参考图: ${charUrlMap.size > 0 ? `${charUrlMap.size}个角色锁定` : '无（纯文生成）'}\n` +
      `• 场景首帧: ${sceneUrlMap.size > 0 ? `${sceneUrlMap.size}个场景锚定` : '无'}\n` +
      `• 引擎优先级: ${this.veoService ? 'Veo 3.1(主)' : ''}${this.veoService && this.minimaxService ? ' → ' : ''}${this.minimaxService ? 'Minimax S2V-01(兜底)' : ''}${this.klingService ? ' → 可灵' : ''}`
    });

    // v12.12.0(Phase 2):@元素注册表 —— 把角色/场景投影成统一命名的元素库(@人物{}/@场景{}),
    // 供跨引擎多参适配(Seedance @Image / Kling elements / Veo reference_images,见 lib/elements-registry.ts)
    // + 每镜挂载声明 + 同场景续接守卫。纯函数,不碰网络。
    const elementsRegistry: ElementsRegistry = buildElementsRegistry({
      characters: (characters || []).map((c: any) => {
        const nm = c.character || c.name;
        const refs = findAngleRefs(this.lockedCharacters, nm, (characters || []).map((x: any) => x.character || x.name)); // v12.447:装配层早就会读 refs;名字规则同「这一镜锁谁」
        return { name: nm, appearance: this.characterAppearanceMap[nm] || c.appearance || c.description, imageUrl: userImageFor(nm, videoCast) || charUrlMap.get(nm), ...(refs ? { refs } : {}) };
      }),
      scenes: (scenes || []).map((s: any) => {
        const nm = s.name || s.location;
        return { location: nm, description: s.description, imageUrl: sceneUrlMap.get(nm) };
      }),
    });

    // ═══ 并发视频生成（可调并发，避免 API 限流；高并发会弱化关键帧链衔接）═══
    const CONCURRENCY = resolveConcurrency('video'); // v12.32.0 可调:GEN_CONCURRENCY_VIDEO(默认 2)
    const generateSingleVideo = async (board: Storyboard, i: number): Promise<VideoClip> => {
      const shot = script?.shots?.find(s => s.shotNumber === board.shotNumber) || script?.shots?.[i];
      const planData = (board as any).planData || {};

      this.update(AgentRole.VIDEO_PRODUCER, {
        currentTask: `制作第 ${board.shotNumber} 镜视频（${providerLabel}）`,
        progress: Math.round((i / storyboards.length) * 100),
      });

      // ── 这一镜锁谁:按出场的人分配,用户传的图优先(lib/character-refs)。原来锁了主角就每一镜都把他排第一,没有他的镜头也是 ──
      const shotCharacters = shot?.characters || [];
      const subjects = subjectsForShot(shotCharacters, videoCast);
      const primaryAbsent = primaryAbsentFromShot(shotCharacters, videoCast);
      const characterRefUrl = subjects[0]?.imageUrl || (primaryAbsent ? '' : this.primaryCharacterRef || Array.from(charUrlMap.values())[0] || '');

      // ── 精确匹配：该镜头对应哪个场景 → 找到对应场景参考图 ──
      let sceneRefUrl = '';
      let matchedSceneName = '';
      const sceneDesc = shot?.sceneDescription || board.prompt;
      for (const [sceneName, url] of sceneUrlMap.entries()) {
        if (sceneDesc.includes(sceneName) || sceneName.includes(sceneDesc.slice(0, 10))) {
          sceneRefUrl = url; matchedSceneName = sceneName; break;
        }
      }
      if (!sceneRefUrl && scenes?.length) {
        // 降级到第一个有效场景图
        sceneRefUrl = Array.from(sceneUrlMap.values())[0] || '';
      }

      // ═══ v2.8 (Seedance 2.0 同款): 多参考图统一打包 ═══
      // 把"分镜渲染图 + 出场角色三视图 + 场景概念图 + 风格锚点图"
      // 打成一个统一的 reference bundle,视频/配乐全流程共用,保证:
      //   - 每个 shot 的角色/场景/风格都来自同一套参考图
      //   - Veo 3.1 ingredient-to-video 收到多图触发高一致性路径
      //   - Minimax S2V-01 的 subject_reference[] 可锁多个主体
      const prevStoryboard = i > 0 ? storyboards[i - 1] : undefined;
      const prevStoryboardUrl = prevStoryboard?.imageUrl && prevStoryboard.imageUrl.startsWith('http')
        ? prevStoryboard.imageUrl : undefined;
      const ownStoryboardImg = board.imageUrl && !board.imageUrl.startsWith('data:')
        && (board.imageUrl.startsWith('http') || board.imageUrl.startsWith('/api/serve-file'))
        ? board.imageUrl : undefined;
      // 风格锚点图: 用第一个分镜作为全片风格参考(Seedance 的 sref 模式)
      const styleAnchorUrl = storyboards[0]?.imageUrl && storyboards[0].imageUrl.startsWith('http')
        && storyboards[0].shotNumber !== board.shotNumber
        ? storyboards[0].imageUrl
        : undefined;
      // v2.9 P1 Keyframes: 如果前一 shot 已经生成完并抽了末帧,作为衔接参考(提升跨 shot 连续性)
      const curShotNum = board.shotNumber ?? (i + 1);
      const prevShotLastFrame = this.shotLastFrames.get(curShotNum - 1);
      const mrBundle = buildMultiReferenceBundle({
        storyboardImageUrl: ownStoryboardImg,
        shotCharacterNames: shotCharacters,
        characterImageMap: charUrlMap,
        sceneImageUrl: sceneRefUrl || undefined,
        styleReferenceUrl: styleAnchorUrl,
        previousStoryboardUrl: prevStoryboardUrl,
        subjects, primaryAbsent,
        // v2.9 P1 Keyframes: 上一 shot 末帧
        previousShotLastFrameUrl: prevShotLastFrame,
        // v2.11 #3 智能插帧:全局风格锚点(中间帧),抗链式漂移
        // 不塞到本 shot 的 anchor 上(避免 shot 1 生成前就引用自己)
        globalAnchorFrameUrl: (this.globalAnchorFrame && curShotNum > 1) ? this.globalAnchorFrame : undefined,
        maxSubjects: 2,
        maxExtraRefs: 3,
      });
      console.log(`[MultiRef] Shot ${board.shotNumber}: ${mrBundle.composition || 'empty'}${prevShotLastFrame ? ' + prev_last_frame' : ''}`);

      // v2.10 C: 一致性状态事件 —— 告诉前端本 shot 的 Cameo/Keyframe 接上没
      // 前端拿这两个事件 aggregate 出徽章:"12/15 shots 已锁脸 · 11/15 已衔接"
      const cameoApplied = this.primaryCharacterRefLocked && mrBundle.subjectImages.includes(this.primaryCharacterRef);
      const keyframeChained = Boolean(prevShotLastFrame);
      // v2.11 #3: 本 shot 有没有拿到全局风格锚点
      const globalAnchorApplied = curShotNum > 1 && Boolean(this.globalAnchorFrame);
      if (cameoApplied) {
        this.emit('consistencyStatus', {
          shotNumber: curShotNum,
          type: 'cameoApplied',
          cameoUrl: this.primaryCharacterRef,
        });
      }
      if (keyframeChained) {
        this.emit('consistencyStatus', {
          shotNumber: curShotNum,
          type: 'keyframeChained',
          fromShot: curShotNum - 1,
          frameUrl: prevShotLastFrame,
        });
      }
      if (globalAnchorApplied) {
        this.emit('consistencyStatus', {
          shotNumber: curShotNum,
          type: 'globalAnchorApplied',
          anchorUrl: this.globalAnchorFrame,
        });
      }

      // ═══ 增强版 Prompt 构建：严格对齐剧本 + 角色外貌 + 场景 ═══

      // 1. 构建详细的角色外貌描述
      const charDescriptions: string[] = [];
      for (const charName of shotCharacters) {
        const charData = characters?.find((c: any) => (c.character || c.name) === charName);
        if (charData) {
          const appearance = this.characterAppearanceMap[charName] || charData.appearance || charData.description || '';
          charDescriptions.push(`${charName}: ${appearance}`);
        } else {
          charDescriptions.push(charName);
        }
      }
      if (charDescriptions.length === 0 && characters?.length) {
        const c = characters[0];
        const appearance = this.characterAppearanceMap[c.character || c.name] || c.appearance || c.description || '';
        charDescriptions.push(`${c.character || c.name}: ${appearance}`);
      }

      // 2. 从剧本中提取该镜头的具体指令
      const scriptAction = shot?.action || '';
      const scriptEmotion = shot?.emotion || '';
      const scriptDialogue = shot?.dialogue || '';
      const sceneDescription = shot?.sceneDescription || toPlainPrompt(board.prompt); // v12.472:兜底到的是分镜出图提示词,其中的 MJ 参数视频引擎不认(画幅走 videoAspect)

      // 3. 构建结构化 prompt（按重要性排序）
      let enhancedPrompt = '';

      // v2.8: 如果 Writer 输出了 cinema 字段,先用 Veo 3 prose prefix 锁镜头语言
      // 让每个 shot 的 prompt 第一句就是 "slow push in on 85mm, MCU, low-angle:"
      // 视频模型对首句 camera token 注意力最高,平镜头→有质感的转变就靠这个
      // v12.6.0: Writer 输出了逐秒 beats → 合成「带时序的动作 prompt」优先(动作连贯性最好,
      // 替代单段静态描写)。无 beats 则回退到既有 cinema prefix / visualPrompt 逻辑(向后兼容)。
      const beatsPrompt = shot?.beats && shot.beats.length > 0 ? getEffectiveVisualPrompt(shot) : '';
      const cinemaPrefix = shot ? applyCinemaToVisualPrompt(shot) : '';
      if (beatsPrompt) {
        enhancedPrompt = beatsPrompt;
      } else if (cinemaPrefix && cinemaPrefix !== (shot?.visualPrompt || '')) {
        // applyCinemaToVisualPrompt 返回的是带 prefix 的完整 visualPrompt
        enhancedPrompt = cinemaPrefix;
      } else if (shot?.visualPrompt) {
        enhancedPrompt = shot.visualPrompt;
      } else {
        enhancedPrompt = sceneDescription;
      }

      // v12.316:导演台站位注入 —— 用户在导演台摆过位的镜,把**精确站位**接进提示词。
      // 位置刻意选在角色外观/动作/台词**之前**:视频模型对靠前的 token 注意力最高,
      // 而「谁站哪、谁挡谁」恰恰是提示词最说不清、生成最容易翻车的一项。
      // 没摆过位的镜返回空串 —— 绝大多数镜都没摆,必须零影响(向后兼容)。
      // v12.440:与单镜重生 / 自愈 / 4K 重渲共用同一个注入口(withStageDirective 内部吞错,不打挂出片)
      {
        const { withStageDirective } = await import('@/lib/stage-scene-store');
        enhancedPrompt = await withStageDirective(this.projectId, Number(board.shotNumber), enhancedPrompt);
      }

      // v12.9.1(#2):记下「角色外观描述」片段。S2V-01 已从 subject_reference 提取身份,
      // prompt 再重复外观会与参考图冲突 → 跨镜漂移(官方实测)。下面给 minimax S2V 用「去外观」版。
      let charDescSegment = '';
      if (charDescriptions.length > 0) {
        charDescSegment = `. Character: ${charDescriptions.join('; ')}`;
        enhancedPrompt += charDescSegment;
      }
      if (scriptAction) {
        enhancedPrompt += `. Action: ${scriptAction}`;
      }
      // v2.22 fix #2: 之前直接拼 `Speaking: "中文对白"` → 视频模型尝试渲染 CJK
      // 文字 → 字幕区一片乱码. 业内做法: 不传原文, 只描述"在说话"+ 节奏 hint,
      // 实际字幕走后期 ffmpeg burn (CJK 字体烧字, 见 video-composer.ts).
      if (scriptDialogue) {
        const { sanitizeDialogueForPrompt } = await import('@/lib/text-control');
        const speakerName = shot?.characters?.[0];
        enhancedPrompt += `. ${sanitizeDialogueForPrompt(scriptDialogue, speakerName)}`;
      }
      if (scriptEmotion) {
        enhancedPrompt += `. Mood: ${scriptEmotion}`;
      }

      // 镜头语言(旧路径,planData 有值时作为兜底补充)
      if (planData.cameraAngle && !/angle/i.test(enhancedPrompt.slice(0, 80))) {
        enhancedPrompt += `, ${planData.cameraAngle} shot`;
      }
      if (planData.lighting) enhancedPrompt += `, ${planData.lighting} lighting`;

      // v2.8: Writer 层的声音设计直接透传给视频模型(Veo 3/Sora 2 能响应 audio cues)
      if (shot?.diegeticSound) enhancedPrompt += `. Diegetic audio: ${shot.diegeticSound}`;

      // 风格一致性
      if (this.styleKeywords) enhancedPrompt += `, ${this.styleKeywords}`;
      enhancedPrompt += ', cinematic quality';
      // v2.22 fix #2: 强制告诉视频模型不要画文字 / 字幕 / 招牌, 字幕走后期 ffmpeg burn
      {
        const { getTextNegativePromptFlags } = await import('@/lib/text-control');
        // Minimax/Hailuo 类直接拼 "no X" 在 prompt 末尾即可 (它们不识别 --no 语法)
        enhancedPrompt += getTextNegativePromptFlags({ flavor: 'plain' });
      }

      // P1: 注入角色视觉锚点
      const anchorPrompt = buildCharacterAnchorPrompt(this.characterAnchors, shotCharacters);
      if (anchorPrompt) enhancedPrompt += `. ${anchorPrompt}`;

      // v2.14 P1.1: 全局默认镜头语言 (用户在 create 页 chip picker 选的) — 加到 prompt 末尾。
      // 仅当 shot 自身没有显式 cameraMovement / cinemaPrefix 已带 camera 词时不重复添加,
      // 防止"slow push in" 和 "Camera: orbit" 同时出现把模型搞糊涂。
      const cameraFragment = this.getCameraDefaultPromptFragment();
      const promptHasCamera = /Camera:|cinematic camera|push.in|pull.out|orbit|dolly|whip.pan|tracking|crane|tilt.down|handheld|locked.tripod/i.test(enhancedPrompt);
      if (cameraFragment && !promptHasCamera) {
        enhancedPrompt += `. ${cameraFragment}`;
      }

      // v12.12.0(Phase 2):本镜 @元素挂载(角色/场景按名解析自注册表)—— 跨引擎适配的统一入口 + 调试可见。
      const shotMount: ShotMount = mountForShot(elementsRegistry, { characters: shotCharacters, scene: matchedSceneName || undefined });
      const mountedIds = [
        ...shotMount.characters.map((c) => c.id),
        ...(shotMount.scene ? [shotMount.scene.id] : []),
        ...shotMount.props.map((p) => p.id),
      ];
      if (mountedIds.length) {
        console.log(`[Elements] Shot ${board.shotNumber} mount: ${mountedIds.join(', ')}`);
        this.emit('consistencyStatus', { shotNumber: curShotNum, type: 'elementsMounted', mounted: mountedIds });
      }

      // ── 首帧选择策略：分镜渲染图 > 场景图 ──
      const storyboardImage = hasStoryboardImage(board.imageUrl) ? board.imageUrl : '';
      // v12.12.0(Phase 2 · 承接真末帧链,解锁 v12.9.1 #3):当 Writer 标本镜与上一镜「同场景连续动作」
      // (shot.transition==='continuous')、上一镜真末帧已抽好、且场景描述一致(scenesLikelySame 防误标串帧)
      // → 用「上一镜真末帧」作 I2V 首帧实现无缝衔接;否则沿用静态分镜图(安全基线,跨场景/硬切不串背景)。
      const prevShot = script?.shots?.find((s: any) => s.shotNumber === (curShotNum - 1)) || (i > 0 ? script?.shots?.[i - 1] : undefined);
      const prevFrameHttp = !!prevShotLastFrame && (prevShotLastFrame.startsWith('http') || prevShotLastFrame.startsWith('/api/serve-file'));
      const continuousChain = shot?.transition === 'continuous' && prevFrameHttp
        && scenesLikelySame(shot?.sceneDescription, prevShot?.sceneDescription);
      const preferredFrame = this.creationRequirements?.animation && storyboardImage ? storyboardImage : mrBundle.firstFrameUrl;
      const rawFirstFrame = continuousChain ? prevShotLastFrame! : (preferredFrame || storyboardImage || sceneRefUrl);
      // v12.157:首帧过引擎通道 —— 上一镜真末帧/中间帧是站内 serve-file 本地路径,外部引擎取不到
      // (MiniMax 报 2013 invalid image url);转 base64 data URI(MiniMax/Kling 官方均收),http 原样。
      const { toEngineImage: _toEng } = await import('@/lib/first-frame');
      const firstFrameUrl = _toEng(rawFirstFrame) || rawFirstFrame;
      if (continuousChain) {
        console.log(`[Continuity] Shot ${board.shotNumber}: continuous chain → 首帧用上一镜真末帧(无缝衔接)`);
        this.emit('consistencyStatus', { shotNumber: curShotNum, type: 'lastFrameChained', fromShot: curShotNum - 1, frameUrl: prevShotLastFrame });
      }

      // 截断 prompt（视频 API 通常限制 1500 字符以内）
      if (enhancedPrompt.length > 1500) {
        enhancedPrompt = enhancedPrompt.slice(0, 1500);
      }
      // ── v12.281:把**结构化角色 DNA** 也注入视频 prompt ──────────────────────
      // 病根:`injectDnaIntoPrompt` 全仓**只在 runStoryboardRenderer 里调用一次** ——
      // 分镜图 prompt 拿的是 vision LLM 从**实际生成的三视图**里抽出的 8 维签名
      // (眼型/颌型/鼻型/嘴型/发型/发色/肤色/标志服饰),而视频 prompt 只拿到剧本里的
      // **自由文本外观**(如「青年男性,冷峻」)。同一部片,分镜按"实际长出来的样子"渲染,
      // 视频却按"剧本写的"生成 —— 依赖文本 prompt 的引擎必然跨镜漂脸。
      //
      // ⚠️ 但不能无脑全加:v12.9.1 实测过 —— MiniMax S2V 已从 subject_reference 提取身份,
      // prompt 再重复外观**反而与参考图冲突致漂移**。故 DNA 与 charDescSegment 同待遇:
      // 一起进 enhancedPrompt,一起从 S2V 版里剥掉。
      let dnaSegment = '';
      try {
        if (this.characterDnaMap && this.characterDnaMap.size > 0) {
          const { injectDnaIntoPrompt } = await import('@/lib/character-dna');
          const withDna = injectDnaIntoPrompt('', shot?.characters, this.characterDnaMap);
          if (withDna) {
            dnaSegment = withDna.startsWith('. ') ? withDna : `. ${withDna}`;
            enhancedPrompt += dnaSegment;
          }
        }
      } catch (e) {
        console.warn('[DNA] 视频 prompt 注入失败(非阻塞):', e instanceof Error ? e.message.slice(0, 60) : e);
      }

      // v12.9.1(#2):S2V 专用「去外观」prompt —— 移除「. Character: ...」片段(身份由参考图给,
      // 重复描述会与参考图冲突致漂移)。Hailuo 兜底无参考图仍用完整 enhancedPrompt。
      // v12.281:DNA 段同理一并剥离(它同样是"外观描述",对 S2V 是干扰而非帮助)。
      let minimaxS2vPrompt = (charDescSegment && enhancedPrompt.includes(charDescSegment))
        ? enhancedPrompt.split(charDescSegment).join('')
        : enhancedPrompt;
      if (dnaSegment && minimaxS2vPrompt.includes(dnaSegment)) {
        minimaxS2vPrompt = minimaxS2vPrompt.split(dnaSegment).join('');
      }

      // 首帧:公网地址,或本机的图转成的内嵌图(原来只认 http,本机存储时首帧刚转好就被判成「没有」)
      const hasCharRef = !!characterRefUrl;
      const hasFirstFrame = isEngineFrame(firstFrameUrl);
      console.log(`[Video] Shot ${board.shotNumber}: charRef=${hasCharRef ? 'YES' : 'NO'}, firstFrame=${storyboardImage ? 'STORYBOARD' : hasFirstFrame ? 'SCENE' : 'NONE'}, promptLen=${enhancedPrompt.length}`);

      // v3.2 P4.2: 整段视频引擎路由包进 withVideoPlugin.
      //   off     → 直接跑 legacyVideoGen (老引擎循环, 行为完全不变)
      //   primary → 先试 plugin chain, 失败落 legacyVideoGen
      //   shadow  → legacyVideoGen 出结果给业务, plugin 异步采样比对 telemetry
      // 老引擎块原样塞进闭包, 闭包内 shadow 同名 videoUrl, 一行业务逻辑没动.
      const { withVideoPlugin } = await import('@/lib/plugin-chain-router');
      let usedVideoEngine = ''; // v12.4.0: 记下真正出片的引擎,供成本归类(legacy 路径才知道;plugin 路径留空)
      const legacyVideoGen = async (): Promise<string> => {
      let videoUrl: string = '';

      // ═══════════════════════════════════════════════════════
      // 引擎路由策略（2026-04 实测调优）：
      //
      // ★ Veo 3.1 优先（vectorengine 通道最稳定，I2V/T2V 质量最佳）
      // ★ Minimax S2V-01 兜底（角色一致性强，但 qingyuntop pool 易饱和）
      // ★ Kling 终极兜底
      //
      // 用户反馈"镜头生成总是失败"——Minimax 主路径在 pool 饱和时大量 503,
      // 翻转为 Veo 优先可显著提高 success rate（实测 vectorengine 池容量更大）。
      // ═══════════════════════════════════════════════════════
      const availableEngines: VideoEngine[] = [];
      // ★ Veo 官方优先（vectorengine.ai 通道，实测稳定性最佳）
      if (this.veoService) availableEngines.push('veo');
      if (this.minimaxService?.isVideoAvailable()) availableEngines.push('minimax');
      if (this.klingService) availableEngines.push('kling'); const modelhub = (await import('@/services/modelhub.service')).getModelHubService(); if (modelhub) availableEngines.push('modelhub'); // ModelHub:有 key 即登记,默认链序不含(同下方 HappyHorse)
      // v12.272:HappyHorse(阿里)—— 有 key 即登记;默认链序不含它,
      // 需 VIDEO_ENGINE_ORDER 显式列出或用户显式选择才会打头(不改变既有用户的出片结果)。
      // v12.294/295:**画幅过不了门禁就不登记**。v12.272 只在 README 里写了「竖屏别把它排链首」,
      // 是 documented 但不 enforced —— 竖屏项目照样会被路由过来,静默拿到横屏素材。
      // 病根(v12.295 查证官方文档确认):上游根本没有 `size` 参数,我们一直发的是个不存在的字段,
      // 而它对不认识的字段不报错、静默回落默认 16:9。正确字段是 `ratio`。
      // 门禁现在拦两种:① 官方文档没列的比例;② 实测出过「请求 A 却出 B」的比例(本进程内停用)。
      if (this.happyhorseService) {
        const _aspect = this.videoAspect();
        if (happyHorseAspectSupported(_aspect)) {
          availableEngines.push('happyhorse');
        } else {
          console.log(`[Hybrid] HappyHorse 跳过:画幅 ${_aspect} 不在官方 ratio 取值内,或本次运行中已实测不符`);
        }
      }

      if (availableEngines.length > 0) {
        const route = routeVideoEngine(
          enhancedPrompt, shot?.emotion || '', videoProvider, availableEngines
        );
        console.log(`[P2-Route] Shot ${board.shotNumber}: ${route.primary} (${route.reason}), fallbacks: [${route.fallbacks.join(',')}]`);

        // v12.156:链序统一走 resolveEngineOrder(显式 provider > env VIDEO_ENGINE_ORDER > Veo 默认)
        // —— MiniMax 额度紧张/Kling 充值后,主力引擎由一行 env 决定,不再改代码。
        const { resolveEngineOrder, parseEngineOrderEnv } = await import('@/lib/engine-order');
        let engineOrder = resolveEngineOrder(
          videoProvider, availableEngines as any, parseEngineOrderEnv(process.env.VIDEO_ENGINE_ORDER),
        ) as VideoEngine[];
        if (engineOrder.length === 0) engineOrder = [route.primary, ...route.fallbacks];
        // v12.178:对白镜优先原生音视频引擎(DIALOGUE_ENGINE env,未设零影响)
        {
          const { resolveEngineOrderForShot } = await import('@/lib/engine-order');
          engineOrder = resolveEngineOrderForShot(engineOrder as any, shot) as VideoEngine[];
        }

        let generated = false;

        // v12.8.1: 引擎兜底链(含软熔断)走抽出来的纯控制流 runVideoEngineChain —— 可单测坐实「跳过冷却引擎」。
        //   每个引擎的具体调用(minimax/veo/kling 各自参数)留在 attempt 回调;控制流(跳过/试/校验/熔断/下一个)在 helper。
        const _engineLabel = (engine: string) => engine === 'veo' ? 'Veo 3.1' : engine === 'kling' ? '可灵 AI' : engine === 'happyhorse' ? 'HappyHorse 1.1(阿里)' : engine === 'modelhub' ? 'ModelHub(Seedance)' : (hasCharRef ? 'Minimax(I2V+角色)' : hasFirstFrame ? 'Minimax I2V-01' : 'Minimax Hailuo-2.3');
        const _chain = await runVideoEngineChain(
          engineOrder,
          async (engine) => {
            const only = textOnlyNotice(engine, firstFrameUrl, board.shotNumber, this.imageRefNotices); if (only) this.refNotice(only);
            if (engine === 'minimax' && this.minimaxService) {
              // ★ v2.8 (Seedance 2.0 同款): 多主体 + 场景/风格辅助参考图
              const subjectRefs = mrBundle.subjectImages.map((url, idx) => { // v12.447:按名字挂上角度图,否则「用了几张」连报都报不准
                const s = subjects.find((x) => x.imageUrl === url);
                return { type: 'character' as const, imageUrl: url, name: mrBundle.characterNames[idx], ...(s?.refImageUrls ? { refImageUrls: s.refImageUrls } : {}) };
              });
              const ref = await refVideoOptsForShot(this.projectId, Number(board.shotNumber), (e) => this.onRefVideo(e), () => this.reportRefUsage('minimax', subjectRefs, board.shotNumber)); // v12.448
              return await this.minimaxService.generateVideo(firstFrameUrl, enhancedPrompt, { ...ref,
                aspectRatio: this.videoAspect(), // v12.14.0 横竖屏
                subjectReferenceUrl: characterRefUrl || undefined,
                subjectReferences: subjectRefs.length > 0 ? subjectRefs : undefined,
                referenceImages: mrBundle.referenceImages.length > 0 ? mrBundle.referenceImages : undefined,
                s2vPrompt: minimaxS2vPrompt, // v12.9.1(#2):S2V 走去外观版,Hailuo 兜底仍用完整 enhancedPrompt
              });
            } else if (engine === 'veo' && this.veoService) {
              // ★ v2.8: Veo 3.1 multi-reference — 把整个 bundle 拍平给 ingredient-to-video
              const veoRefs = flattenBundleToUrls(mrBundle, 4).filter((u) => u !== firstFrameUrl);
              const onProgress = (progress: number, status: string) => {
                this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status });
              };

              // v12.409:此处**写死 duration: 8**,而同一 switch 里别的引擎都用 shot?.duration ——
              // 剧本写 15s 的镜,走 Veo 只出 8s,而且不报错。v12.407 造好了 Scene Extension
              // 却没有任何调用方(竞品复核的 agent 逐处 grep 后当场点出「全仓零命中」),
              // 于是「造好没接线」这个病,我在讲这个病的那一版里自己又犯了一次。
              //
              // 续接是**多次生成**,成本随段数线性上涨,所以只在剧本确实要更长时才用,
              // 且段数有上限(VEO_MAX_SEGMENTS,默认 3 段 ≈ 24s)。
              const wantSec = Number(shot?.duration) || 0;
              const maxSeg = Math.max(1, Number(process.env.VEO_MAX_SEGMENTS) || 3);
              if (wantSec > VEO_SEGMENT_SEC) {
                const capped = Math.min(wantSec, maxSeg * VEO_SEGMENT_SEC);
                const outcome = await this.veoService.generateExtended(firstFrameUrl, enhancedPrompt, capped, { onProgress });
                console.log(
                  `[Hybrid] Shot ${board.shotNumber} Veo 续接:${outcome.segments} 段 ≈ ${outcome.approxSec}s` +
                  (outcome.stoppedBecause ? `(提前停止:${outcome.stoppedBecause})` : ''),
                );
                return outcome.videoUrl;
              }

              return await this.veoService.generateVideo(firstFrameUrl, enhancedPrompt, {
                duration: VEO_SEGMENT_SEC,
                aspectRatio: this.videoAspect(), // v12.14.0 横竖屏(竖屏 720x1280,不再默认 16:9)
                referenceImages: veoRefs.length > 0 ? veoRefs : undefined,
                onProgress,
              });
            } else if (engine === 'happyhorse' && this.happyhorseService) {
              // v12.272:百炼专属异步端点(建任务→轮询),单次联合生成视频+音频。
              // 首帧存在走 i2v,否则 t2v;时长按镜头 3~15s 夹取。
              return await this.happyhorseService.generateVideo(enhancedPrompt, {
                imageUrl: firstFrameUrl && firstFrameUrl.startsWith('http') ? firstFrameUrl : undefined,
                aspectRatio: this.videoAspect() as any,
                duration: shot?.duration,
                onProgress: (progress, status) => { this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status }); },
              });
            } else if (engine === 'modelhub' && modelhub) { const ref = await refVideoOptsForShot(this.projectId, Number(board.shotNumber), (e) => this.onRefVideo(e)); return await modelhub.generateVideo(enhancedPrompt, { ...ref, imageUrl: firstFrameUrl || undefined, referenceImages: flattenBundleToUrls(mrBundle, 30).map((u) => _toEng(u) || u), aspectRatio: this.videoAspect(), duration: shot?.duration, onProgress: (progress, status) => { this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status }); } }); // 首帧+参考图+分镜参考视频走 omni_reference(全能参考);data: 素材由 service 改发 multipart
            } else if (engine === 'kling' && this.klingService) {
              // v12.15.0(Phase 2.1):给 Kling 喂角色(registry mount)+ 场景/风格参考图。
              // 之前 Kling 路径只有 first_frame、无任何角色/场景参考。Elements 多参实际生效需 KLING_ELEMENTS=1。
              const klingRefs = flattenBundleToUrls(mrBundle, 4).filter((u) => u !== firstFrameUrl);
              // v12.175:锁角场景优先走官方 multi-image2video(Elements 多图端点,v1-6 专属)——
              // 首帧+角色正面图 ≤4 张同送,跨镜一致性优于单图 i2v;失败自动落回单图 v3 路径。
              const klingDur = (shot?.duration && shot.duration > 10) ? 15 : (shot?.duration && shot.duration > 5) ? 10 : 5;
              // v12.176:多镜合并 —— 组员镜直接复用组首产物;组首镜按组总时长 + 编号多镜 prompt 一次调用
              const msInfo = msGroupOfShot.get(board.shotNumber ?? -1);
              if (msInfo && msInfo.headShot !== board.shotNumber) {
                const produced = msProducedByHead.get(msInfo.headShot);
                if (produced) {
                  console.log(`[Kling-MultiShot] Shot ${board.shotNumber} 复用组首 ${msInfo.headShot} 产物(时长已含)`);
                  return produced;
                }
                // 组首失败/未产 → 走常规单镜(容错)
              }
              if (msInfo && msInfo.headShot === board.shotNumber && msInfo.groupSize >= 2) {
                try {
                  const { groupContinuousShots, buildMultiShotPrompt } = await import('@/lib/multi-shot-merge');
                  const g = groupContinuousShots((script?.shots as any[]) || []).find((x) => x.shots[0]?.shotNumber === board.shotNumber);
                  if (g && g.shots.length >= 2) {
                    const msPrompt = buildMultiShotPrompt(g);
                    const msDur = g.totalSec > 10 ? 15 : g.totalSec > 5 ? 10 : 5;
                    const u = await this.klingService.generateVideo(firstFrameUrl, msPrompt, {
                      duration: msDur, aspectRatio: this.videoAspect() as any,
                      onProgress: (progress, status) => { this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status }); },
                    });
                    msProducedByHead.set(board.shotNumber ?? -1, u);
                    this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `🎬 多镜合并:S${g.shots.map((x) => x.shotNumber).join('+S')} 一次 v3 调用(${msDur}s)` });
                    return u;
                  }
                } catch (e) { console.warn('[Kling-MultiShot] 合并失败,退单镜:', e instanceof Error ? e.message.slice(0, 60) : e); }
              }
              const klingSubjects = subjectReferencesFromMount(shotMount);
              const withPeople = await klingWithCharacters(this.klingService, firstFrameUrl, klingSubjects.length ? klingSubjects : subjects, enhancedPrompt, {
                duration: klingDur, aspectRatio: this.videoAspect() as any,
                onProgress: (progress, status) => { this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status }); },
              });
              if (withPeople) return withPeople;
              // v12.197:分镜显式尾帧 → 首尾帧融合(image_tail)锁切镜构图;失败退单图 i2v。
              const tailRaw = (shot as any)?.tailFrameUrl;
              if (typeof tailRaw === 'string' && tailRaw.trim() && firstFrameUrl) {
                const { toEngineImage: tailEng } = await import('@/lib/first-frame');
                const tailImg = tailEng(tailRaw.trim());
                if (tailImg) {
                  try {
                    this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `🎯 S${board.shotNumber} 首尾帧锁定生成(image_tail)` });
                    return await this.klingService.generateFirstLastFrame(firstFrameUrl, tailImg, enhancedPrompt, {
                      duration: Math.min(klingDur, 10), // FLF 上限 10s
                      onProgress: (progress, status) => { this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status }); },
                    });
                  } catch (e) { console.warn('[Kling-FLF] 尾帧融合失败,退回单图 i2v:', e instanceof Error ? e.message.slice(0, 80) : e); }
                } else {
                  console.warn(`[Kling-FLF] S${board.shotNumber} tailFrameUrl 无法转引擎图,忽略尾帧`);
                }
              }
              // v12.201:导演级运镜(预备态)—— 仅当运营者设 KLING_CAMERA_MODEL(=kling-v1-5)
              // 且该镜运镜可映射时,以画质换 camera_control(降 v1-5 pro 5s,诚实标注)。默认不设 → 不介入 v3 主路径。
              const camModel = process.env.KLING_CAMERA_MODEL;
              if (camModel) {
                const { mapCameraMovement } = await import('@/lib/kling-camera');
                const cc = mapCameraMovement((shot as any)?.cameraMovement);
                if (cc) {
                  try {
                    this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `🎥 S${board.shotNumber} 运镜控制(${camModel} pro 5s,以画质换运镜)` });
                    return await this.klingService.generateVideo(firstFrameUrl, enhancedPrompt, {
                      modelOverride: camModel, mode: 'professional', cameraControl: cc,
                      aspectRatio: this.videoAspect(),
                      onProgress: (progress, status) => { this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status }); },
                    });
                  } catch (e) { console.warn('[Kling-Camera] 运镜生成失败,退回默认 i2v:', e instanceof Error ? e.message.slice(0, 80) : e); }
                }
              }
              // v12.163/174:duration 跟随剧本(v3 支持 15s;声明已上移供 Elements 共用)。
              this.reportRefUsage('kling', klingSubjects, board.shotNumber);
              return await this.klingService.generateVideo(firstFrameUrl, enhancedPrompt, {
                duration: klingDur,
                aspectRatio: this.videoAspect(), // v12.14.0 横竖屏
                subjectReferences: klingSubjects, // v12.15.0 Phase 2.1
                referenceImages: klingRefs.length > 0 ? klingRefs : undefined,
                onProgress: (progress, status) => { this.emit('videoProgress', { shotNumber: board.shotNumber, progress, status }); },
              });
            }
            throw createError('ENGINE_UNAVAILABLE', `${engine} 引擎未配置`, {
              stage: 'video', retryable: false, details: { engine, shotNumber: board.shotNumber },
            });
          },
          {
            isHealthy: isProviderHealthy,
            markFatal: markProviderDownIfFatal, // 池饱和/配额/auth/限流 → 冷却,后续镜头跳过
            isValidUrl: isValidVideoUrl,
            onSkip: (engine) => console.warn(`[P2-Route] Shot ${board.shotNumber} skip ${engine} (cooling down)`),
            onAttempt: (engine) => this.emit('agentTalk', {
              role: AgentRole.VIDEO_PRODUCER,
              text: `镜头 ${board.shotNumber}/${storyboards.length} → ${_engineLabel(engine)}${hasCharRef && engine === 'minimax' ? '（角色锁定）' : ''}${hasFirstFrame ? '（首帧锚定）' : ''}`,
            }),
            onFail: (engine, errMsg) => {
              console.error(`[P2-Route] Shot ${board.shotNumber} ${engine} failed:`, errMsg.slice(0, 200));
              // ── 把真实错误文本 surface 到用户,不要只说"失败" ──
              let userHint = '';
              if (/pre_consume_token_quota_failed|上游.*饱和|分组.*饱和/i.test(errMsg)) userHint = '上游视频池饱和(非 bug,稍后重试)';
              else if (/余额不足|insufficient.*balance|quota.*exceeded/i.test(errMsg)) userHint = '余额不足';
              else if (/timeout|ETIMEDOUT|AbortError/i.test(errMsg)) userHint = '超时';
              else if (/rate.?limit|429/i.test(errMsg)) userHint = '限流';
              else userHint = errMsg.replace(/\s+/g, ' ').slice(0, 80);
              this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `⚠️ ${_engineLabel(engine)} 失败 (${userHint})，尝试下一个引擎...` });
            },
          },
        );
        videoUrl = _chain.videoUrl;
        if (_chain.engine) {
          generated = true;
          usedVideoEngine = _chain.engine; // v12.4.0: 成本归类用
          console.log(`[P2-Route] Shot ${board.shotNumber} generated via ${_chain.engine}${hasCharRef && _chain.engine === 'minimax' ? '(S2V-01)' : ''}`);
        }

        if (!generated) {
          console.warn(`[P2-Degradation] Shot ${board.shotNumber}: all engines failed`);
          this.emit('agentTalk', {
            role: AgentRole.VIDEO_PRODUCER,
            text: `⚠️ 镜头 ${board.shotNumber} 所有引擎均失败，将在后续重试`
          });
          // 发出结构化错误事件 - 前端可据此渲染"重试此镜头"按钮
          this.emit('pipelineError', {
            code: 'ALL_ENGINES_FAILED',
            userMsg: `镜头 ${board.shotNumber} 所有视频引擎均失败`,
            retryable: true,
            stage: 'video',
            details: { shotNumber: board.shotNumber },
          });
          videoUrl = '';
        }
      } else {
        await sleep(1000);
        videoUrl = '';
      }
      return videoUrl;
      }; // ── end legacyVideoGen ──

      // v12.29.0(P1):native 模式 → 向引擎请求自带音频 + 把台词作 spokenDialogue(仅原生引擎可见,
      // 不进 visualPrompt → 非原生引擎不会把 CJK 渲染成画面文字)。是否真拿到原生音频取决于真出片引擎。
      const wantNativeAudio = nativeAudioEnabled() && !!scriptDialogue;
      let ranVideoProvider = '';
      let reportedUsage: ArkUsage | undefined;

      // v12.422:剧本写多长就要多长(此前写死 8s)。没写时长的镜沿用 8s 这个历史默认。
      const wantDurationSec = Math.max(1, Math.round(Number(shot?.duration) || 8));
      // 没有任何可用引擎做得了这个时长时,链会是空的 —— 那不是「引擎都挂了」,
      // 而是个静态可知的事实。提前问一句,好在日志里说人话,而不是等它变成
      // 一句误导人的「no providers」然后静默出一个短片。
      if (wantDurationSec > 8) {
        try {
          const { diagnoseEmptyChain, selectProviders } = await import('@/lib/video-providers/registry');
          const fit = selectProviders({
            hasFirstFrame,
            hasLastFrame: false,
            hasSubjectReference: mrBundle.subjectImages.length > 0,
            durationSec: wantDurationSec,
            inlineImages: firstFrameUrl.startsWith('data:image/'), // 和真派发同一口径:本机的首帧只有收内嵌图的引擎能带
          } as any);
          if (fit.length === 0) {
            const d = diagnoseEmptyChain({
              hasFirstFrame,
              hasLastFrame: false,
              hasSubjectReference: mrBundle.subjectImages.length > 0,
              durationSec: wantDurationSec,
            } as any);
            // 说清楚:要多久、最长能给多久、这一镜实际会短多少
            this.emit('agentTalk', {
              role: AgentRole.DIRECTOR,
              text: `⏱ Shot ${board.shotNumber} 剧本写 ${wantDurationSec}s,${d.reason}`,
            });
            console.warn(`[Duration] Shot ${board.shotNumber}: ${d.reason}`);
          }
        } catch { /* 诊断失败不该阻断出片 */ }
      }
      // 首帧和角色图转成引擎取得到的形式再交给引擎链;谁收得下内嵌图由注册表挑(lib/video-plugin-refs)
      const pv = await pluginVideoRefs({ firstFrameUrl: hasFirstFrame ? firstFrameUrl : undefined, subjects: mrBundle.subjectImages, names: mrBundle.characterNames, referenceImages: mrBundle.referenceImages });
      const lostNote = lostRefsNotice(pv.lost, board.shotNumber); if (lostNote) this.refNotice(lostNote);
      const videoUrl: string = await withVideoPlugin(
        {
          prompt: enhancedPrompt,
          firstFrameUrl: pv.firstFrameUrl,
          subjectReferences: pv.subjectReferences,
          referenceImages: pv.referenceImages,
          aspectRatio: this.videoAspect(), // v12.14.0 横竖屏:plugin-chain provider 也按项目比例出片
          // v12.422:此前这里写死 `durationSec: 8` —— 而同一函数里的 legacy 路径用的是
          // `shot?.duration`。后果是**注册表里那些做得了更长的引擎从来没被要求过超过 8 秒**
          // (LTX 20s / Vidu 16s / Seedance 15s / 自托管 15s),整套 maxDurationSec 过滤形同虚设。
          //
          // 这是 v12.409 那个 bug 的**同胞**:那次我修了 legacy 路径里 Veo 的 `duration: 8`,
          // 却漏了旁边这条 plugin-chain 路径上一模一样的一行 —— 「改了主路径忘旁路」,
          // 又一次。所以这次顺手把它写进了测试(见 tests/v12-422-*),让两条路径的时长来源
          // 必须一致,而不是靠人记得同时改两处。
          durationSec: wantDurationSec,
          nativeAudio: wantNativeAudio || undefined,
          spokenDialogue: wantNativeAudio ? scriptDialogue : undefined,
          label: `shot-${board.shotNumber}`,
        },
        legacyVideoGen,
        (p, usage) => { if (!p) return; reportedUsage = usage; const r = splitNoFrame(p); ranVideoProvider = r.provider; if (r.noFrame) this.refNotice(noFrameNotice(r.provider, board.shotNumber)); if (r.noRefs) this.refNotice(noRefsNotice(r.provider, board.shotNumber, r.noRefsWhy)); }, // plugin 路径真出片 provider
      );
      // plugin 命中拿 dispatch provider;否则用 legacy 路径的 usedVideoEngine(veo/minimax/kling)。
      ranVideoProvider = ranVideoProvider || usedVideoEngine;
      const charge = videoCharge(ranVideoProvider, wantDurationSec, reportedUsage);
      // 本镜成片是否带原生音频:开关 on + 有台词 + 真由原生音频引擎出片(veo/kling/grok/seedance/ltx)。
      const clipNativeAudio = wantNativeAudio && isNativeAudioProvider(ranVideoProvider);
      if (clipNativeAudio) {
        this.emit('consistencyStatus', { shotNumber: board.shotNumber, type: 'nativeAudio', provider: ranVideoProvider });
      }

      // v12.413:视频是最贵的一步 —— 出片后记账时同步走任务预算闸,
      // 并在此汇报里程碑(视频是「导演→编剧→分镜→视频」链条的最后一环,
      // 也是最自然的人工确认点)。
      if (videoUrl && isValidVideoUrl(videoUrl) && process.env.MOCK_ENGINES !== '1') {
        const _vidCost = charge.costCny; // 真出片的引擎(插件链出的片原来一律按 ¥0.3/s 估)
        const _vidGate = this.taskBudget.request(_vidCost, '视频生成');
        if (!_vidGate.allowed) {
          this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: `⏸ ${_vidGate.message}` });
        }
        this.emit('agentTalk', { role: AgentRole.DIRECTOR, text: this.taskBudget.milestone(`Shot ${board.shotNumber} 完成`) });
      }

      // v12.4.0:视频成本落库(每个真出片的镜头记一笔;mock 模式零成本不记)。fire-and-forget。
      if (videoUrl && isValidVideoUrl(videoUrl) && process.env.MOCK_ENGINES !== '1') {
        void recordCostLog({
          userId: this.userId, projectId: this.projectId,
          engine: `video-${ranVideoProvider || 'engine'}`,
          // v12.422:此前恒按 8s 记账,而实际请求时长来自剧本(最长可到 20s)——
          // **账目会长期偏低**,而成本面板正是用来判断「这一单花了多少」的。
          // 记的是**请求时长**:实际产出可能更短(引擎上限不够时),那种情况已由
          // 上面那条诊断在日志与 agentTalk 里说明,不该在这里再猜一个数。
          durationSec: wantDurationSec,
          costCny: charge.costCny, resolution: charge.resolution,
          metadata: { shotNumber: board.shotNumber, ...charge.metadata },
        });
      }

      // v12.13.0(打斗劲爆度):片段带「设计时长」(shot.duration,封顶源片 8s,最少 2s)。
      // 之前恒 8s → 剪辑层把 3s 设计的爆发镜整段拼成 8s 慢镜;现在让设计时长一路传到 composer 裁切。
      const designedDur = (shot as any)?.duration;
      const clipDuration = designedDur && designedDur > 0 ? Math.max(2, Math.min(designedDur, 8)) : 8;
      const clip = { shotNumber: board.shotNumber, videoUrl, duration: clipDuration, status: isValidVideoUrl(videoUrl) ? 'completed' as const : 'error' as const, nativeAudio: clipNativeAudio };

      // v2.9 P1 Keyframes: 异步抽末帧存进 shotLastFrames,下一 shot 开始时会读它作参考图
      // fire-and-forget —— 抽帧耗时 ~0.5s,不阻塞主推理流,失败也不影响本 shot 结果
      if (videoUrl && (videoUrl.startsWith('http') || videoUrl.startsWith('/api/serve-file'))) {
        const shotNo = board.shotNumber ?? (i + 1);
        void extractLastFrame(videoUrl)
          .then((frameUrl) => {
            if (frameUrl) {
              this.shotLastFrames.set(shotNo, frameUrl);
              console.log(`[P1-Keyframes] Shot ${shotNo} last frame cached → ${frameUrl.slice(0, 60)}...`);
            }
          })
          .catch((e) => {
            console.warn(`[P1-Keyframes] Shot ${shotNo} extract failed:`, e instanceof Error ? e.message : e);
          });

        // v2.11 #3 智能插帧:每 3 shots 刷新一次全局风格锚点(中间帧)
        // shot 1/4/7/... 触发,shot 1 设首次基准,后面覆盖做 drift correction
        const shouldRefreshAnchor = (shotNo === 1) || (shotNo % 3 === 1);
        if (shouldRefreshAnchor) {
          void extractMiddleFrame(videoUrl)
            .then((frameUrl) => {
              if (frameUrl) {
                const isFirst = !this.globalAnchorFrame;
                this.globalAnchorFrame = frameUrl;
                console.log(`[v2.11-GlobalAnchor] ${isFirst ? 'initialized' : 'refreshed'} from shot ${shotNo}: ${frameUrl.slice(0, 60)}...`);
                this.emit('consistencyStatus', {
                  shotNumber: shotNo,
                  type: 'globalAnchorSet',
                  anchorUrl: frameUrl,
                });
              }
            })
            .catch((e) => {
              console.warn(`[v2.11-GlobalAnchor] Shot ${shotNo} middle frame failed:`, e instanceof Error ? e.message : e);
            });
        }
      }

      // 逐条推送：每生成一个视频就立即通知前端
      this.emit('videoClip', clip);
      if (videoUrl) {
        this.emit('agentTalk', {
          role: AgentRole.VIDEO_PRODUCER,
          text: `✅ 镜头 ${board.shotNumber}/${storyboards.length} 生成完成`
        });
      }
      return clip;
    };

    // ═══ 并发调度器：最多同时 CONCURRENCY 路 ═══
    const videos: VideoClip[] = new Array(storyboards.length);
    let completedCount = 0;
    const queue = storyboards.map((board, i) => ({ board, i }));
    const workers: Promise<void>[] = [];

    for (let w = 0; w < Math.min(CONCURRENCY, queue.length); w++) {
      workers.push((async () => {
        while (queue.length > 0) {
          const task = queue.shift();
          if (!task) break;
          const { board, i } = task;
          try {
            videos[i] = await generateSingleVideo(board, i);
          } catch (e) {
            console.error(`[Video] Shot ${board.shotNumber} generation error:`, e);
            // v12.310:这条异常路径此前**只写空 URL、不发任何错误事件** —— 与 legacyVideoGen 的
            // all-engines-failed 分支不对称(那边会 emit pipelineError)。于是进度条照常前进,
            // UI 在二十多秒的重试扫描启动前**看不到任何异常**;若重试也落到这条路径,
            // 就一直「静默失败」下去,最后还打印「视频全部生成完毕」。补上同样的错误事件。
            try {
              this.emit('pipelineError', {
                shotNumber: board.shotNumber,
                message: e instanceof Error ? e.message : String(e),
                retryable: true,
              });
            } catch { /* 事件发送失败不该再拖垮生成循环 */ }
            // v12.422:此前失败占位记 `duration: 8` —— 一个 videoUrl 为空的失败镜,
            // 在时间线上却标着 8 秒。下游按时长排轨、算总长、估成本时都会把它算进去。
            // 失败就是失败,时长记 0;空 videoUrl 才是「这一镜没出来」的判据。
            videos[i] = { shotNumber: board.shotNumber, videoUrl: '', duration: 0, status: 'error' as const };
          }
          completedCount++;
          this.update(AgentRole.VIDEO_PRODUCER, { progress: Math.round((completedCount / storyboards.length) * 100) });
        }
      })());
    }
    await Promise.all(workers);

    // ═══ 失败镜头二次重试（2026-04-20 重构：三级策略，显著降低 Ken Burns 兜底率）═══
    //
    // 重试通常是以下原因之一:
    //   (a) 上游 pool 饱和 (429/503/pre_consume_token_quota_failed) — 等 20s 再试同引擎
    //   (b) first_frame_image 被 reject (NSFW/尺寸/格式) — 剥离首帧做纯 T2V
    //   (c) prompt 敏感词/过长 — 用净化后的超简提示词
    //
    // 策略:
    //   Pass-A: 等 20s,用 shot 自己的 storyboard 图做 I2V(Veo 优先) — 扛住瞬时饱和
    //   Pass-B: 剥离首帧,纯 T2V 简化 prompt,duration=5(更容易过审) — 扛住图片/时长问题
    //   Pass-C: 还不行才交给后面的 Ken Burns animatic 兜底
    const failedVideos = videos.filter(v => !isValidVideoUrl(v.videoUrl));
    if (failedVideos.length > 0) {
      this.emit('agentTalk', {
        role: AgentRole.VIDEO_PRODUCER,
        text: `🔄 ${failedVideos.length} 个镜头生成失败，启动三级重试策略...`
      });

      // 重试也并发（最多 2 路）
      const retryQueue = [...failedVideos];
      const retryWorkers: Promise<void>[] = [];
      for (let w = 0; w < Math.min(CONCURRENCY, retryQueue.length); w++) {
        retryWorkers.push((async () => {
          while (retryQueue.length > 0) {
            const failedVideo = retryQueue.shift();
            if (!failedVideo) break;
            const shot = script?.shots?.find(s => s.shotNumber === failedVideo.shotNumber);
            const board = storyboards.find(b => b.shotNumber === failedVideo.shotNumber);

            // ★ 修正: 使用该 shot 自己的 storyboard 图, 而不是"第一个场景图"
            const ownStoryboardImage = board?.imageUrl && !board.imageUrl.startsWith('data:') && board.imageUrl.startsWith('http')
              ? board.imageUrl : '';
            const retryFirstFrame = ownStoryboardImage || Array.from(sceneUrlMap.values())[0] || '';

            // 简化但保留情绪 & 风格的 prompt
            const simplePrompt = (shot?.sceneDescription || 'cinematic scene').slice(0, 400)
              + (shot?.emotion ? `, ${shot.emotion} mood` : '')
              + (this.styleKeywords ? `, ${this.styleKeywords}` : '')
              + ', cinematic quality, smooth animation';

            // 等 20s 让上游池恢复 (典型 pool saturation 15-30s 自愈)
            await sleep(20_000);

            let rescued = false;

            // ───── Pass-A: Veo 优先 I2V (用 shot 自己的首帧) ─────
            const passAEngines: Array<{ name: string; gen: () => Promise<string> }> = [];
            if (this.veoService) passAEngines.push({
              name: 'Veo',
              gen: () => this.veoService!.generateVideo(retryFirstFrame, simplePrompt, { duration: 5, aspectRatio: this.videoAspect() }),
            });
            if (this.minimaxService?.isVideoAvailable()) passAEngines.push({
              name: 'Minimax',
              gen: () => this.minimaxService!.generateVideo(retryFirstFrame, simplePrompt, { aspectRatio: this.videoAspect() }),
            });
            if (this.klingService) passAEngines.push({
              name: 'Kling',
              gen: () => this.klingService!.generateVideo(retryFirstFrame, simplePrompt, { duration: 5, aspectRatio: this.videoAspect() }),
            });

            for (const engine of passAEngines) {
              try {
                const retryUrl = await engine.gen();
                if (retryUrl && isValidVideoUrl(retryUrl)) {
                  failedVideo.videoUrl = retryUrl;
                  failedVideo.status = 'completed';
                  this.emit('videoClip', failedVideo);
                  this.emit('agentTalk', {
                    role: AgentRole.VIDEO_PRODUCER,
                    text: `✅ 镜头 ${failedVideo.shotNumber} 通过 ${engine.name} Pass-A 重试成功`,
                  });
                  rescued = true;
                  break;
                }
              } catch (e) {
                console.error(`[Video-Retry-A] Shot ${failedVideo.shotNumber} ${engine.name}:`, e instanceof Error ? e.message.slice(0, 80) : '');
              }
            }

            if (rescued || this.creationRequirements?.lead) continue;

            // ───── Pass-B: 剥离首帧,纯 T2V,5s 短时长 (扛住图片/长度问题) ─────
            this.emit('agentTalk', {
              role: AgentRole.VIDEO_PRODUCER,
              text: `🔁 镜头 ${failedVideo.shotNumber} Pass-A 全败，尝试纯文本生视频（无首帧）...`,
            });

            // T2V 时用更紧凑的 prompt,只保留核心场景 + 动作 + 风格
            const t2vPrompt = [
              shot?.sceneDescription?.slice(0, 200),
              shot?.action?.slice(0, 100),
              shot?.emotion,
              this.styleKeywords,
              'cinematic, smooth motion',
            ].filter(Boolean).join(', ');

            const passBEngines: Array<{ name: string; gen: () => Promise<string> }> = [];
            if (this.veoService) passBEngines.push({
              name: 'Veo-T2V',
              gen: () => this.veoService!.generateVideoFromText(t2vPrompt, { duration: 5, aspectRatio: this.videoAspect() }),
            });
            if (this.minimaxService?.isVideoAvailable()) passBEngines.push({
              name: 'Minimax-T2V',
              gen: () => this.minimaxService!.generateVideo('', t2vPrompt, { aspectRatio: this.videoAspect() }), // 空首帧 → Hailuo-2.3 纯文生
            });
            // v2.12: Hailuo-2.3-Fast 是 Minimax 的低质快速版,日额度独立于标准 Hailuo-2.3。
            // 排在 Kling 之前 —— Fast 通常仍比 Kling 跑得动且与 Hailuo-2.3 共账户管理,
            // 标准 Hailuo 用满后用同一家的 Fast 比换 Kling 更可控(成本/响应/失败率)。
            // 仍排在 Ken Burns 静帧之前,保证只在所有真视频引擎都失败时才掉到 animatic。
            if (this.minimaxService?.isVideoAvailable()) passBEngines.push({
              name: 'Minimax-Hailuo-Fast',
              // v12.148:Fast 已是 i2v-only(纯文生 2013)—— Pass-A 的首帧仍在作用域,带上;
              // 无首帧时仍纯文生(诚实失败进 Kling/Ken Burns)。
              gen: () => this.minimaxService!.generateVideoFast(t2vPrompt, { duration: 5, firstFrameImage: retryFirstFrame || undefined }),
            });
            if (this.klingService) passBEngines.push({
              name: 'Kling-T2V',
              gen: () => this.klingService!.generateVideo('', t2vPrompt, { duration: 5, aspectRatio: this.videoAspect() }),
            });

            for (const engine of passBEngines) {
              try {
                const retryUrl = await engine.gen();
                if (retryUrl && isValidVideoUrl(retryUrl)) {
                  failedVideo.videoUrl = retryUrl;
                  failedVideo.status = 'completed';
                  this.emit('videoClip', failedVideo);
                  this.emit('agentTalk', {
                    role: AgentRole.VIDEO_PRODUCER,
                    text: `✅ 镜头 ${failedVideo.shotNumber} 通过 ${engine.name} Pass-B 救回`,
                  });
                  rescued = true;
                  break;
                }
              } catch (e) {
                console.error(`[Video-Retry-B] Shot ${failedVideo.shotNumber} ${engine.name}:`, e instanceof Error ? e.message.slice(0, 80) : '');
              }
            }

            // Pass-C 由后面的 Ken Burns animatic 兜底处理
          }
        })());
      }
      await Promise.all(retryWorkers);
    }

    // ═══ 终极降级：animatic 滞帧式成片 ═══
    // 当上游所有视频引擎都饱和/不可用时（典型场景：qingyuntop video pool 全部 saturated），
    // 把对应分镜图做成 Ken Burns 缓推/缓拉的 mp4，让用户至少能拿到一段可看的 animatic 成片，
    // 而不是看到 7/7 镜头全失败。这个降级**只在重试也失败之后**才会触发。
    const stillFailing = videos.filter(v => !isValidVideoUrl(v.videoUrl));
    if (stillFailing.length > 0 && !this.creationRequirements?.animation) {
      this.emit('agentTalk', {
        role: AgentRole.VIDEO_PRODUCER,
        text: `⚠️ 上游视频池在饱和中（${stillFailing.length}/${videos.length} 镜头），已自动降级为 animatic 滞帧式成片：使用分镜图 + Ken Burns 缓慢推拉，保证产出可看 🎞️`
      });

      try {
        const { stillFrameToVideo } = await import('./video-composer');
        for (let i = 0; i < stillFailing.length; i++) {
          const fv = stillFailing[i];
          // 找到对应的分镜图
          const board = storyboards.find(b => b.shotNumber === fv.shotNumber);
          const stillImage = board?.imageUrl;
          if (!stillImage || !hasStoryboardImage(stillImage)) {
            console.warn(`[Animatic] Shot ${fv.shotNumber} has no storyboard image, skipping`);
            continue;
          }
          try {
            // v12.151:方向优先跟随该镜运镜设计(与 v12.146 情绪运镜联动,降级片也有镜头语言);
            // 无运镜/归一失败 → 原轮换兜底(连续静帧不至于同一种运动)。
            const { movementToKenBurns } = await import('@/lib/emotion-camera');
            const shotMove = (script as any)?.shots?.find((sh: any) => sh.shotNumber === fv.shotNumber)?.cameraMovement;
            const dir: 'in' | 'out' | 'pan' = movementToKenBurns(shotMove)
              ?? (['in', 'out', 'pan'] as const)[i % 3];
            const localMp4 = await stillFrameToVideo(stillImage, fv.duration || 8, undefined, dir, (await import('@/lib/video-reframe')).dimsForAspect(this.aspect)); // v12.467:占位片跟项目画幅(缺省是 1280x720)
            fv.status = 'completed';
            fv.videoUrl = `${serveFilePathUrl(localMp4)}`;
            (fv as any).isAnimatic = true;
            this.emit('videoClip', fv);
            this.emit('agentTalk', {
              role: AgentRole.VIDEO_PRODUCER,
              text: `🎞️ 镜头 ${fv.shotNumber} 已降级为 animatic（${dir === 'in' ? '缓推' : dir === 'out' ? '缓拉' : '横移'}）`
            });
          } catch (e) {
            console.error(`[Animatic] Shot ${fv.shotNumber} fallback failed:`, e instanceof Error ? e.message : e);
          }
        }
      } catch (e) {
        console.error('[Animatic] stillFrameToVideo import failed:', e);
      }
    }

    // ═══ 关键帧封面图提取（可选，不阻塞管线）═══
    const validClips = videos.filter(v => isValidVideoUrl(v.videoUrl));
    if (validClips.length > 0) {
      this.update(AgentRole.VIDEO_PRODUCER, { currentTask: '提取关键帧封面图...', progress: 95 });
      this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `正在为 ${validClips.length} 段视频提取封面图 📸` });
      try {
        const { extractKeyFrames } = await import('./video-composer');
        const keyFrames = await extractKeyFrames(
          validClips.map(v => ({ shotNumber: v.shotNumber || 0, videoUrl: v.videoUrl })),
          (current, total) => {
            this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `提取关键帧 ${current}/${total}...` });
          }
        );

        for (const kf of keyFrames) {
          const video = videos.find(v => v.shotNumber === kf.shotNumber);
          if (video) {
            if (kf.sourceDurationSeconds) {
              video.sourceDurationSeconds = kf.sourceDurationSeconds;
              video.duration = kf.sourceDurationSeconds;
            }
            video.coverImageUrl = `${serveFilePathUrl(kf.coverImagePath)}`;
          }
        }

        if (keyFrames.length > 0) {
          this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `已提取 ${keyFrames.length} 张关键帧封面图 ✅` });
          this.emit('coverImages', keyFrames.map(kf => ({
            shotNumber: kf.shotNumber,
            coverImageUrl: `${serveFilePathUrl(kf.coverImagePath)}`,
          })));
        }
      } catch (e) {
        console.error('[VideoProducer] Key frame extraction failed (non-fatal):', e);
        this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: '⚠️ 关键帧提取跳过，不影响视频' });
      }
    } else {
      console.log('[VideoProducer] No valid video URLs for key frame extraction, skipping');
    }

    this.update(AgentRole.VIDEO_PRODUCER, { status: 'completed', progress: 100, output: videos });
    this.emit('agentTalk', { role: AgentRole.VIDEO_PRODUCER, text: `可用视频 ${validClips.length}/${videos.length} 镜（含示意片）` });
    return videos;
  }

  // ══════════════════════════════════════
  // 剪辑师（专业节奏策略）
  // ══════════════════════════════════════
  async runEditor(videos: VideoClip[], script: Script, opts?: { projectId?: string }): Promise<EditResult> {
    // v12.262:实现抽到 editor-agent(ctx 即 this)。v13.13:opts.projectId 只用来取成片帧率,不改 this.projectId。
    return runEditorAgent(this as unknown as EditorAgentCtx, videos, script, opts);
  }

  async runDirectorReview(script: Script, videos: VideoClip[], editResult?: EditResult, storyboards?: Storyboard[]): Promise<DirectorReview> {
    // 制片人负责最终审核（替代原来的导演审核角色）
    this.update(AgentRole.PRODUCER, { status: 'thinking', currentTask: '100分制全面审核', progress: 10 });
    this.emit('agentTalk', { role: AgentRole.PRODUCER, text: '让我仔细看看成片效果...🧐' });

    let review: any;

    // ═══ v2.7: 制片人专业评审上下文 — 确定性计算(无 LLM 幻觉)═══
    // 1) Character Bible 渲染为 prompt 块
    // 2) Continuity Audit — 6 维连贯性审核(时间/天气/服装等)
    // 3) Asset Ledger — 资产台账(character/scene/storyboard/video/dialogue/music)
    // 4) Rhythm Validator — 按流派 ASL 基准验证节奏
    // 5) Runtime Budget — 三幕时长配比验证
    const shotsWithDuration = (script.shots || []).map((s: any) => ({
      shotNumber: s.shotNumber,
      act: s.act,
      duration_s: s.duration ?? s.duration_s ?? 3,
    }));
    const totalDurationSec = editResult?.totalDuration
      ?? shotsWithDuration.reduce((a: number, s: any) => a + (s.duration_s || 3), 0);

    const continuityFlags = runContinuityAudit(
      (script.shots || []) as any,
      this.characterBible,
    );
    const assetLedger = buildAssetLedger(
      script,
      (storyboards || [])
        .filter((b): b is Storyboard & { shotNumber: number } => typeof b.shotNumber === 'number')
        .map((b) => ({ shotNumber: b.shotNumber, imageUrl: b.imageUrl, approved: true })),
      videos
        .filter((v): v is VideoClip & { shotNumber: number } => typeof v.shotNumber === 'number')
        .map((v) => ({ shotNumber: v.shotNumber, videoUrl: v.videoUrl })),
      this.characterAppearanceMap,
    );
    const rhythmReport = validateRhythm(shotsWithDuration, this.genre || 'drama');
    const runtimeReport = validateRuntimeBudget(shotsWithDuration, totalDurationSec);
    const producerContext = buildProducerEvaluationContext({
      characterBible: this.characterBible,
      continuityFlags,
      assetLedger,
      rhythmReport,
      runtimeReport,
    });
    const characterBibleBlock = renderCharacterBibleBlock(this.characterBible);

    if (this.openai) {
      this.update(AgentRole.PRODUCER, { progress: 40 });
      const { getDirectorReviewPrompt } = await import('@/lib/mckee-skill');
      const context = `
剧本标题：${script.title}
剧本简介：${script.synopsis}
镜头数量：${script.shots?.length || 0}
视频数量：${videos.length}
成功生成的视频：${videos.filter(v => v.videoUrl && !v.videoUrl.startsWith('data:')).length}
失败的视频：${videos.filter(v => !v.videoUrl || v.videoUrl.startsWith('data:')).length}
总时长：${editResult?.totalDuration || '未知'}秒
镜头详情：${JSON.stringify(script.shots?.map(s => ({ shot: s.shotNumber, emotion: s.emotion, action: s.action })))}
${characterBibleBlock}${producerContext}
`;
      const raw = await this.callLLM(getDirectorReviewPrompt(), context);
      this.update(AgentRole.PRODUCER, { progress: 80 });
      try {
        // v2.18.1: robustJsonParse, raw 也可能带 markdown fence / 全角引号
        const parsedReview = robustJsonParse(raw);
        if (!parsedReview || typeof parsedReview !== 'object') {
          throw new Error('director-review: robustJsonParse 失败');
        }
        review = parsedReview;
        review.id = `review-${Date.now()}`;
        review.status = review.passed ? 'passed' : 'pending';
        review.createdAt = new Date().toISOString();
      } catch {
        review = this.fallbackReview(videos);
      }
    } else {
      await sleep(2000);
      review = this.fallbackReview(videos);
    }

    // ═══ v2.7: 把确定性计算报告附到 review 对象上,供下游使用 ═══
    // 即使 LLM 忽略了 producerContext,这些硬指标也不会丢失
    review.producerReports = {
      continuityFlags,
      assetLedger,
      rhythmReport,
      runtimeReport,
      characterBibleSize: this.characterBible.length,
    };
    // Continuity critical flags 作为 items 追加进去,触发 executeReviewFeedback 闭环
    if (continuityFlags.length > 0) {
      const criticalFlags = continuityFlags.filter((f) => f.severity === 'critical' || f.severity === 'major');
      if (criticalFlags.length > 0) {
        review.items = review.items || [];
        criticalFlags.forEach((f) => {
          review.items.push({
            shotNumber: f.shotNumber,
            targetRole: 'storyboard',
            stage: 'storyboard',
            issue: `[连贯性 ${f.dimension}] ${f.description}`,
            suggestion: f.fix,
            severity: f.severity,
            dimension: 'continuity',
          });
        });
      }
    }

    this.update(AgentRole.PRODUCER, { status: 'completed', progress: 100, output: review });

    const emoji = review.overallScore >= 80 ? '👍' : review.overallScore >= 70 ? '🤔' : '😤';
    const extras: string[] = [];
    if (continuityFlags.length) extras.push(`🔗 连贯性 ${continuityFlags.length} 项`);
    if (rhythmReport.verdict !== 'on-target') extras.push(`⏱ 节奏 ${rhythmReport.verdict}`);
    if (runtimeReport.warnings.length) extras.push(`⏳ 时长偏离`);
    const extraStr = extras.length ? `\n  ${extras.join(' · ')}` : '';
    this.emit('agentTalk', { role: AgentRole.PRODUCER, text: `审核完成！${review.overallScore}/100分 ${emoji}\n${review.summary}${extraStr}` });

    return review;
  }

  private fallbackReview(videos: VideoClip[]): DirectorReview {
    const failed = videos.filter(v => !v.videoUrl || v.videoUrl.startsWith('data:'));
    const total = videos.length || 1;
    const failRate = failed.length / total;
    // 更严格的评分：任何失败镜头都大幅扣分（1个=-10，2个=-22，3个=-36）
    const score = Math.max(40, Math.round(90 - failed.length * (10 + failed.length * 2)));
    // 只要有失败镜头就不通过（强制进入重试循环）
    const passed = failed.length === 0 && score >= 70;
    return {
      id: `review-${Date.now()}`,
      overallScore: score,
      summary: failed.length === 0
        ? '整体质量良好，视频全部成功生成。'
        : `有${failed.length}/${total}个视频未成功生成（失败率${Math.round(failRate * 100)}%），必须重新制作。`,
      dimensions: {
        narrative: { score: 16, comment: '叙事结构完整' },
        characterDepth: { score: 14, comment: '角色刻画基本到位' },
        sensoryDensity: { score: 10, comment: '感官细节待丰富' },
        visualQuality: { score: failed.length === 0 ? 12 : Math.max(3, 12 - failed.length * 3), comment: failed.length > 0 ? `${failed.length}个镜头生成失败` : '视觉质量达标' },
        pacing: { score: 12, comment: '节奏尚可' },
        audioVisual: { score: 8, comment: '音画配合待优化' },
      },
      items: failed.map(v => ({
        shotNumber: v.shotNumber, targetRole: AgentRole.VIDEO_PRODUCER,
        stage: 'video',
        issue: `镜头${v.shotNumber}视频未成功生成，画面为空白`,
        suggestion: '使用简化提示词 + 备用引擎重新生成',
        severity: 'critical' as const, dimension: 'visualQuality',
      })),
      passed,
      status: passed ? 'passed' : 'pending',
      createdAt: new Date().toISOString(),
    };
  }

  // ══════════════════════════════════════
  // 导演闭环：自动执行改进
  // ══════════════════════════════════════
  async executeReviewFeedback(review: any, script: Script, storyboards: Storyboard[], videos: VideoClip[]): Promise<{ storyboards: Storyboard[]; videos: VideoClip[] }> {
    const updated = { storyboards: [...storyboards], videos: [...videos] };

    // 只处理 critical 和 major 级别的问题
    const actionableItems = (review.items || []).filter(
      (item: any) => item.severity === 'critical' || item.severity === 'major'
    );

    if (actionableItems.length === 0) return updated;

    this.emit('agentTalk', {
      role: AgentRole.PRODUCER,
      text: `🔍 发现 ${actionableItems.length} 个需要修复的问题，正在按环节归因并重新生成...`
    });

    // 按环节分组处理
    const videoItems = actionableItems.filter((item: any) =>
      item.stage === 'video' || item.targetRole === AgentRole.VIDEO_PRODUCER || item.targetRole === 'video_producer'
    );
    const storyboardItems = actionableItems.filter((item: any) =>
      item.stage === 'storyboard' || item.targetRole === AgentRole.STORYBOARD || item.targetRole === 'storyboard'
    );

    // 1. 修复分镜问题
    for (const item of storyboardItems) {
      if (!item.shotNumber) continue;
      this.update(AgentRole.STORYBOARD, { status: 'working', currentTask: `优化第 ${item.shotNumber} 镜分镜`, progress: 0 });
      this.emit('agentTalk', {
        role: AgentRole.STORYBOARD,
        text: `🔧 镜头 ${item.shotNumber} 分镜问题：${(item.issue || '').slice(0, 40)}，正在重新生成...`
      });
      const shot = script.shots?.find(s => s.shotNumber === item.shotNumber);
      if (shot) {
        try {
          const prompt = await (await import('@/lib/project-format-store')).withColorSpace(this.projectId, getStoryboardVisualPrompt(`${shot.sceneDescription}, ${item.suggestion}`, this.styleKeywords)); // v12.466
          // 重画也要带这一镜的人和全片画风 —— 原来一张参考图都不给,审片一重做人就换了
          const { names, ...known } = await loadShotCast(this.projectId, item.shotNumber, { script, protagonistName: this.characterAnchors?.[0]?.name });
          const people = storyboardCrefs(names, this.cast(known));
          const imageUrl = await this.generateImage(prompt, { aspectRatio: this.aspect || '16:9', label: `Shot ${item.shotNumber} v2`, cref: people.cref, cw: people.cw, sref: this.styleAnchorImageUrl || undefined, referenceImages: people.extras });
          const idx = updated.storyboards.findIndex(s => s.shotNumber === item.shotNumber);
          if (idx >= 0 && hasStoryboardImage(imageUrl)) updated.storyboards[idx] = { ...updated.storyboards[idx], imageUrl, prompt };
        } catch (e) {
          console.error(`[Review] Re-gen storyboard ${item.shotNumber} failed:`, e);
        }
      }
      this.update(AgentRole.STORYBOARD, { status: 'completed', progress: 100 });
    }

    // 2. 修复视频问题（含因分镜更新而级联重生成的视频）
    const videoShotsToRegen = new Set<number>();
    for (const item of videoItems) {
      if (item.shotNumber) videoShotsToRegen.add(item.shotNumber);
    }
    // 分镜更新的镜头也需要重新生成视频
    for (const item of storyboardItems) {
      if (item.shotNumber) videoShotsToRegen.add(item.shotNumber);
    }

    for (const shotNumber of videoShotsToRegen) {
      this.update(AgentRole.VIDEO_PRODUCER, { status: 'working', currentTask: `重新生成第 ${shotNumber} 镜视频`, progress: 0 });
      const board = updated.storyboards.find(s => s.shotNumber === shotNumber);
      if (!board) continue;

      const issueItem = videoItems.find((item: any) => item.shotNumber === shotNumber);
      if (issueItem) {
        this.emit('agentTalk', {
          role: AgentRole.VIDEO_PRODUCER,
          text: `🔧 镜头 ${shotNumber} 视频问题：${(issueItem.issue || '').slice(0, 40)}，重新生成...`
        });
      }

      try {
        let videoUrl: string = '';
        if (this.veoService) {
          // v12.422:第三处写死的 8 秒。v12.409 修了主 switch 那处、本版修了 plugin-chain 那处,
          // 这条**再生成**路径又是一处 —— 同一个错在这个函数里并排躺着三份。
          // 这次由 tests/v12-422 逐处扫,而不是靠人记得都改到。
          videoUrl = await this.veoService.generateVideo(board.imageUrl, toPlainPrompt(board.prompt), { // v12.472:分镜提示词转纯文本再给视频引擎
            duration: Math.max(1, Math.round(Number(script?.shots?.find((x: any) => x.shotNumber === shotNumber)?.duration) || 8)),
            aspectRatio: this.videoAspect(),
          });
        } else if (this.minimaxService) {
          // v2.14 P0.1: 把所有 lockedCharacters 转成 S2V multi-subject, 不再只用 primaryCharacterRef 单图
          const { names, ...known } = await loadShotCast(this.projectId, shotNumber, { script, protagonistName: this.characterAnchors?.[0]?.name });
          const subjectRefs = this.getLockedSubjectReferences(names, known), absent = primaryAbsentFromShot(names, { lockedCharacters: this.lockedCharacters, primaryRef: this.primaryCharacterRef, ...known });
          const ref = await refVideoOptsForShot(this.projectId, shotNumber, (e) => this.onRefVideo(e), () => this.reportRefUsage('minimax', subjectRefs, shotNumber)); // v12.447/448:重生也报
          videoUrl = await this.minimaxService.generateVideo(board.imageUrl, toPlainPrompt(board.prompt), { ...ref, // v12.472:同上
            aspectRatio: this.videoAspect(), // v12.14.0 横竖屏
            subjectReferenceUrl: subjectRefs[0]?.imageUrl || (absent ? undefined : this.primaryCharacterRef || undefined),
            subjectReferences: subjectRefs.length > 0 ? subjectRefs : undefined,
          });
        } else {
          continue;
        }
        const idx = updated.videos.findIndex(v => v.shotNumber === shotNumber);
        if (idx >= 0 && isValidVideoUrl(videoUrl) && videoUrl !== updated.videos[idx].videoUrl) {
          updated.videos[idx] = { ...updated.videos[idx], videoUrl, sourceDurationSeconds: undefined, coverImageUrl: undefined, nativeAudio: false, status: 'completed' };
        }
      } catch (e) {
        console.error(`[Review] Re-gen video ${shotNumber} failed:`, e);
      }
      this.update(AgentRole.VIDEO_PRODUCER, { status: 'completed', progress: 100 });
    }

    const changed = new Set([
      ...updated.storyboards.filter((s, i) => s.imageUrl !== storyboards[i].imageUrl).map(s => s.shotNumber),
      ...updated.videos.filter((v, i) => v.videoUrl !== videos[i].videoUrl).map(v => v.shotNumber),
    ]);
    const regenCount = changed.size;
    this.emit('agentTalk', {
      role: AgentRole.PRODUCER,
      text: `✅ 已修复 ${regenCount} 个问题镜头，准备二次审核`
    });

    return updated;
  }

  // 单个分镜重生成（优先 Veo 3.1）
  async regenerateShot(shotNumber: number, storyboard: Storyboard, options?: { duration?: number; videoProvider?: string; tailFrameUrl?: string; projectId?: string }): Promise<VideoClip> {
    this.update(AgentRole.VIDEO_PRODUCER, { status: 'working', currentTask: `重新生成第 ${shotNumber} 镜`, progress: 0 });
    let videoUrl: string;
    const provider = options?.videoProvider || 'veo';
    // v12.440:单镜重生也带导演台站位。修前这里直接用 storyboard.prompt,导演台摆的位与朝向对重生完全无效。
    // projectId 走参数显式传入(路由不调 setProjectId —— 那会连带改变评分回写等其它行为)。
    const { withStageDirective } = await import('@/lib/stage-scene-store');
    const videoPrompt = await withStageDirective(options?.projectId || this.projectId, shotNumber, toPlainPrompt(storyboard.prompt)); // v12.472:分镜提示词是给 MJ 出图的(v12.471 前的竖屏分镜也写着 --ar 16:9),四个视频引擎都只收纯文本

    // 这一镜是谁就锁谁(原来把全部锁定角色都送去,而 MiniMax 只锁第 1 个 —— 配角的镜头锁的是主角的脸)
    const { names, ...known } = await loadShotCast(options?.projectId || this.projectId, shotNumber);
    const subjectRefs = this.getLockedSubjectReferences(names, known), absent = primaryAbsentFromShot(names, { lockedCharacters: this.lockedCharacters, primaryRef: this.primaryCharacterRef, ...known });
    const minimaxOpts = {
      aspectRatio: this.videoAspect(), // v12.14.0 横竖屏
      subjectReferenceUrl: subjectRefs[0]?.imageUrl || (absent ? undefined : this.primaryCharacterRef || undefined),
      subjectReferences: subjectRefs.length > 0 ? subjectRefs : undefined,
    };
    // v12.154:首帧过引擎通道 —— 站内 serve-file/过期风险 URL 转 base64(MiniMax/Kling 官方均收);
    // 转不了(无本地文件)保持原 URL 让引擎自取,失败自然进下一档。
    const { toEngineImage } = await import('@/lib/first-frame');
    const engineFrame = toEngineImage(storyboard.imageUrl) || storyboard.imageUrl;
    const duration = options?.duration || 8;

    // v12.154:真引擎链(此前无 Kling;且末档把分镜图当视频谎报 completed)
    // v12.156:链序与主管线统一(显式 provider > env VIDEO_ENGINE_ORDER > Veo 默认)
    const { resolveEngineOrder, parseEngineOrderEnv } = await import('@/lib/engine-order');
    // v12.348:**happyhorse 原本不在这个表里**,尽管 v12.272 已接入、日志还打着
    // 「HappyHorse: ON」、`engine-order` 也认这个名字。后果:单镜重生时显式指定
    // `videoProvider: 'happyhorse'` → `has('happyhorse')` 为假 → **显式选择被静默忽略**,
    // 回落到 env 链序(可灵打头)。实测就是这么发现的:指定了 happyhorse,日志里
    // 每一镜仍先撞可灵的余额墙。主管线那条路径一直是把 happyhorse push 进去的 ——
    // 两条路不对称,而不对称的那条没人看。
    const availForRegen = ([
      this.veoService && 'veo', this.minimaxService && 'minimax', this.klingService && 'kling',
      (this.happyhorseService && happyHorseAspectSupported(this.videoAspect())) && 'happyhorse', (await import('@/services/modelhub.service')).hasModelHub() && 'modelhub',
    ].filter(Boolean)) as Array<'veo' | 'minimax' | 'kling' | 'happyhorse' | 'modelhub'>;

    // 显式指定了一个**当前不可用**的引擎时,原来只是悄悄换一个跑 —— 用户拿到的结果
    // 与他选的引擎无关,却没有任何提示。这类静默回落是最难排查的一种。
    const _explicit = (provider || '').toLowerCase().replace('keling', 'kling').replace('hh', 'happyhorse');
    if (_explicit && !availForRegen.includes(_explicit as never)) {
      console.warn(`[Regenerate] 显式指定的引擎「${_explicit}」当前不可用(未配置/画幅不支持),已回落到链序 ${availForRegen.join(' → ')}`);
    }
    const regenOrder = resolveEngineOrder(provider, availForRegen, parseEngineOrderEnv(process.env.VIDEO_ENGINE_ORDER));
    const genByEngine: Record<string, () => Promise<string>> = {
      veo: () => this.veoService!.generateVideo(engineFrame, videoPrompt, { duration, aspectRatio: this.videoAspect() }),
      minimax: async () => { // v12.447:报在闭包里 —— 真轮到 MiniMax 才报;v12.448 参考视频同理
        const ref = await refVideoOptsForShot(options?.projectId || this.projectId, shotNumber, (e) => this.onRefVideo(e), () => this.reportRefUsage('minimax', subjectRefs, shotNumber));
        return this.minimaxService!.generateVideo(engineFrame, videoPrompt, { ...minimaxOpts, ...ref });
      },
      // v12.348:与主管线同参 —— 有首帧走 i2v,否则 t2v。
      happyhorse: () => this.happyhorseService!.generateVideo(videoPrompt, {
        imageUrl: engineFrame && engineFrame.startsWith('http') ? engineFrame : undefined,
        aspectRatio: this.videoAspect() as any,
        duration,
      }),
      kling: async () => {
        // v12.197:显式尾帧 → 首尾帧融合(锁切镜构图);没有尾帧:先带角色图(KLING_ELEMENTS=1 时),再单图 i2v
        const tailImg = options?.tailFrameUrl ? toEngineImage(options.tailFrameUrl) : null;
        if (tailImg) return this.klingService!.generateFirstLastFrame(engineFrame, tailImg, videoPrompt, { duration: Math.min(duration, 10) });
        const o = { duration: Math.min(duration, 10), aspectRatio: this.videoAspect() as any };
        return (await klingWithCharacters(this.klingService!, engineFrame, subjectRefs, videoPrompt, o)) || this.klingService!.generateVideo(engineFrame, videoPrompt, o);
      },
      modelhub: async () => (await import('@/services/modelhub.service')).getModelHubService()!.generateVideo(videoPrompt, { ...(await refVideoOptsForShot(options?.projectId || this.projectId, shotNumber, (e) => this.onRefVideo(e))), imageUrl: engineFrame || undefined, tailImageUrl: (options?.tailFrameUrl && toEngineImage(options.tailFrameUrl)) || undefined, aspectRatio: this.videoAspect(), duration }), // 首帧+显式尾帧 → first_last_frames;有分镜参考视频则走全能参考
    };
    const attempts = (await import('@/lib/regen-hermetic')).hermeticRegenAttempts(await (await import('@/lib/regen-registry')).withRegistryRegen(regenOrder.map((e) => ({ name: e, gen: genByEngine[e] })), { billing: { userId: this.userId, projectId: options?.projectId || this.projectId || undefined }, prompt: videoPrompt, frame: engineFrame, subjects: subjectRefs, aspectRatio: this.videoAspect(), durationSec: duration, shotNumber, tailFrame: !!options?.tailFrameUrl, notice: (t: string) => this.refNotice(t) }), { prompt: videoPrompt, durationS: duration, aspect: this.videoAspect() }); // v12.459:MOCK_ENGINES=1 时全封闭;v13.31:配了方舟 Seedance 也进这条链

    let isAnimatic = false;
    videoUrl = '';
    // v12.377:失败原因必须**收集**,不能只打印。
    // 原来每个引擎的报错只 console.error 到 server 的 stdout,而回落成 Ken Burns 时
    // 返回值只有 isAnimatic:true —— 「为什么退化」这条信息到 API 边界就没了。
    // 于是每日重跑脚本只能靠「产出了占位片」倒推「额度耗尽」,进而停掉整轮视频:
    // 一次网络抖动,就能让当天的视频额度一个都用不上。
    const engineFailures: Array<{ engine: string; error: string }> = [];
    for (const a of attempts) {
      try {
        const only = textOnlyNotice(a.name, engineFrame, shotNumber, this.imageRefNotices); if (only) this.refNotice(only);
        videoUrl = await a.gen();
        if (videoUrl && /^(https?:|\/api\/serve-file)/.test(videoUrl)) { console.log(`[Regenerate] Shot ${shotNumber} ✅ ${a.name}`); break; }
        videoUrl = '';
        engineFailures.push({ engine: a.name, error: '返回了空 URL 或非法 URL' });
      } catch (e) {
        // 截断留到 300 字 —— 配额判定要靠报文里的关键词(2056 / balance not enough / 410),
        // 原来的 100 字会把 base_resp 里的 status_msg 切掉,判据也就跟着没了
        const msg = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
        engineFailures.push({ engine: a.name, error: msg });
        console.error(`[Regenerate] ${a.name} failed for shot ${shotNumber}:`, msg.slice(0, 100));
      }
    }
    if (!videoUrl) {
      // 末档:Ken Burns animatic(真视频文件 + 如实标降级),方向跟随该镜运镜(v12.151)
      const { stillFrameToVideo } = await import('./video-composer');
      const { movementToKenBurns } = await import('@/lib/emotion-camera');
      const dir = movementToKenBurns((storyboard as any).cameraMovement || storyboard.prompt) ?? 'in';
      const localMp4 = await stillFrameToVideo(storyboard.imageUrl, duration, undefined, dir, (await import('@/lib/video-reframe')).dimsForAspect(this.aspect)); // v12.467:同上
      videoUrl = `${serveFilePathUrl(localMp4)}`;
      isAnimatic = true;
      console.warn(`[Regenerate] Shot ${shotNumber} 所有引擎失败 → Ken Burns animatic(${dir})`);
    }
    this.update(AgentRole.VIDEO_PRODUCER, { status: 'completed', progress: 100 });
    return {
      shotNumber, videoUrl, duration, status: 'completed', isAnimatic,
      // 只在真降级时带出去;成功时没有「原因」可言
      engineFailures: isAnimatic ? engineFailures : undefined,
    } as VideoClip & { isAnimatic: boolean; engineFailures?: Array<{ engine: string; error: string }> };
  }

  /**
   * Sprint A.4 · 单镜 Cameo 重生 (公开入口, 给 /api/projects/[id]/cameo-retry-storyboard 用)
   *
   * 跟内部 storyboard renderer 走的同一条 generateImage + cameo-retry 链路, 但简化了输入:
   * 调用方只需要给定原 prompt + 原图 + cref, 不需要重建整个 character/scene 上下文。
   *
   * 行为:
   *   1. 用 cref + 加强提示词 + cw 125 重画一次
   *   2. 跑 cameo vision 评分
   *   3. 如果新分数 ≥ 旧分数 → 返回新图; 否则回滚原图
   *   4. 失败时返回原图 (永远不让用户看到更糟的)
   */
  async cameoRetrySingleShot(input: {
    shotNumber: number;
    originalImageUrl: string;
    originalPrompt: string;
    crefUrl: string;
    sameCharacterRecentShots?: string[];
    characterName?: string;
    originalCw?: number;
  }): Promise<{
    shotNumber: number;
    finalImageUrl: string;
    cameoScore: number | null;
    firstScore: number | null;
    cameoRetried: boolean;
    finalCw: number;
    reasoning: string;
    needsHumanReview: boolean;
  }> {
    const { evaluateAndRetry } = await import('@/services/cameo-retry');
    const cw = input.originalCw ?? 100;

    const out = await evaluateAndRetry({
      shotImageUrl: input.originalImageUrl,
      referenceImageUrl: input.crefUrl,
      characterName: input.characterName,
      originalCw: cw,
      sameCharacterRecentShots: input.sameCharacterRecentShots,
      shotNumber: input.shotNumber,
      regenerate: async (boostedCw, extraRefs) => {
        const reinforcedPrompt = `${input.originalPrompt}, IDENTICAL face structure to reference, same character identity${input.characterName ? `, ${input.characterName}` : ''}`;
        return await this.generateImage(reinforcedPrompt, {
          aspectRatio: this.aspect || '16:9',
          label: `Shot ${input.shotNumber} (batch-cameo-retry cw${boostedCw})`,
          cref: input.crefUrl,
          cw: boostedCw,
          referenceImages: extraRefs.length > 0 ? extraRefs : undefined,
        });
      },
    });

    return {
      shotNumber: input.shotNumber,
      finalImageUrl: out.finalImageUrl,
      cameoScore: out.finalScore,
      firstScore: out.firstScore,
      cameoRetried: out.retried,
      finalCw: out.finalCw,
      reasoning: out.reasoning,
      needsHumanReview: out.needsHumanReview,
    };
  }

  // ══════════════════════════════════════
  // 完整创作流程
  // ══════════════════════════════════════
  async startProduction(idea: string, videoProvider: string) {
    const plan = await this.runDirector(idea);
    // v2.20 P0.1: 在角色/场景/分镜之前先渲染 1 张 Style Bible 帧, 全片视觉锚定
    await this.runStyleBibleArtist(plan);
    let script = await this.runWriter(plan);
    // v12.166:语种守门 —— 台词过半不符目标语种(LLM 被中文素材带偏)→ 一次「仅翻文案字段」
    // 修复调用(输出体量小);修复失败保留原稿(诚实降级,字幕/配音仍走原语种)。
    if (this._targetLanguage && this._targetLanguage !== 'zh') {
      try {
        const { needsLanguageFix, buildLanguageFixPrompt } = await import('@/lib/language-guard');
        if (needsLanguageFix(script, this._targetLanguage)) {
          const meta = SUPPORTED_LANGUAGES[this._targetLanguage];
          this.emit('agentTalk', { role: AgentRole.WRITER, text: `🌐 检测到台词语种偏离,正在本地化为 ${meta.nativeName}…` });
          const fixedRaw = await this.callLLM(
            buildLanguageFixPrompt(meta.enName, meta.nativeName),
            JSON.stringify(script),
            true, false, { maxTokens: 16384 },
          );
          const fixed = robustJsonParse(fixedRaw);
          if (fixed && Array.isArray(fixed.shots) && fixed.shots.length === (script as any).shots?.length) {
            script = fixed as typeof script;
            this.emit('agentTalk', { role: AgentRole.WRITER, text: `✅ 台词已本地化为 ${meta.nativeName}` });
          } else {
            console.warn('[LangGuard] 修复稿结构不符,保留原稿');
          }
        }
      } catch (e) { console.warn('[LangGuard] 语种守门失败(保留原稿):', e instanceof Error ? e.message.slice(0, 80) : e); }
    }
    // v12.146(P1-④):情绪节拍→运镜自动标注 —— 只补 Writer 漏填运镜的镜;
    // 用户在创作页选了全局运镜默认 → 不介入(显式选择优先,由 getCameraDefaultPromptFragment 生效)。
    if (!this.cameraDefault && Array.isArray((script as any)?.shots)) {
      const { annotateCameraByEmotion } = await import('@/lib/emotion-camera');
      const notes = annotateCameraByEmotion((script as any).shots);
      if (notes.length) {
        this.emit('agentTalk', { role: AgentRole.STORYBOARD, text: `🎥 情绪节拍自动运镜(${notes.length} 镜):${notes.slice(0, 6).join(';')}${notes.length > 6 ? '…' : ''}` });
      }
    }
    (await import('@/lib/pacing-gate')).assertPacingGate(script, plan?.genre, idea); // v12.455 节奏门禁,判据同 create-pipeline;拦下即抛
    const characters = await this.runCharacterDesigner(plan.characters);
    const scenes = await this.runSceneDesigner(plan.scenes);
    // 分镜师：第1阶段 — 纯文字分镜规划
    const storyboardPlans = await this.runStoryboardArtist(script, characters, scenes);
    // 分镜渲染：第2阶段 — 统一渲染分镜图（角色/场景/画风一致性 + 渐进参考链）
    const storyboards = await this.runStoryboardRenderer(storyboardPlans, script, characters, scenes);
    // 视频制作：角色图+场景图+分镜脚本→Veo，增强一致性
    const videos = await this.runVideoProducer(storyboards, videoProvider, characters, scenes, script);
    const editResult = await this.runEditor(videos, script);
    const review = await this.runDirectorReview(script, videos, editResult, storyboards);

    // 闭环：如果不通过，自动改进一轮
    let finalStoryboards = storyboards;
    let finalVideos = videos;
    if (!review.passed) {
      const improved = await this.executeReviewFeedback(review, script, storyboards, videos);
      finalStoryboards = improved.storyboards;
      finalVideos = improved.videos;
    }

    return { plan, script, characters, scenes, storyboards: finalStoryboards, videos: finalVideos, editResult, review };
  }
}
