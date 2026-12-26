/**
 * lib/storage-references — 「哪些磁盘文件还有人用」(v13.35)。两条清理路径共用这一份答案。
 *
 * 修前两条路径(asset-storage 的 cleanup、cleanup-media 的 sweepDir)都只看 `project_assets` 的
 * persistent_url / media_urls 两列。可引用文件的地方早就不止那里:角色库、全局资产库的头像、
 * 项目封面、评论附件、导演台舞台数据里的模型地址……存在这些地方的文件满 30 天会被当成没人要的删掉。
 * 3D 模型素材库整个就存在另一张表里,不修这里,入库的模型一个月后全部打不开。
 *
 * 现在:**扫所有表的所有文本列**。以后加新表、新字段不必再记得回来登记 ——
 * 「忘了登记」正是上面这个洞的成因。多保护几个没用的文件只是多占点磁盘,删错找不回来。
 */

/** 内容寻址存储的 key:十六进制(sha256 截断到 32 位;resolveByKey 认 16–64 位),不管出现在 ?key=、对象存储直链还是单独一列里 */
const KEY_RE = /[a-f0-9]{16,64}/gi;
const NAME_RE = /([A-Za-z0-9._-]+\.(?:mp4|mov|webm|png|jpe?g|webp|gif|svg|mp3|wav|m4a|aac|srt|edl|xml|aaf|glb))/gi;

export interface StorageReferences {
  /** storage/assets 的内容 key(小写) */
  keys: Set<string>;
  /** composed / exports / media 里的文件名 */
  names: Set<string>;
}

/** 从一段文本里认出文件引用。URL 编码过的也要认:`%2Fcomposed%2Ffinal-1.mp4` 直接抽会得到 `2Ffinal-1.mp4`(v12.394) */
export function extractReferences(text: string, into: StorageReferences): void {
  const forms = [text];
  // 最多解三层:URL 套在另一个 URL 的参数里就会编码两遍
  for (let s = text; s.includes('%') && forms.length < 4;) {
    let d: string;
    // 孤立的 % 会让 decodeURIComponent 抛 —— 退一步只还原路径与参数里的分隔符
    try { d = decodeURIComponent(s); } catch { d = s.replace(/%2F/gi, '/').replace(/%3D/gi, '=').replace(/%25/g, '%'); }
    if (d === s) break;
    forms.push(s = d);
  }
  for (const s of forms) {
    for (const m of s.matchAll(KEY_RE)) into.keys.add(m[0].toLowerCase());
    for (const m of s.matchAll(NAME_RE)) into.names.add(m[1]);
  }
}

/** 最短的引用也有这么长(`/a/b.mp4` 之类),更短的单元格不必取出来 */
const MIN_LEN = 8;
const PAGE = 200;

/**
 * 读全库的文件引用。读不了就抛 —— 调用方据此整轮不删。
 *
 * PG 部署直接抛:这里读的是本机 SQLite,业务数据却在 PG。从 SQLite 迁过去的部署,
 * 旧库里还留着一部分引用,「一个都没被引用就停手」那道自检拦不住,新文件会被当成没人要的删掉。
 */
export async function collectStorageReferences(): Promise<StorageReferences> {
  if (['pg', 'postgres'].includes((process.env.DB_DRIVER || 'sqlite').toLowerCase())) {
    throw new Error('DB_DRIVER=pg 时不支持按引用清理:引用在 PostgreSQL 里,这里只读得到本机 SQLite');
  }
  const { db } = await import('./db');
  const out: StorageReferences = { keys: new Set(), names: new Set() };
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  for (const { name: t } of tables) {
    const cols = (db.prepare(`PRAGMA table_info(${q(t)})`).all() as { name: string }[]).map((c) => c.name);
    if (!cols.length) continue;
    // 分页取、页间让出执行权:better-sqlite3 是同步的,一口气扫完大库会让所有请求一起等。
    // 不用 iterate() —— 游标开着时这条连接上别的查询会直接报「connection is busy」。
    const page = db.prepare(`SELECT rowid AS "__rowid", ${cols.map(q).join(', ')} FROM ${q(t)} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`);
    for (let last = Number.MIN_SAFE_INTEGER; ;) {
      const rows = page.all(last) as Record<string, unknown>[];
      for (const r of rows) {
        for (const c of cols) { const v = r[c]; if (typeof v === 'string' && v.length >= MIN_LEN) extractReferences(v, out); }
        last = Number(r.__rowid);
      }
      if (rows.length < PAGE) break;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  return out;
}
