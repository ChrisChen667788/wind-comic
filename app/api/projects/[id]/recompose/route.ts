import { probeMediaFull } from '@/lib/film-health';
import { matchLanguage, SUPPORTED_LANGUAGES, type TargetLanguage } from '@/lib/language-detect';
import {
  filmError, loadFilmSource, renderFilmVersion, spokenLine,
  type FilmRenderResult, type Screenplay,
} from '@/lib/repos/film-version-repo';
import { randomUUID } from 'node:crypto';
import { brandEndCard } from '@/lib/repos/brand-kits';
import { MissingOriginals, originalInputs } from '@/lib/recompose-originals';
import { filterReachable, isMediaReachable } from '@/lib/media-reachable';
import { pickShotVoice, isKnownVoiceId } from '@/lib/shot-voice';
import { deriveProsody } from '@/lib/tts-prosody';
import { pickScriptAsset } from '@/lib/script-asset';
import { NextResponse } from 'next/server';
import { serveFilePathUrl, resolveVerifiedServeFilePath } from '@/lib/serve-file-sign';
import { getUserFromRequest } from '@/app/api/auth/lib';
import { getOwnedProject, getProjectLanguage, type ProjectRow } from '@/lib/repos/project-repo';
import { parseStoredLanguage, primaryScriptLanguage, recomposeLineLanguage, scriptLines } from '@/lib/project-language';
import { listAssetsByType, upsertAsset } from '@/lib/repos/asset-repo';
import { dimsForAspect } from '@/lib/video-reframe';
import { parseRequestedAspect } from '@/lib/video-aspect';
import { parseProjectAspect } from '@/lib/orchestrator-project-context';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * v12.50.0 — 复用现有镜头「重新合成成片」(不重生视频,省 AI/时间)。
 *
 * 用途:换画幅(横→竖)、丢掉个别坏镜、加结构化片尾卡后,**用已生成的逐镜视频重新走 composer**
 * 产出新成片并存回 final_video。比整片重跑快一个量级,且确定性(纯本地 ffmpeg,不碰生成引擎)。
 *
 * POST { aspect?, keepShots?: number[], dropShots?: number[], endCard?: {title?, slogan?, durationSec?, bg?} }
 *   - aspect 不传 / 认不出 → 项目画幅(v12.470;原缺省 16:9)
 *   - 属主守卫(需登录 + 是本人项目)
 *   - 从 video/script/music/timeline 资产重建 composer 输入,filter keep/drop
 *   - composeVideo(aspect 生效)→ appendEndCard(可选)→ upsert final_video(幂等替换)
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  const project = await getOwnedProject(id, payload.sub);
  if (!project) return NextResponse.json({ message: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => ({} as any));
  if (body?.versionId !== undefined) {
    // Do not silently discard a requested brand revision or bypass its approval.
    if (body.brandKit !== undefined) {
      return NextResponse.json({ message: '请分别提交译制成片与品牌版本。' }, { status: 400 });
    }
    const language = typeof body.language === 'string' ? matchLanguage(body.language) : null;
    if (!language || language === 'zh' || !Object.hasOwn(SUPPORTED_LANGUAGES, language)) return filmError('INVALID_LANGUAGE',400);
    if (typeof body.versionId !== 'string' || !body.versionId) return filmError('VERSION_REQUIRED',400);
    const current = pickScriptAsset(await listAssetsByType(id,'script'));
    const source = await loadFilmSource(id,current.row?.data);
    return renderFilmVersion(id,body.versionId,language,source, async script => {
      const cut = await composeCut(request,project,{language,regenVoiceover:true},{script,language});
      if (cut instanceof Response) return {ok:false,code:'COMPOSE_FAILED'};
      return cut;
    });
  }
  const cut = await composeCut(request, project, body);
  return cut instanceof Response ? cut : filmError('COMPOSE_FAILED',502);
}

// Only resolve local files behind signed URLs or storage keys. A browser
// session is unavailable to the in-process composer. Do not accept raw paths.
async function resolveFilmMedia(value: string): Promise<string> {
  try {
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    if (u.pathname !== '/api/serve-file') return value;
    if (u.searchParams.has('path')) return resolveVerifiedServeFilePath(value) || '';
    const key = u.searchParams.get('key');
    if (!key) return '';
    const { resolveByKeyOrFetch } = await import('@/lib/asset-storage');
    return (await resolveByKeyOrFetch(key))?.absPath || '';
  } catch { return ''; }
}

async function composeCut(
  request: Request, project: ProjectRow, body: any,
  localized?: {script: Screenplay; language: TargetLanguage},
): Promise<Response | FilmRenderResult> {
  const id = project.id;

  const branded = body?.brandKit !== undefined;
  if (branded) {
    const card = await brandEndCard(id, body.brandKit);
    if (!card) return NextResponse.json({ message: '品牌资料或授权发生变化，请重新核对。' }, { status: 409 });
    body.endCard = card;
  }
  // v12.470:没指定画幅 → 用项目自己的画幅。原来缺省写死 16:9,而对话式编辑只有「改画幅」意图
  // 才带 aspect —— 9:16 项目只删一镜 / 换字幕风格,成片就被重合成成横屏。
  // 两头都归到合成画布真有的三档,成片记录里的 aspect 与实际宽高才对得上(原来 '2.35:1' 会照记,画布却是 1280x720)。
  const aspect: string = parseRequestedAspect(body?.aspect) ?? parseProjectAspect(project.aspect) ?? '16:9';
  const keepShots: number[] | undefined = Array.isArray(body?.keepShots) ? body.keepShots.map(Number) : undefined;
  const dropShots: Set<number> = new Set((Array.isArray(body?.dropShots) ? body.dropShots : []).map(Number));
  const brandRun = branded ? {id: body.brandKit.id, revision: body.brandKit.revision, run: randomUUID()} : undefined;
  const brandInfo = brandRun ? {brandRun} : {};
  const brandChanged = () => NextResponse.json({message:'品牌片尾未完成或授权发生变化，请核对后重试。'}, {status:409});
  const endCard = body?.endCard && typeof body.endCard === 'object' ? body.endCard : undefined;
  const regenVoiceover: boolean = body?.regenVoiceover === true; // 重生 TTS(原配音临时音频过期时自愈)
  const captionStyle = ['clean', 'social', 'bold', 'karaoke'].includes(body?.captionStyle) ? body.captionStyle : undefined; // v12.52.0/54 字幕风格
  const platform = ['douyin', 'xiaohongshu', 'none'].includes(body?.platform) ? body.platform : undefined; // v12.79 平台安全区

  const origin = new URL(request.url).origin;
  const fullUrl = (u: string | null | undefined): string => {
    if (!u) return '';
    return u.startsWith('/api/serve-file') ? origin + u : u;
  };

  // ── 重建 composer 输入(复用已生成资产)──
  const [videoAssets, scriptAssets, musicAssets, timelineAssets] = await Promise.all([
    listAssetsByType(id, 'video'),
    listAssetsByType(id, 'script'),
    listAssetsByType(id, 'music'),
    listAssetsByType(id, 'timeline'),
  ]);
  if (!videoAssets.length && localized) return {ok:false, code:'NO_VIDEO'};


  const parse = (s: string | null): any => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
  let scriptFellBackFrom: string | null = null;
  // v12.381:按目标语种选剧本,而不是「取第一条」。
  // v12.187 给本端点加了 body.language 让 TTS 按语种发音,但**台词来源没跟着切** ——
  // 传 language:'en' 的结果是用英语嗓念中文台词,烧上去的字幕也还是中文。
  // issue #2:项目记着自己的剧本语言。主稿一般就是那个语言的 —— 请求的语言和它相同时用主稿,不去找翻译稿
  // (项目语言改过、主稿还是旧语言时,以主稿台词为准,见 primaryScriptLanguage);
  // 不传语言时,下面重配音按项目语言,不再一律按中文(广告工坊、自愈补拍、对话改片调这里都不传语言)。
  const projectLanguage = parseStoredLanguage(await getProjectLanguage(id));
  const mainLines = scriptLines(parse(pickScriptAsset(scriptAssets).row?.data ?? null));
  const scriptPick = localized
    ? {row:null, fellBack:false, requested:localized.language}
    : pickScriptAsset(scriptAssets, body?.language, primaryScriptLanguage(projectLanguage, mainLines));
  if (scriptPick.fellBack) {
    // 静默降级正是本系列一直在消灭的东西:选了英语却出中文片,得让调用方知道
    console.warn(`[recompose] 没有 ${scriptPick.requested} 版剧本,已回退主稿 —— 台词与字幕将是主稿语种,未必是所请求的语种`);
  }
  scriptFellBackFrom = scriptPick.fellBack ? scriptPick.requested : null;
  const scriptShots: any[] = localized?.script.shots ?? parse(scriptPick.row?.data ?? null)?.shots ?? [];
  const dlg = new Map<number, { dialogue?: string; transition?: string; duration?: number; speaker?: string; characters?: unknown; emotion?: string; emotionTemperature?: number }>();
  for (const s of scriptShots) dlg.set(s.shotNumber, { dialogue: localized ? spokenLine(s) : s.dialogue, transition: s.transition, duration: s.duration, speaker: s.speaker, characters: s.characters, emotion: s.emotion, emotionTemperature: s.emotionTemperature });

  // Lip-sync and retakes can append another video for the same shot. Resolve
  // each shot once, in a deterministic order, before spending on voices.
  const selected = localized
    ? [...new Map([...videoAssets].sort((a, b) =>
        a.updated_at.localeCompare(b.updated_at) || a.created_at.localeCompare(b.created_at) ||
        a.id.localeCompare(b.id)).map(row => [row.shot_number, row])).values()]
    : videoAssets;
  const missing = (error: MissingOriginals) =>
    NextResponse.json({ message: error.message, missingShots: error.shots }, { status: 409 });
  const candidates = selected
    .map((v) => {
      const shotNumber = v.shot_number ?? 0;
      const meta = parse(v.data);
      const sc = dlg.get(shotNumber) || {};
      return {
        shotNumber,
        videoUrl: v.persistent_url || parse(v.media_urls)?.[0] || '',
        duration: meta?.duration || sc.duration || 4,
        transition: sc.transition || 'cut',
        dialogue: sc.dialogue || '',
        speaker: sc.speaker,          // v12.374:配音重生要知道谁在说
        characters: sc.characters,
        emotion: sc.emotion,                 // v12.400:韵律按情绪推,得先把情绪带过来
        emotionTemperature: sc.emotionTemperature,
      };
    });
  // Confirm local originals and the complete requested set before optional TTS or any writes.
  const expected = scriptShots.map(s => Number(s.shotNumber)).filter(n => Number.isSafeInteger(n) && n > 0);
  // A translated cut checks the exact reviewed shot set and resolves signed
  // source media below. It never accepts user-supplied keep/drop overrides.
  const clips = localized ? candidates : await originalInputs(candidates, expected, keepShots, dropShots, origin).catch((error) => {
    if (error instanceof MissingOriginals) return error;
    throw error;
  });
  if (clips instanceof MissingOriginals) return missing(clips);
  if (videoAssets.length === 0) return NextResponse.json({ message: '该项目没有可复用的镜头视频' }, { status: 400 });

  if (localized) {
    // Match the reviewed film order even when the last take was added later.
    const positions = new Map(scriptShots.map((row, i) => [row.shotNumber, i]));
    clips.sort((a,b) => (positions.get(a.shotNumber) ?? -1) - (positions.get(b.shotNumber) ?? -1));
    // Never render a partial film or synthesize a line for an unrelated shot.
    const actual = new Set(clips.map(c => c.shotNumber));
    if (actual.size !== clips.length || clips.length !== scriptShots.length ||
        scriptShots.some(s => !actual.has(s.shotNumber))) return {ok:false,code:'SHOTS_CHANGED'};
    for (const c of clips) {
      c.videoUrl = await resolveFilmMedia(fullUrl(c.videoUrl));
      if (!c.videoUrl || !isMediaReachable(c.videoUrl)) return {ok:false,code:'NO_VIDEO'};
    }
    if (!clips.some(c => c.dialogue.trim())) return {ok:false,code:'NO_DIALOGUE'};
  }
  if (clips.length === 0) return NextResponse.json({ message: 'keep/drop 过滤后无可用镜头' }, { status: 400 });

  // v12.80.0 合规守卫全覆盖:带 hookCard/endCard/hookVariants = 广告场景 → 台词(烧字幕+TTS)、
  // 卡文案、变体标题全过《广告法》净化(v12.65 只盖主管线 Writer 出口,recompose 入口一直绕过;
  // 老项目 recompose 也借此补净化)。纯剧情片(无卡)不动。
  {
    const isAdContext = !!(body?.hookCard?.title || body?.endCard?.title || body?.endCard?.slogan || (Array.isArray(body?.hookVariants) && body.hookVariants.length));
    if (isAdContext) {
      const { sanitizeAdCopy } = await import('@/lib/ad-compliance');
      let hits = 0;
      for (const c of clips) {
        if (!c.dialogue) continue;
        const r = sanitizeAdCopy(c.dialogue);
        if (r.hits.length) { c.dialogue = r.text; hits += r.hits.length; }
      }
      for (const card of [body?.hookCard, body?.endCard, ...(Array.isArray(body?.hookVariants) ? body.hookVariants : [])]) {
        if (!card) continue;
        for (const k of ['title', 'slogan'] as const) {
          if (typeof card[k] === 'string' && card[k]) {
            const r = sanitizeAdCopy(card[k]);
            if (r.hits.length) { card[k] = r.text; hits += r.hits.length; }
          }
        }
      }
      if (hits > 0) console.warn(`[recompose] v12.80 广告合规净化 ${hits} 处(台词/卡文案/变体)`);
    }
  }

  // v12.184:自定义 BGM(body.bgmUrl,http/站内)优先于项目 music 资产 —— 用户上传/外链换曲即重合成
  const customBgm = typeof body?.bgmUrl === 'string' && /^(https?:|\/api\/serve-file)/.test(body.bgmUrl) ? body.bgmUrl : '';
  // v12.379:**在候选里挑一条可达的,而不是挑第一条再看它可不可达。**
  // 原来取 musicAssets[0],而 listAssetsByType 是 `ORDER BY shot_number` ——
  // music 资产的 shot_number 全是 NULL,顺序实际由插入次序决定。
  // 项目 1 有两条:6 月那条 AI 作曲(文件早丢了)和刚上传的自备 BGM,
  // [0] 稳稳取到坏的那条,新上传的配乐永远轮不到 —— 上传了却没声音,还查不出原因。
  // v12.374 的守卫本来就能判可达性;既然能判,就该拿它来**选**,不只是用来**拒**。
  let musicDropped = false;
  const musicCandidates = [...musicAssets]
    // 新的优先:同为 NULL 的 shot_number 排不出先后,时间能
    .sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')))
    .map((a) => a.persistent_url || parse(a.media_urls)?.[0] || '')
    .filter(Boolean);
  const musicPick = customBgm
    ? (isMediaReachable(customBgm) ? customBgm : '')
    : (filterReachable(musicCandidates, (u) => u).kept[0] || '');
  let musicUrl = musicPick ? fullUrl(musicPick) : '';
  if (localized && musicUrl) {
    const resolved = await resolveFilmMedia(musicUrl);
    musicUrl = resolved.startsWith('/') ? serveFilePathUrl(resolved) : resolved;
  }
  if (!musicUrl && (customBgm || musicCandidates.length)) {
    musicDropped = true;
    console.warn(
      `[recompose] ${musicCandidates.length + (customBgm ? 1 : 0)} 条 BGM 候选没有一条的文件还在盘上,本次成片无背景音乐`
    );
  }
  const keepSet = new Set(clips.map((c) => c.shotNumber));

  let voiceoverDropped = 0;
  const voiceoverFailed: Array<{ shotNumber: number; voiceId: string; error: string }> = [];
  let voiceoverClips: Array<{ shotNumber: number; audioUrl: string }> = [];
  if (regenVoiceover) {
    // 重生 TTS:为有台词的镜逐条生成配音(原 timeline 的 TTS 临时音频过期/丢失时用)。
    // audioUrl 可能是 data:/serve-file?path=,composeVideo 在同进程 downloadFile 直接处理,无需 origin 前缀。
    await import('@/lib/tts-providers/builtins'); // 注册 TTS provider(否则 dispatch 链为空 → 0 配音)
    // v12.375:音色从**全片唯一入口**领,而不是这里现挑。
    // resolveAndPersistCast 会读本项目剧本投票出的性别、把结果存下来,
    // 成片与重配单镜因此拿到同一个嗓 —— 各挑各的正是 v12.338 要防的「重配就换嗓」。
    const { resolveAndPersistCast } = await import('@/lib/voice-cast');
    const castNames = Array.from(
      new Set(
        clips
          .flatMap((c) => (Array.isArray(c.characters) ? (c.characters as unknown[]) : []))
          .filter((x): x is string => typeof x === 'string' && !!x.trim())
          .map((x) => x.trim()),
      ),
    );
    let cast: Map<string, string> | null = null;
    try {
      cast = await resolveAndPersistCast(id, castNames);
    } catch (e) {
      // 音色表是增强项,拿不到就退回按名解析,不该让整条重生链失败
      console.warn('[recompose] 取角色音色表失败,退回按名解析:', e instanceof Error ? e.message : e);
    }

    // v12.387:**用户手动指定的音色优先于自动分配**。
    // 主路径 shot-audio 的优先级链是 force > overrides > routing > default
    // (`effectiveVoice`,v9.7.7 起),而本路由只读 cast、**完全不读 voice-overrides** ——
    // owner 在 Character Studio 把某个角色的嗓子调好了,一走重合成/本地化/广告工作台
    // 触发的配音重生,他设的音色就被自动分配顶掉,而且没有任何提示。
    //
    // 这里不改 pickShotVoice 的签名:overrides 的优先级本来就在 cast 之上,
    // 直接盖进同一张表即可,语义完全一致。改的是内存里的 Map,
    // 不会把 overrides 写回持久化的 voice-cast(那会让「手动」和「自动」混成一团)。
    let overrideCount = 0;
    try {
      const ovRows = await listAssetsByType(id, 'voice-overrides');
      const overrides: Record<string, string> = JSON.parse(ovRows[0]?.data || '{}')?.overrides || {};
      const entries = Object.entries(overrides);
      if (entries.length) {
        if (!cast) cast = new Map<string, string>();
        for (const [name, voice] of entries) {
          // overrides 是持久化数据,也可能躺着历史脏值 —— 同 v12.375 的理由,取出来仍要过目录校验
          if (typeof voice === 'string' && isKnownVoiceId(voice)) {
            cast.set(String(name).trim(), voice);
            overrideCount++;
          }
        }
      }
    } catch (e) {
      console.warn('[recompose] 读手动音色覆盖失败,本次用自动分配:', e instanceof Error ? e.message : e);
    }
    if (overrideCount) console.log(`[recompose] 应用了 ${overrideCount} 条手动音色覆盖`);
    const { projectReader } = await import('@/lib/repos/pronunciation');
    const speak = await projectReader(id);
    const { dispatchTTSGenerate } = await import('@/lib/tts-providers/registry');
    const { ttsLangCode } = await import('@/lib/language-detect');
    for (const c of clips) {
      const line = (c.dialogue || '').trim();
      if (!line) continue;
      // v12.374:音色在 try 外定 —— catch 里要把它一起报出来,
      // 「哪一镜、用哪个音色、报什么错」三样齐了才叫可排查。
      const voiceId = pickShotVoice(c, cast);
      try {
        // v12.187:TTS 语种可传(一键多语版:翻译稿重配即该语种配音)。
        // issue #2:没传 → 项目语言;台词明显是另一种语言(退回了主稿、项目语言改过)→ 按台词的文字。
        const ttsLang = ttsLangCode(localized?.language ?? recomposeLineLanguage({ requested: body?.language, projectLanguage, scriptFellBack: scriptPick.fellBack }, line));
        // v12.374:走和主管线同一套选路。原来写死的 'female-zh' 不在 VOICE_CATALOG 内,
        // MiniMax 直接回 2054 voice id not exist —— 这条重生路径至今一次都没成过。
        // v12.400:韵律也要带上。主路径 shot-audio 会按情绪推导语速/音高
        // (deriveProsody,v2.9 起;v12.274 还逐档配过),而本路由**一个都不传** ——
        // 同一句台词走重合成出来就是平读:该急的地方不急,该沉的地方不沉。
        // 这是 twin-path-scan 当场扫出来的:dispatchTTSGenerate 有 8 处调用、
        // 7 种传参形态,而 shot-audio 与 voice-retake 都传 speed/pitch,只有这里没有。
        const prosody = deriveProsody({ emotion: c.emotion, emotionTemperature: c.emotionTemperature });
        const d = await dispatchTTSGenerate({
          text: speak(line), voiceId, language: ttsLang,
          speed: prosody.speed, pitch: prosody.pitch,
        });
        if (d.result?.audioUrl) {
          voiceoverClips.push({ shotNumber: c.shotNumber, audioUrl: d.result.audioUrl });
        } else {
          // v12.374:dispatch 失败**不抛错**,它返回 { result: null, tried: [...] }。
          // 原来这里只有 `if (result) push`,于是每一次失败都被无声吞掉 ——
          // 接口照样 200、配音数永远 0,连一行日志都没有。
          const why = (d.tried || []).map((t: any) => `${t.id}: ${t.error}`).join(' | ') || '无 provider 可用';
          voiceoverFailed.push({ shotNumber: c.shotNumber, voiceId, error: why });
          console.warn(`[recompose] TTS 重生无结果 shot ${c.shotNumber} (voice=${voiceId}):`, why);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        voiceoverFailed.push({ shotNumber: c.shotNumber, voiceId, error: msg });
        console.warn(`[recompose] TTS 重生失败 shot ${c.shotNumber}:`, msg);
      }
    }
  } else {
    const voSrc: any[] = parse(timelineAssets[0]?.data)?.voiceoverClips || [];
    const inScope = voSrc.filter((vo) => keepSet.has(vo.shotNumber) && vo.audioUrl);
    // v12.374:URL 非空 ≠ 文件还在。判定放在 fullUrl() 之前 ——
    // 它会把相对路径包成 http://localhost:3000/...,包完仍指向同一个本地文件,
    // 先包再判就得多绕一层解析。少一层转换,少一个出错的地方。
    const voPick = filterReachable(inScope, (vo) => vo.audioUrl);
    voiceoverDropped = voPick.dropped.length;
    if (voiceoverDropped > 0) {
      console.warn(
        `[recompose] ${voiceoverDropped}/${inScope.length} 段配音的音频文件已不在盘上(镜头 ` +
          `${voPick.dropped.map((v) => v.shotNumber).join(',')}),已剔除。` +
          `不剔除的话 ffmpeg 会静默合出一条哑轨,而接口照样报成功。` +
          `要补回来,用 regenVoiceover 重生。`
      );
    }
    voiceoverClips = voPick.kept.map((vo) => ({ shotNumber: vo.shotNumber, audioUrl: fullUrl(vo.audioUrl) }));
  }

  if (localized && (voiceoverFailed.length || !voiceoverClips.length)) {
    return {ok:false, code:'DUBBING_FAILED', failedShots:voiceoverFailed.map(v => v.shotNumber)};
  }
  // ── 合成 ──
  const { composeVideo, appendEndCard, prependHookCard } = await import('@/services/video-composer');
  const { projectFilmFps } = await import('@/lib/project-format-store');
  const result = await composeVideo({
    clips,
    requireAllClips: true,
    aspect,                                  // v12.49.0 画布跟画幅
    fps: await projectFilmFps(id),           // v13.13 成片帧率(与 EDL / AAF 时间码同一个值)
    captionStyle,                            // v12.52.0 字幕风格预设(社媒大字等)
    platform,                                // v12.79.0 平台安全区避让
    musicUrl: musicUrl || undefined,
    voiceoverClips: voiceoverClips.length > 0 ? voiceoverClips : undefined,
    musicVolume: voiceoverClips.length > 0 ? 0.2 : 0.3,
    voiceoverVolume: 0.9,
  }).catch((error) => {
    if (error instanceof MissingOriginals) return error;
    throw error;
  });
  if (result instanceof MissingOriginals)
    return localized ? {ok:false,code:'NO_VIDEO'} : missing(result);

  // Versioned deliveries never write to the project's original timeline or final_video.
  if (localized) {
    if (result.skippedShots.length || result.clipCount !== clips.length)
      return {ok:false,code:'SHOTS_CHANGED',failedShots:result.skippedShots};
    const mixed = new Set(result.mixedVoiceShots);
    const missing = voiceoverClips.filter(v => !mixed.has(v.shotNumber)).map(v => v.shotNumber);
    if (!result.hasVoiceover || missing.length)
      return {ok:false,code:'DUBBING_FAILED',failedShots:missing};
    if (!result.outputPath || !isMediaReachable(result.outputPath)) return {ok:false,code:'OUTPUT_MISSING'};
    const probe = await probeMediaFull(result.outputPath);
    if (!probe?.hasAudio || !(probe.durationSec > 0)) return {ok:false,code:'COMPOSE_FAILED'};
    return {
      ok:true, finalVideoUrl:serveFilePathUrl(result.outputPath), duration:probe.durationSec,
      voiceover:mixed.size, musicDropped:musicDropped || Boolean(musicUrl && !result.hasMusic),
      renderedDurations:result.renderedDurations, renderedTransitions:result.renderedTransitions,
    };
  }

  // v12.292:**重合成也要把成片实际转场回写 timeline 资产**。
  // v12.289 只接了 editor-agent 主路径 —— 而 EDL/AAF 导出一律以 timeline 资产为准。
  // 重合成时 selectTransitions 会按张力/关键镜重新挑(与上次 editor 的结果未必相同),
  // 不回写的话:成片已经换成 wipeleft 0.5s,剪辑线里却还写着上次的 dissolve 0.7s,越导越旧。
  try {
    const raw = timelineAssets[0]?.data;
    const tl = raw ? JSON.parse(raw) : null;
    if (tl && Array.isArray(tl.timeline)) {
      const { applyRenderedTransitions } = await import('@/lib/edit-rhythm');
      const n = applyRenderedTransitions(tl.timeline, result.renderedTransitions);
      if (n > 0) {
        // name 必须沿用原资产 —— upsertAsset 无 shotNumber 时按 {type, name} 选行,换名字会插出重复
        await upsertAsset({
          projectId: id, type: 'timeline',
          name: timelineAssets[0]?.name || '剪辑时间线', data: tl,
        });
        console.log(`[recompose] 转场回写 timeline 资产: ${n} 镜`);
      }
    }
  } catch (e) {
    console.warn('[recompose] 转场回写跳过(非阻塞):', e instanceof Error ? e.message : e);
  }

  const { w, h } = dimsForAspect(aspect);
  const hookCard = body?.hookCard && typeof body.hookCard === 'object' ? body.hookCard : undefined;
  let outputPath = result.outputPath;
  let hookAppended = false;
  let cardAppended = false;
  if (hookCard && hookCard.title) {
    const hk = await prependHookCard(outputPath, {
      title: hookCard.title, slogan: hookCard.slogan, accentColor: hookCard.accentColor,
      w, h, durationSec: hookCard.durationSec, bg: hookCard.bg === 'solid' ? 'solid' : 'blur',
    });
    outputPath = hk.outputPath;
    hookAppended = hk.appended;
  }
  if (endCard && (endCard.title || endCard.slogan)) {
    const card = await appendEndCard(outputPath, {
      title: endCard.title, slogan: endCard.slogan, accentColor: endCard.accentColor,
      w, h, durationSec: endCard.durationSec, bg: endCard.bg === 'solid' ? 'solid' : 'blur',
    });
    outputPath = card.outputPath;
    cardAppended = card.appended;
    if (brandRun && !card.appended) return brandChanged();
  }

  // v12.69.0 批量 Hook 变体(A/B):同一主体成片 + N 个不同 Hook 开场(≤3),每变体独立落
  // ab_variant 资产(shotNumber=序号)。主成片(上方 hookCard/endCard 链)不受影响。
  const hookVariants: Array<{ title: string; slogan?: string; durationSec?: number }> =
    (Array.isArray(body?.hookVariants) ? body.hookVariants : [])
      .filter((v: any) => v && typeof v.title === 'string' && v.title.trim())
      .slice(0, 3);
  const variants: Array<{ title: string; url: string }> = [];
  for (let vi = 0; vi < hookVariants.length; vi++) {
    const hv = hookVariants[vi];
    try {
      let vPath = result.outputPath; // 变体基于「无卡」主体成片
      const hk = await prependHookCard(vPath, { title: hv.title, slogan: hv.slogan, w, h, durationSec: hv.durationSec, bg: 'blur' });
      vPath = hk.outputPath;
      if (endCard && (endCard.title || endCard.slogan)) {
        const ec = await appendEndCard(vPath, { title: endCard.title, slogan: endCard.slogan, accentColor: endCard.accentColor, w, h, durationSec: endCard.durationSec, bg: endCard.bg === 'solid' ? 'solid' : 'blur' });
        if (brandRun && !ec.appended) continue;
        vPath = ec.outputPath;
      }
      if (brandRun && !(await brandEndCard(id, brandRun))) return brandChanged();
      const vUrl = `${serveFilePathUrl(vPath)}`;
      await upsertAsset({
        projectId: id, type: 'ab_variant', name: `Hook变体${vi + 1}: ${hv.title.slice(0, 20)}`,
        data: { ...brandInfo, hookTitle: hv.title, aspect, width: w, height: h }, mediaUrls: [vUrl], persistentUrl: vUrl, shotNumber: vi + 1,
      });
      variants.push({ title: hv.title, url: vUrl });
    } catch (e) {
      console.warn(`[recompose] Hook 变体 ${vi + 1} 失败(跳过):`, e instanceof Error ? e.message : e);
    }
  }

  if (brandRun && !(await brandEndCard(id, brandRun))) return brandChanged();
  const serveUrl = `${serveFilePathUrl(outputPath)}`;
  await upsertAsset({
    projectId: id, type: 'final_video', name: '最终成片',
    data: { ...brandInfo, duration: result.totalDuration, hasBgm: result.hasMusic, hasVoiceover: result.hasVoiceover, audible: !!(result.hasMusic || result.hasVoiceover), aspect, width: w, height: h, recomposed: true, hookCard: hookAppended, endCard: cardAppended },
    mediaUrls: [serveUrl], persistentUrl: serveUrl,
  });

  return NextResponse.json({ ...brandInfo, ok: true, finalVideoUrl: serveUrl, aspect, width: w, height: h, clips: clips.length, voiceover: voiceoverClips.length, voiceoverDropped, musicDropped,
      scriptFellBackFrom,   // v12.381:请求了某语种却只有中文稿时如实告知
      voiceoverFailed: voiceoverFailed.length ? voiceoverFailed : undefined, hookCard: hookAppended, endCard: cardAppended, variants: variants.length > 0 ? variants : undefined });
}
