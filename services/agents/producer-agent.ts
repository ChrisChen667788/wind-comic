import {
  AgentRole,
  type Agent,
  type Script,
  type VideoClip,
  type Storyboard,
  type EditResult,
  type DirectorReview,
} from '@/types/agents';
import { robustJsonParse } from '@/lib/polish-json';
import {
  renderCharacterBibleBlock,
  runContinuityAudit,
  buildAssetLedger,
  validateRuntimeBudget,
  validateRhythm,
  buildProducerEvaluationContext,
  type CharacterBibleEntry,
} from '@/lib/producer-enhance';

interface ProducerContext {
  characterBible: CharacterBibleEntry[];
  characterAppearanceMap: Record<string, string>;
  genre: string;
  callLLM?: (system: string, message: string) => Promise<string>;
  update(role: AgentRole, patch: Partial<Agent>): void;
  emit(type: string, data: unknown): void;
  sleep(ms: number): Promise<unknown>;
}

export async function producerReview(
  ctx: ProducerContext,
  script: Script,
  videos: VideoClip[],
  editResult?: EditResult,
  storyboards?: Storyboard[],
): Promise<DirectorReview> {
  // 制片人负责最终审核（替代原来的导演审核角色）
  ctx.update(AgentRole.PRODUCER, { status: 'thinking', currentTask: '100分制全面审核', progress: 10 });
  ctx.emit('agentTalk', { role: AgentRole.PRODUCER, text: '让我仔细看看成片效果...🧐' });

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
  const totalDurationSec =
    editResult?.totalDuration ?? shotsWithDuration.reduce((a: number, s: any) => a + (s.duration_s || 3), 0);

  const continuityFlags = runContinuityAudit((script.shots || []) as any, ctx.characterBible);
  const assetLedger = buildAssetLedger(
    script,
    (storyboards || [])
      .filter((b): b is Storyboard & { shotNumber: number } => typeof b.shotNumber === 'number')
      .map((b) => ({ shotNumber: b.shotNumber, imageUrl: b.imageUrl, approved: true })),
    videos
      .filter((v): v is VideoClip & { shotNumber: number } => typeof v.shotNumber === 'number')
      .map((v) => ({ shotNumber: v.shotNumber, videoUrl: v.videoUrl })),
    ctx.characterAppearanceMap,
  );
  const rhythmReport = validateRhythm(shotsWithDuration, ctx.genre || 'drama');
  const runtimeReport = validateRuntimeBudget(shotsWithDuration, totalDurationSec);
  const producerContext = buildProducerEvaluationContext({
    characterBible: ctx.characterBible,
    continuityFlags,
    assetLedger,
    rhythmReport,
    runtimeReport,
  });
  const characterBibleBlock = renderCharacterBibleBlock(ctx.characterBible);

  if (ctx.callLLM) {
    ctx.update(AgentRole.PRODUCER, { progress: 40 });
    const { getDirectorReviewPrompt } = await import('@/lib/mckee-skill');
    const context = `
剧本标题：${script.title}
剧本简介：${script.synopsis}
镜头数量：${script.shots?.length || 0}
视频数量：${videos.length}
成功生成的视频：${videos.filter((v) => v.videoUrl && !v.videoUrl.startsWith('data:')).length}
失败的视频：${videos.filter((v) => !v.videoUrl || v.videoUrl.startsWith('data:')).length}
总时长：${editResult?.totalDuration || '未知'}秒
镜头详情：${JSON.stringify(script.shots?.map((s) => ({ shot: s.shotNumber, emotion: s.emotion, action: s.action })))}
${characterBibleBlock}${producerContext}
`;
    const raw = await ctx.callLLM(getDirectorReviewPrompt(), context);
    ctx.update(AgentRole.PRODUCER, { progress: 80 });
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
      review = fallbackReview(videos);
    }
  } else {
    await ctx.sleep(2000);
    review = fallbackReview(videos);
  }

  // ═══ v2.7: 把确定性计算报告附到 review 对象上,供下游使用 ═══
  // 即使 LLM 忽略了 producerContext,这些硬指标也不会丢失
  review.producerReports = {
    continuityFlags,
    assetLedger,
    rhythmReport,
    runtimeReport,
    characterBibleSize: ctx.characterBible.length,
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

  ctx.update(AgentRole.PRODUCER, { status: 'completed', progress: 100, output: review });

  const emoji = review.overallScore >= 80 ? '👍' : review.overallScore >= 70 ? '🤔' : '😤';
  const extras: string[] = [];
  if (continuityFlags.length) extras.push(`🔗 连贯性 ${continuityFlags.length} 项`);
  if (rhythmReport.verdict !== 'on-target') extras.push(`⏱ 节奏 ${rhythmReport.verdict}`);
  if (runtimeReport.warnings.length) extras.push(`⏳ 时长偏离`);
  const extraStr = extras.length ? `\n  ${extras.join(' · ')}` : '';
  ctx.emit('agentTalk', {
    role: AgentRole.PRODUCER,
    text: `审核完成！${review.overallScore}/100分 ${emoji}\n${review.summary}${extraStr}`,
  });

  return review;
}

function fallbackReview(videos: VideoClip[]): DirectorReview {
  const failed = videos.filter((v) => !v.videoUrl || v.videoUrl.startsWith('data:'));
  const total = videos.length || 1;
  const failRate = failed.length / total;
  // 更严格的评分：任何失败镜头都大幅扣分（1个=-10，2个=-22，3个=-36）
  const score = Math.max(40, Math.round(90 - failed.length * (10 + failed.length * 2)));
  // 只要有失败镜头就不通过（强制进入重试循环）
  const passed = failed.length === 0 && score >= 70;
  return {
    id: `review-${Date.now()}`,
    overallScore: score,
    summary:
      failed.length === 0
        ? '整体质量良好，视频全部成功生成。'
        : `有${failed.length}/${total}个视频未成功生成（失败率${Math.round(failRate * 100)}%），必须重新制作。`,
    dimensions: {
      narrative: { score: 16, comment: '叙事结构完整' },
      characterDepth: { score: 14, comment: '角色刻画基本到位' },
      sensoryDensity: { score: 10, comment: '感官细节待丰富' },
      visualQuality: {
        score: failed.length === 0 ? 12 : Math.max(3, 12 - failed.length * 3),
        comment: failed.length > 0 ? `${failed.length}个镜头生成失败` : '视觉质量达标',
      },
      pacing: { score: 12, comment: '节奏尚可' },
      audioVisual: { score: 8, comment: '音画配合待优化' },
    },
    items: failed.map((v) => ({
      shotNumber: v.shotNumber,
      targetRole: AgentRole.VIDEO_PRODUCER,
      stage: 'video',
      issue: `镜头${v.shotNumber}视频未成功生成，画面为空白`,
      suggestion: '使用简化提示词 + 备用引擎重新生成',
      severity: 'critical' as const,
      dimension: 'visualQuality',
    })),
    passed,
    status: passed ? 'passed' : 'pending',
    createdAt: new Date().toISOString(),
  };
}
