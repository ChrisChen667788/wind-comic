/**
 * 锁角色净化(v12.198.0,纯函数)。
 *
 * 从 create-pipeline 抽取:请求体传入的 lockedCharacters 常来自前端/模板/外部导入,
 * 必须严格白名单校验(name/role/cw/imageUrl + traits 六维),挡任意 JSON 注入。
 * 硬上限 3 个(与前端 UI 一致)。create-pipeline 与项目详情页「角色档案」API 共用,
 * 保证两条写入路径的净化语义逐字节一致。
 */
import { canAddReference, legacyRoles, purposeOrder, standardSlots, orderReferences, type RefRole } from './reference-purpose';
import { matchCharacterName } from './consistency-policy';

/** 角度参考图(v12.447):正面之外的其它角度,给多图参考引擎用 */
export interface CharacterAngleRef {
  /** 与 lib/elements-registry 的 AssetRole 同一词表 */
  role: RefRole;
  url: string;
}

/** 通用角度图上限。四种用途分别有图时允许各一张。 */
export const MAX_ANGLE_REFS = standardSlots;

export interface SanitizedLockedCharacter {
  name: string;
  role: 'lead' | 'antagonist' | 'supporting' | 'cameo';
  cw: number;
  imageUrl: string;
  /**
   * v12.447:多角度参考图。此前这一路**全程被剥**:装配层(elements-registry)早就会读
   * `refs` 并产出 `reference_image_urls`,但两道白名单只放行 name/role/cw/imageUrl/traits,
   * 于是角色库出的转身图永远到不了出片端 —— 造好没接线,本仓最顽固的一类毛病。
   */
  refs?: CharacterAngleRef[];
  traits?: {
    name: string;
    gender: 'male' | 'female' | 'unknown';
    ageGroup: string;
    build: string;
    skinTone: string;
    appearance: string;
    costume: string;
    personality: string;
    signature: string;
    confident: boolean;
  };
}

/**
 * 角度图地址收不收:公网地址,或者本站存的图 —— 本机存储时上传接口返回的是 `/api/serve-file?key=…`。
 * 原来只收 http(s),自部署默认的本机存储下上传的角度图在这里就被丢掉,界面上看得见、出片时一张都没用上(issue #2)。
 * 本站的图交给引擎前由 lib/engine-refs 转成内嵌图。别的站内路径不收(上传只会给出这两种),内嵌图(data:)也不收(太大,不往库里存)。
 */
export function isAngleRefAddress(u: unknown): u is string {
  if (typeof u !== 'string' || !u) return false;
  return /^https?:\/\//i.test(u) || u.startsWith('/api/serve-file?');
}

/** v12.447:角度图里能交给引擎通道的地址 —— 编排器几处共用这一份过滤,不各写一份 */
export function angleRefUrls(refs: ReadonlyArray<{ url?: unknown; role?:unknown }> | undefined): string[] {
  return orderReferences(refs || []).map((r) => r?.url).filter(isAngleRefAddress);
}

/**
 * v12.447:按角色名取锁定角色的角度图 —— 整片生成的 mrBundle 与元素注册表手里只有名字。
 * 名字按 matchCharacterName 认(繁简、全半角、标点不算不同;说不准就不认),与「这一镜锁谁」同一套规则。
 */
export function findAngleRefs<T extends { url: string }>(
  locked: ReadonlyArray<{ name?: string; refs?: T[] }> | undefined, name: string | undefined, known?: Iterable<string>,
): T[] | undefined {
  const list = (locked || []).filter((l): l is { name: string; refs?: T[] } => typeof l?.name === 'string');
  const refs = matchCharacterName(name, list, known)?.refs;
  return refs && refs.length ? refs : undefined;
}

const ROLES = ['lead', 'antagonist', 'supporting', 'cameo'];
const ANGLE_ROLES: readonly string[] = [...legacyRoles,...purposeOrder];

/**
 * 净化角度图:只收公网地址和本站存的图(isAngleRefAddress)、按用途去重和限数。
 * 不认识的角色名归一到 'detail' 而不是丢弃 —— 用户传了图却整张消失,比标签不准更糟。
 */
function sanitizeAngleRefs(v: unknown, frontUrl: string): CharacterAngleRef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>([frontUrl]);
  const out: CharacterAngleRef[] = [];
  for (const r of v) {
    const url = typeof r?.url === 'string' ? r.url.trim() : '';
    if (!isAngleRefAddress(url) || seen.has(url)) continue;
    if (!canAddReference(out,r?.role)) continue;
    seen.add(url);
    out.push({ role: (ANGLE_ROLES.includes(r?.role) ? r.role : 'detail') as CharacterAngleRef['role'], url });
    if (out.length >= purposeOrder.length) break;
  }
  return out.length ? out : undefined;
}
const AGE_GROUPS = ['童年', '少年', '青年', '中年', '老年', '未明示'];

/** 单个 traits 白名单净化;非对象 → undefined。 */
function sanitizeTraits(t: any): SanitizedLockedCharacter['traits'] | undefined {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return undefined;
  return {
    name: typeof t.name === 'string' ? t.name.slice(0, 40) : '',
    gender: ['male', 'female', 'unknown'].includes(t.gender) ? t.gender : 'unknown',
    ageGroup: AGE_GROUPS.includes(t.ageGroup) ? t.ageGroup : '未明示',
    build: typeof t.build === 'string' ? t.build.slice(0, 60) : '未明示',
    skinTone: typeof t.skinTone === 'string' ? t.skinTone.slice(0, 30) : '未明示',
    appearance: typeof t.appearance === 'string' ? t.appearance.slice(0, 100) : '未明示',
    costume: typeof t.costume === 'string' ? t.costume.slice(0, 100) : '未明示',
    personality: typeof t.personality === 'string' ? t.personality.slice(0, 60) : '未明示',
    signature: typeof t.signature === 'string' ? t.signature.slice(0, 60) : '未明示',
    confident: t.confident === true,
  };
}

/** 净化锁角色数组:滤掉无 imageUrl/无 name 的槽位,截前 3,白名单每个字段。 */
export function sanitizeLockedCharacters(list: unknown): SanitizedLockedCharacter[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((c: any) => c && typeof c.imageUrl === 'string' && c.imageUrl && typeof c.name === 'string' && c.name.trim())
    .slice(0, 3)
    .map((c: any) => {
      const safeTraits = sanitizeTraits(c?.traits);
      const imageUrl = String(c.imageUrl);
      const refs = sanitizeAngleRefs(c?.refs, imageUrl);
      return {
        name: String(c.name).trim().slice(0, 40),
        role: (ROLES.includes(c.role) ? c.role : 'lead') as SanitizedLockedCharacter['role'],
        cw: Number.isFinite(c.cw) ? Math.max(25, Math.min(125, Math.round(c.cw))) : 100,
        imageUrl,
        ...(safeTraits ? { traits: safeTraits } : {}),
        ...(refs ? { refs } : {}),
      };
    });
}
