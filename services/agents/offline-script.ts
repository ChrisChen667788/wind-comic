import type { DirectorPlan, Script } from '@/types/agents';
import type { ParsedScript } from '@/lib/script-parser';
import type { LockedCharacter } from '@/lib/consistency-policy';
import type { TargetLanguage } from '@/lib/language-detect';
import { dialogueCharLimit } from '@/lib/project-language';
import { fallbackCast } from '@/lib/character-refs';

/**
 * v12.47 兜底年代/题材识别(纯函数,可测)。LLM 失败走 fallback 时用它判 古装/赛博/现代。
 * 必须用「古装/赛博专属多字词」,严禁单字 —— 否则「修护/清爽/聪明/朝阳」等现代(尤其护肤/
 * 电商)常用字会被误判成古装,把现代商业片跑偏成古装戏(headless 实测实锤的真实 bug)。
 */
export function inferFallbackEra(text: string): { isAncient: boolean; isCyber: boolean } {
  const t = text || '';
  return {
    isAncient:
      /古装|古代|古风|武侠|仙侠|修仙|修真|玄幻|宫廷|皇宫|王朝|朝廷|皇帝|太子|公主|格格|大侠|江湖|衙门|书生|侯爷|将军|秦朝|唐朝|宋朝|明朝|清朝|穿越/.test(
        t,
      ),
    isCyber: /赛博朋克|赛博|科幻|末日|废土|机甲|太空|星际|外星|未来世界|星舰|克隆人/.test(t),
  };
}

interface PlanContext {
  parsedScript: ParsedScript | null;
  lockedCharacters: LockedCharacter[];
  userSelectedStyle: string;
  genre: string;
  styleKeywords: string;
}

export function offlineDirectorPlan(ctx: PlanContext, idea: string): DirectorPlan {
  // v12.47:古装/赛博检测用「古装专属多字词」(见 inferFallbackEra),不能用单字 —— 否则
  // 「修护/清爽/聪明/朝阳」等现代(尤其护肤/电商)常用字会误判成古装,把现代商业片跑偏。
  const { isAncient, isCyber } = inferFallbackEra(idea);
  // 仅当用户未选定画风时，才自动检测
  if (!ctx.userSelectedStyle) {
    ctx.genre = isAncient ? '古装历史' : isCyber ? '赛博科幻' : '现代剧情';
    ctx.styleKeywords = isAncient
      ? 'cinematic 3D Chinese animation style'
      : isCyber
        ? 'cyberpunk neon style'
        : 'cinematic realistic style';
  }

  // 如果有解析过的剧本数据，使用剧本中的角色和场景（而非写死2个角色+2个场景）
  if (ctx.parsedScript) {
    // 从类型推断中获取年代背景
    const detectedGenre = ctx.parsedScript.genreHints[0] || ctx.genre || '';
    const eraSrc = detectedGenre + ctx.parsedScript.rawText.slice(0, 500);
    const { isAncient: isAncientScript, isCyber: isCyberScript } = inferFallbackEra(eraSrc);
    const eraPrefix = isAncientScript
      ? '古装人物，身着传统汉服/古装服饰，'
      : isCyberScript
        ? '未来科幻人物，赛博朋克服饰，'
        : '';
    const eraAppearance = isAncientScript
      ? 'ancient Chinese character, traditional hanfu clothing, historical hairstyle, NO modern clothing NO hoodie NO sneakers NO cap, '
      : isCyberScript
        ? 'cyberpunk futuristic character, high-tech sci-fi outfit, '
        : '';

    const characters = ctx.parsedScript.characters.map((c) => ({
      name: c.name,
      description: `${eraPrefix}${c.descriptionHints.join('；') || `${c.name}，台词${c.dialogueCount}句`}`,
      appearance: `${eraAppearance}${c.descriptionHints.join('; ') || c.name}`,
    }));
    const scenes = ctx.parsedScript.scenes.slice(0, 15).map((s, i) => {
      // 构建场景描述：以「地点（时间）」为标题 + 核心氛围
      const timeLabel = s.timeOfDay ? `（${s.timeOfDay}）` : '';
      const emotionLabel = s.emotionalArc ? `，氛围：${s.emotionalArc}` : '';
      // 从动作中提取环境描写（过滤掉角色对白/动作，只保留场景氛围描写）
      const envActions = s.actions
        .filter((a) => a.length > 6 && !a.match(/^[\u4e00-\u9fa5]{1,4}[：:]/))
        .slice(0, 2);
      const envDesc = envActions.length > 0 ? `。${envActions.join('；')}` : '';
      return {
        id: s.id || `s${i + 1}`,
        description: `${s.location}${timeLabel}${emotionLabel}${envDesc}`,
        location: s.location || `场景${i + 1}`,
      };
    });
    const totalShots = Math.max(4, Math.min(scenes.length, 20));
    console.log(
      `[Director] Fallback using parsed script: ${characters.length} characters, ${scenes.length} scenes, ${totalShots} shots`,
    );
    return {
      genre: ctx.parsedScript.genreHints[0] || ctx.genre,
      style: isAncient ? '3D国创画风' : isCyber ? '赛博霓虹' : '电影写实',
      characters:
        characters.length > 0
          ? characters
          : [{ name: '主角', description: `${idea.slice(0, 20)}中的核心人物`, appearance: '' }],
      scenes: scenes.length > 0 ? scenes : [{ id: 's1', description: '开场远景', location: '主场景' }],
      storyStructure: { acts: 3, totalShots },
    };
  }

  return {
    genre: ctx.genre,
    style: isAncient ? '3D国创画风' : isCyber ? '赛博霓虹' : '电影写实',
    characters: fallbackCast(idea, ctx.lockedCharacters),
    scenes: [
      { id: 's1', description: '开场远景', location: '主场景' },
      { id: 's2', description: '冲突场所', location: '关键场所' },
    ],
    storyStructure: { acts: 3, totalShots: 4 },
  };
}

export function offlineScript(
  ctx: { parsedScript: ParsedScript | null; targetLanguage(): TargetLanguage },
  plan: DirectorPlan,
): Script {
  // 如果有解析过的剧本，基于原始剧本生成 fallback
  // 将每个场景按对话数量拆分为多个镜头，确保至少4个镜头
  if (ctx.parsedScript && ctx.parsedScript.scenes.length > 0) {
    const scenes = ctx.parsedScript.scenes.slice(0, Math.min(ctx.parsedScript.scenes.length, 20));
    const shots: any[] = [];
    let shotNum = 1;

    for (const [sceneIndex, scene] of scenes.entries()) {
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
          sourceScene: sceneIndex + 1,
          ...(group.length ? { sourceLine: g * groupSize + 1 } : {}),
          sceneDescription: `${scene.location}（${scene.timeOfDay}）。${scene.actions[actionIdx >= 0 ? actionIdx : 0] || '场景画面'}`,
          characters:
            group.length > 0
              ? [...new Set(group.map((d) => d.character))]
              : scene.characters.length > 0
                ? scene.characters
                : [plan.characters[0]?.name || '主角'],
          dialogue: group[0]?.line?.slice(0, dialogueCharLimit(ctx.targetLanguage())) || '',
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
      synopsis: ctx.parsedScript.plotSummary || `一部基于用户剧本改编的${plan.genre}风格短片。`,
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
      dialogue: '',
      action: '动作',
      emotion: '情绪',
    })),
  };
}
