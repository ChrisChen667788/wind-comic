import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { ADDRESS_TERMS_TYPE as kind } from '../asset-visibility';
import { createAsset, listAssetsByType, updateAssetBySelector } from './asset-repo';
import { pickScriptAsset } from '../script-asset';
import { EditionError } from '../language-editions';
import { addressLines, parseTerms, type AddressBook } from '../address-terms';

function parse(raw: string | null) {
  try {
    return JSON.parse(raw || 'null');
  } catch {
    return null;
  }
}
async function load(tx: DbExecutor, id: string, user: string, lang: string, lock = false) {
  const row = await tx.get<{ script_data: string | null }>(
    'SELECT script_data FROM projects WHERE id=? AND user_id=?' + (lock ? ' FOR UPDATE' : ''),
    [id, user],
  );
  if (!row) throw new EditionError('仅项目所有者可核对称谓。', 403);
  if (lock)
    await tx.query(
      "SELECT id FROM project_assets WHERE project_id=? AND type IN ('script',?) ORDER BY id FOR UPDATE",
      [id, kind],
    );
  const primary = pickScriptAsset(await listAssetsByType(id, 'script', tx)).row;
  const script = parse(primary ? primary.data : row.script_data);
  if (!script) throw new EditionError('请先核对主稿。', 422);
  const lines = addressLines(script);
  const rows = (await listAssetsByType(id, kind, tx)).filter((r) => r.name === lang);
  const entries = rows.length === 0 ? [] : parseTerms(parse(rows[0].data)?.entries);
  if (!entries || rows.length > 1) throw new EditionError('称谓记录异常，已保留原数据。');
  const revision = createHash('sha256')
    .update(JSON.stringify([id, lang, lines, rows[0]?.id, entries]))
    .digest('hex');
  return { book: { lines, entries, revision }, exists: rows.length > 0 };
}
export async function readAddressBook(id: string, user: string, lang: string): Promise<AddressBook> {
  return (await load(getDbDriver(), id, user, lang)).book;
}
export async function writeAddressBook(
  id: string,
  user: string,
  lang: string,
  revision: unknown,
  raw: unknown,
) {
  const entries = parseTerms(raw);
  if (!entries)
    throw new EditionError('请核对人物、场次、称谓和别名。同一说话人和场次不能重复登记同一对象或别名。', 400);
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const { book, exists } = await load(tx, id, user, lang, db.dialect === 'postgres');
    if (book.revision !== revision) throw new EditionError('主稿或称谓表已更新，请保留修改后重新读取。');
    const unchanged = new Set(book.entries.map((e) => JSON.stringify(e)));
    for (const entry of entries) {
      if (
        !unchanged.has(JSON.stringify(entry)) &&
        !book.lines.some(
          (l) => l.speaker === entry.speaker && (entry.scene === null || entry.scene === l.scene),
        )
      )
        throw new EditionError('该场次没有这名角色的明确对白。', 422);
    }
    if (JSON.stringify(entries) === JSON.stringify(book.entries)) return book;
    if (exists) await updateAssetBySelector(id, { type: kind, name: lang }, { data: { entries } }, tx);
    else await createAsset({ projectId: id, type: kind, name: lang, data: { entries } }, tx);
    return (await load(tx, id, user, lang)).book;
  });
}
