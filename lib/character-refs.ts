/**
 * lib/character-refs — 每一镜该拿谁的参考图(issue #2)。
 *
 * 用户在创建页选的角色有两种记法:`primaryCharacterRef`(主角一张图)和 `lockedCharacters`(最多 3 个,带名字)。
 * 原来各处各判各的,结果是:
 *  - 只要锁了主角,**每一镜**都把主角的脸排在参考图第一位,不管这镜有没有他。MiniMax 的主体参考只锁第 1 个人,
 *    于是只有配角出场的镜头,送去的是主角的脸;
 *  - 角色设计(定妆图)不看用户传的图,画出来是另一个人,再从定妆图抽外貌文字写进每一镜,和参考图打架;
 *  - 导演不知道锁了谁、叫什么,剧本里的名字对不上,第 2、3 个角色的图基本用不上;
 *  - 单镜重生把所有锁定角色都送去;重画分镜、九宫格只读主角那一张。
 * 现在都问这里。纯函数为主,只有 loadShotCast 读库。
 */
import { visualCast } from './screen-pair';
import { matchCharacterName, type LockedCharacter } from './consistency-policy';
import { angleRefUrls } from './locked-characters';
import { pickScriptAsset } from './script-asset';
import type { ShotLooks } from './series-looks';

export const SINGLE_SHOT_SUBJECT_LIMIT = 3;
export interface Cast {
  looks?: ShotLooks;
  lockedCharacters?: LockedCharacter[];
  primaryRef?: string;
  /** 主角图是用户给的(不是从定妆图里自动取的) */
  primaryLocked?: boolean;
  /** 剧本里的主角叫什么:角色表第 1 个 */
  protagonistName?: string;
  /** 角色名 → 定妆图 */
  designed?: ReadonlyMap<string, string>;
}

export interface Subject { name: string; imageUrl: string; refImageUrls?: string[] }

const tableOf = (cast: Cast) => [...(cast.designed?.keys() || [])];
/** 用户锁定的哪一位(名字规则见 matchCharacterName:说不准就不认) */
const lockedFor = (name: string, cast: Cast) => matchCharacterName(name, cast.lockedCharacters, tableOf(cast));
/** 剧本角色表里的哪一位 */
const roleFor = (name: string, cast: Cast) => matchCharacterName(name, tableOf(cast).map((n) => ({ name: n })), tableOf(cast))?.name;

/**
 * 那张「主角图」是谁的。有名字就按名字 —— 只锁了一个**配角**时,他的图也会被当成主角图存下来,那它是配角的,不是剧本主角的。
 * 没名字、或名字在剧本里找不到(用户叫 Plushy,剧本写「毛绒怪」),才归剧本的第 1 个角色。
 */
function primaryPerson(cast: Cast): string | undefined {
  const owner = cast.lockedCharacters?.find((c) => c.imageUrl === cast.primaryRef);
  return (owner && tableOf(cast).find((k) => lockedFor(k, cast) === owner)) || cast.protagonistName;
}

// Make a per-shot cast. Never carry other days' angles or a clothing description into a flashback.
export function withStoryLooks(cast: Cast, looks = cast.looks): Cast {
  if (!looks?.size) return cast;
  const { looks: _ignored, ...base } = cast;
  const designed = new Map(cast.designed);
  const locked = [...(cast.lockedCharacters ?? [])];
  let primaryRef = cast.primaryRef;
  const primary = primaryPerson(cast);
  for (const [name, look] of looks) {
    const current = lockedFor(name, cast);
    const lead = (current && current.imageUrl === cast.primaryRef) || primary === name;
    if (lead) primaryRef = look.imageUrl;
    const fresh: LockedCharacter = {
      name, imageUrl: look.imageUrl, cw: current?.cw ?? 100, role: current?.role ?? (lead ? 'lead' : 'supporting'),
    };
    const at = current ? locked.indexOf(current) : -1;
    if (at >= 0) locked[at] = fresh;
    else locked.push(fresh);
    designed.set(name, look.imageUrl);
  }
  return { ...base, primaryRef, designed, lockedCharacters: locked };
}

/**
 * 能确定**这一镜没有主角图上那个人**吗?
 * 只有镜头写明了出场的人、且每一个都认得出是别人,才算确定。没写出场人物、或写了个认不出的名字(「怪物」对「Plushy」),
 * 都按「可能有」处理 —— 单角色片子里名字对不上很常见,那时主角的图是唯一的线索,不能丢。
 */
export function primaryAbsentFromShot(names: string[] | undefined, cast: Cast): boolean {
  if (!names?.length || !cast.primaryRef) return false;
  const who = primaryPerson(cast);
  return names.every((n) => {
    const locked = lockedFor(n, cast);
    if (locked) return locked.imageUrl !== cast.primaryRef;
    const role = roleFor(n, cast);
    return !!role && !!who && role !== who;
  });
}

/** 用户为这个角色传的图;没传返回 undefined。角色设计、可灵的元素表都用它,定妆图照着它画。 */
export function userImageFor(name: string, cast: Cast): string | undefined {
  const locked = lockedFor(name, cast);
  if (locked) return locked.imageUrl;
  const who = primaryPerson(cast);
  return cast.primaryLocked && who && (name === who || roleFor(name, cast) === who) ? cast.primaryRef : undefined;
}

/** 这一镜要锁的人,按出场顺序;用户传的图优先于定妆图。多人镜头优先明确匹配的人物，避免未点名的主角挤掉他们。 */
export function subjectsForShot(names: string[] | undefined, cast: Cast, max = 2): Subject[] {
  cast = withStoryLooks(cast);
  const out: Subject[] = [];
  const add = (name: string, imageUrl?: string) => {
    if (!imageUrl || imageUrl.startsWith('data:') || out.some((s) => s.imageUrl === imageUrl)) return;
    const angles = angleRefUrls(lockedFor(name, cast)?.refs as Parameters<typeof angleRefUrls>[0]);
    out.push({ name, imageUrl, ...(angles.length ? { refImageUrls: angles } : {}) });
  };
  const group = new Set(names).size >= 3;
  const addPrimary = () => {
    if (cast.primaryLocked && cast.primaryRef && !primaryAbsentFromShot(names, cast)
      && !(names || []).some((n) => userImageFor(n, cast) === cast.primaryRef)) {
      add(cast.lockedCharacters?.find((c) => c.imageUrl === cast.primaryRef)?.name || PRIMARY, cast.primaryRef);
    }
  };
  if (!group) addPrimary();
  for (const n of names || []) add(n, userImageFor(n, cast) || cast.designed?.get(roleFor(n, cast) ?? n));
  if (group && !out.length) addPrimary();
  return out.slice(0, max);
}
export const PRIMARY = '__cameo_primary__';

/**
 * 用户的图送不进去时(MJ 只收公网地址、图存在本机)的替补:同一个人的定妆图。
 * 长得不一定像用户那张,但至少每一镜都是同一张脸。cref 不是用户的图(本来就是定妆图)、或没画出来,返回 undefined。
 */
export function designedSheetFor(cref: string | undefined, names: string[] | undefined, cast: Cast): string | undefined {
  if (!cref) return undefined;
  const role = tableOf(cast).find((k) => (names || []).some((n) => roleFor(n, cast) === k) && userImageFor(k, cast) === cref)
    ?? (cref === cast.primaryRef ? primaryPerson(cast) : undefined);
  const sheet = role ? cast.designed?.get(role) : undefined;
  return sheet && sheet !== cref ? sheet : undefined;
}

/** 单镜重生 / 审片重做时的主体参考。知道这一镜是谁就只给他们;不知道(老项目没存剧本)照旧给全部锁定角色。 */
export function subjectReferencesFor(names: string[] | undefined, cast: Cast): Array<Subject & { type: 'character' }> {
  const list = names?.length
    ? subjectsForShot(names, cast, SINGLE_SHOT_SUBJECT_LIMIT)
    : (cast.lockedCharacters || []).filter((c) => c?.imageUrl).slice(0, SINGLE_SHOT_SUBJECT_LIMIT).map((c) => {
      const angles = angleRefUrls(c.refs);
      return { name: c.name, imageUrl: c.imageUrl, ...(angles.length ? { refImageUrls: angles } : {}) };
    });
  return list.map((s) => ({ type: 'character' as const, ...s }));
}

/** 写进导演提示词:用户锁了谁、叫什么。名字对得上,后面按镜头分配参考图才有着落。 */
export function lockedCastDirective(locked: LockedCharacter[] | undefined): string {
  const list = (locked || []).filter((c) => c?.name && c.imageUrl);
  if (!list.length) return '';
  const ROLE: Record<string, string> = { lead: '主角', antagonist: '对手', supporting: '配角', cameo: '客串' };
  return `\n\n【用户已选定的角色】用户上传了这些角色的形象图,成片必须用他们:${list.map((c) => `「${c.name}」(${ROLE[c.role] || '主角'})`).join('、')}。`
    + 'characters 里必须包含他们,name 原样照抄、不要翻译或改名;外貌以用户的图为准,不要另外编造相貌和服装;其余角色按剧情需要再加。';
}

/** 没有模型可用时的兜底角色表:有锁定角色就用他们,不再一律叫「主角 / 伙伴」。 */
export function fallbackCast(idea: string, locked: LockedCharacter[] | undefined): Array<{ name: string; description: string; appearance: string }> {
  if (locked?.length) return locked.map((c) => ({ name: c.name, description: `${idea.slice(0, 20)}中的角色(用户指定形象)`, appearance: '' }));
  return [
    { name: '主角', description: `${idea.slice(0, 20)}中的核心人物`, appearance: '' },
    { name: '伙伴', description: '主角的忠实伙伴', appearance: '' },
  ];
}

/** 角色表 → 名字 + 定妆图。没画出来的也留着名字:「这一镜是奶奶」和「奶奶没有图」是两回事。 */
export function designedOf(characters: ReadonlyArray<{ character?: string; name?: string; imageUrl?: string }> | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of characters || []) {
    const n = c?.character || c?.name;
    if (n && !out.has(n)) out.set(n, c.imageUrl && !c.imageUrl.startsWith('data:') ? c.imageUrl : '');
  }
  return out;
}

/** 项目行解析出来的上下文 + 这一镜的角色表 → Cast。重画分镜、九宫格、一致性重画共用。 */
export function castFromProject(
  ctx: { primaryRef?: string; lockedCharacters: ReadonlyArray<{ name: string; role: string; cw: number; imageUrl: string }> },
  known?: Pick<Cast, 'protagonistName' | 'designed' | 'looks'>,
): Cast {
  return withStoryLooks({ lockedCharacters: ctx.lockedCharacters.filter((c) => c?.name && c.imageUrl) as LockedCharacter[], primaryRef: ctx.primaryRef, primaryLocked: !!ctx.primaryRef, ...known });
}

const firstUrl = (row: { persistent_url?: string | null; media_urls?: string | null }): string => {
  if (row.persistent_url) return row.persistent_url;
  try { const a = JSON.parse(row.media_urls || '[]'); return typeof a[0] === 'string' ? a[0] : ''; } catch { return ''; }
};

const namesIn = (script: { shots?: ReadonlyArray<{ shotNumber?: number; characters?: unknown }> } | undefined, shotNumber: number): string[] | undefined => {
  const names = visualCast(script?.shots?.find((s) => Number(s?.shotNumber) === Number(shotNumber)));
  return names.length ? names : undefined;
};

type ScriptLike = { shots?: ReadonlyArray<{ shotNumber?: number; shotId?: string; characters?: unknown; screenPair?: unknown; referenceOrder?: unknown }> };

/** 项目的角色表(名字 → 定妆图)、主角名、主稿剧本。这一镜(loadShotCast)和封面(loadProjectCast)共用。 */
async function readCastTable(projectId: string): Promise<{ designed: Map<string, string>; planLead?: string; firstAsset?: string; script?: ScriptLike }> {
  const designed = new Map<string, string>();
  const { listAssetsByType } = await import('./repos/asset-repo');
  const characters = [...await listAssetsByType(projectId, 'character')]
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  for (const c of characters) if (c.name && !designed.has(c.name)) designed.set(c.name, firstUrl(c));
  const script = JSON.parse(pickScriptAsset(await listAssetsByType(projectId, 'script')).row?.data || '{}') as ScriptLike;
  // 主角 = 导演计划里的第 1 个角色;没有计划(老项目)才看角色资产的先后
  const plan = JSON.parse((await listAssetsByType(projectId, 'plan')).at(-1)?.data || '{}') as { characters?: Array<{ name?: string }> };
  return { designed, planLead: plan.characters?.[0]?.name || undefined, firstAsset: characters[0]?.name || undefined, script };
}

/**
 * 已建成的项目:这一镜出场的人 + 角色表(名字、定妆图)。读不到就给空的,调用方按「不知道」处理。
 * inHand:整片生成途中(审片后重做)手上就有剧本,以它为准,不等落库。
 */
export async function loadShotCast(
  projectId: string | undefined, shotNumber: number, inHand?: { script?: ScriptLike; protagonistName?: string },
): Promise<{ names?: string[]; protagonistName?: string; designed: Map<string, string>; looks?: ShotLooks }> {
  const held = namesIn(inHand?.script, shotNumber);
  if (!projectId) return { names: held, protagonistName: inHand?.protagonistName, designed: new Map() };
  try {
    const t = await readCastTable(projectId);
    const names = held || namesIn(t.script, shotNumber);
    const shot = inHand?.script?.shots?.find(s => s.shotNumber === shotNumber);
    const { loadStoryLooks } = await import('./repos/series-look-repo');
    const looks = (await loadStoryLooks(projectId))(shotNumber, names, shot?.shotId);
    return { names, ...(looks ? { looks } : {}), protagonistName: t.planLead || inHand?.protagonistName || t.firstAsset, designed: t.designed };
  } catch (e) {
    console.warn('[refs] 读这一镜的出场角色失败,按「不知道是谁」处理:', e instanceof Error ? e.message.slice(0, 120) : e);
    return { names: held, protagonistName: inHand?.protagonistName, designed: new Map() };
  }
}

/** 已建成的项目整部片的 Cast(用户锁的角色、主角图、角色表)+ 主稿的镜头。封面这种不属于哪一镜的地方用;读不到给空的。 */
export async function loadProjectCast(projectId: string): Promise<{ cast: Cast; shots?: ScriptLike['shots'] }> {
  try {
    const { getDbDriver } = await import('./db-driver');
    const { PROJECT_CONTEXT_COLUMNS, parseProjectContext } = await import('./orchestrator-project-context');
    const row = await getDbDriver().get<Record<string, string | null>>(`SELECT ${PROJECT_CONTEXT_COLUMNS} FROM projects WHERE id = ?`, [projectId]);
    const t = await readCastTable(projectId);
    return { cast: castFromProject(parseProjectContext(row), { designed: t.designed, protagonistName: t.planLead || t.firstAsset }), shots: t.script?.shots };
  } catch (e) {
    console.warn('[refs] 读项目角色失败,封面按文字画:', e instanceof Error ? e.message.slice(0, 120) : e);
    return { cast: {} };
  }
}

/**
 * 封面上画谁、照哪张图画(issue #2 后续:封面原来只按文字画「protagonist 某某」,和片子里的人对不上)。
 * 谁:用户锁了主角就是他;没锁(或锁的是配角)就用调用方给的(剧本里出场最多的人),再不行用角色表第 1 位。
 * 图:用户传的优先,其次定妆图;都没有返回的 imageUrl 为空,只能按文字画。
 */
export function coverSubject(cast: Cast, preferred?: string): { name?: string; imageUrl?: string; fromUser: boolean } {
  const owner = cast.lockedCharacters?.find((c) => c.imageUrl === cast.primaryRef);
  const leadLocked = !!cast.primaryLocked && !!cast.primaryRef && (!owner || owner.role === 'lead');
  const name = (leadLocked ? primaryPerson(cast) : undefined) || preferred || cast.protagonistName;
  if (!name) return leadLocked ? { imageUrl: cast.primaryRef, fromUser: true } : { fromUser: false };
  const mine = userImageFor(name, cast);
  if (mine) return { name, imageUrl: mine, fromUser: true };
  const sheet = cast.designed?.get(roleFor(name, cast) ?? name);
  return { name, ...(sheet ? { imageUrl: sheet } : {}), fromUser: false };
}

/** 重画分镜 / 九宫格 / 一致性重画:这一镜的角色参考图,主图在前。 */
export function storyboardCrefs(names: string[] | undefined, cast: Cast): { cref?: string; cw?: number; extras: string[] } {
  cast = withStoryLooks(cast);
  const subjects = subjectsForShot(names, cast, SINGLE_SHOT_SUBJECT_LIMIT);
  const first = subjects[0];
  const locked = first && lockedFor(first.name, cast);
  return {
    cref: first?.imageUrl || (primaryAbsentFromShot(names, cast) ? undefined : cast.primaryRef),
    ...(locked ? { cw: Math.max(25, Math.min(125, Math.round(locked.cw))) } : {}),
    extras: subjects.slice(1).map((s) => s.imageUrl),
  };
}
