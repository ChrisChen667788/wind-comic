/**
 * v9.0.3c — 角色库仓库 (async, 走 DbDriver).
 *
 * PG 迁移阶段十一新建 repo 第三个: character_library 域 (用户的可复用角色档案)。
 * SQLite/PG 双驱动, 占位符统一 `?`。返回 **原始行** (snake_case) —— 路由各自做
 * snake→camel + JSON.parse 映射, 迁移时改动最小。
 * 角色路由先核对归属。旧版部分更新和修订写入都在事务内锁定角色。
 *
 * 单测: tests/v9-0-3c-character-repo.test.ts.
 */
import { readEditions, reviseEdition } from '../character-editions';
import { nanoid } from 'nanoid';
import { getDbDriver } from '../db-driver';

export interface CharacterRow {
  id: string;
  user_id: string;
  name: string;
  description: string;
  appearance: string;
  visual_tags: string;     // JSON
  image_urls: string;      // JSON
  style_keywords: string;
  usage_count: number;
  editions?: string | null;
  aliases?: string | null;
  profile: string | null;          // v6.0.1
  source_token_id: string | null;  // v4.0.1 (cameo import)
  created_at: string;
  updated_at: string;
}

export async function getCharacter(id: string): Promise<CharacterRow | null> {
  return getDbDriver().get<CharacterRow>('SELECT * FROM character_library WHERE id = ?', [id]);
}

export async function listCharactersByUser(userId: string): Promise<CharacterRow[]> {
  return getDbDriver().query<CharacterRow>(
    'SELECT * FROM character_library WHERE user_id = ? ORDER BY created_at DESC', [userId],
  );
}

export interface CreateCharacterInput {
  id?: string;
  userId: string;
  name: string;
  description?: string;
  appearance?: string;
  visualTags?: string[];
  imageUrls?: string[];
  aliases?: string[];
  styleKeywords?: string;
}

export async function createCharacter(input: CreateCharacterInput): Promise<CharacterRow> {
  const id = input.id || nanoid();
  const ts = new Date().toISOString();
  await getDbDriver().run(
    `INSERT INTO character_library
      (id, user_id, name, description, appearance, visual_tags, image_urls, style_keywords, usage_count, created_at, updated_at, aliases)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id, input.userId, input.name, input.description ?? '', input.appearance ?? '',
      JSON.stringify(input.visualTags ?? []), JSON.stringify(input.imageUrls ?? []),
      input.styleKeywords ?? '', 0, ts, ts, JSON.stringify(input.aliases ?? []),
    ],
  );
  const row = await getCharacter(id);
  if (!row) throw new Error('createCharacter: 插入后读取失败');
  return row;
}

export interface UpdateCharacterFields {
  name: string;
  description: string;
  appearance: string;
  visualTags: string[];
  imageUrls: string[];
  styleKeywords: string;
  usageCount: number;
}

/** 仅修改提交的字段，未提交的字段沿用事务内读取的值。 */
// A legacy PUT may change appearance. Serialize it with edition saves so a usage-only
// update cannot put back values it read before another editor committed a change.
export async function updateCharacter(id: string, f: Partial<UpdateCharacterFields>, owner?: string): Promise<CharacterRow | null> {
  const db = getDbDriver();
  return db.transaction(async tx => {
    const row = await tx.get<CharacterRow>('SELECT * FROM character_library WHERE id = ?' + (db.dialect === 'postgres' ? ' FOR UPDATE' : ''), [id]);
    if (!row || (owner !== undefined && row.user_id !== owner)) return null;
    const appearance = f.appearance ?? row.appearance;
    const changed = appearance !== row.appearance;
    const history = changed ? JSON.stringify(reviseEdition(readEditions(row.editions,row.appearance),'appearance',appearance)) : row.editions;
    const visual = changed || (f.name ?? row.name) !== row.name || (f.styleKeywords ?? row.style_keywords) !== row.style_keywords ||
      (!appearance && (f.description ?? row.description) !== row.description);
    await tx.run(
      `UPDATE character_library SET name=?,description=?,appearance=?,visual_tags=?,image_urls=?,style_keywords=?,
        usage_count=?,updated_at=?,editions=?,profile=? WHERE id=? AND user_id=?`,
      [f.name ?? row.name, f.description ?? row.description, appearance, f.visualTags == null ? row.visual_tags : JSON.stringify(f.visualTags),
       f.imageUrls == null ? row.image_urls : JSON.stringify(f.imageUrls), f.styleKeywords ?? row.style_keywords,
       f.usageCount ?? row.usage_count, new Date().toISOString(), history ?? null, visual ? null : row.profile, id, row.user_id],
    );
    return tx.get<CharacterRow>('SELECT * FROM character_library WHERE id = ?', [id]);
  });
}

/** A delayed render must not overwrite a newer look or replace an updated image list. */
export async function updateCharacterProfile(id: string, profileJson: string, imageUrls?: string[], expected?: CharacterRow): Promise<boolean> {
  const db = getDbDriver();
  return db.transaction(async tx => {
    const row = await tx.get<CharacterRow>('SELECT * FROM character_library WHERE id = ?' + (db.dialect === 'postgres' ? ' FOR UPDATE' : ''), [id]);
    if (!row) return false;
    if (expected) {
      const fields = ['user_id','name','description','appearance','style_keywords','image_urls','profile'] as const;
      if (fields.some(k => row[k] !== expected[k])) return false;
      const a = readEditions(row.editions,row.appearance);
      const b = readEditions(expected.editions,expected.appearance);
      if ((['costume','appearance'] as const).some(k => a[k].at(-1)?.revision !== b[k].at(-1)?.revision)) return false;
    }
    const r = await tx.run('UPDATE character_library SET profile=?,image_urls=?,updated_at=? WHERE id=? AND user_id=?',
      [profileJson,imageUrls === undefined ? row.image_urls : JSON.stringify(imageUrls),new Date().toISOString(),id,row.user_id]);
    return r.changes > 0;
  });
}

export async function deleteCharacter(id: string): Promise<boolean> {
  const r = await getDbDriver().run('DELETE FROM character_library WHERE id = ?', [id]);
  return r.changes > 0;
}
