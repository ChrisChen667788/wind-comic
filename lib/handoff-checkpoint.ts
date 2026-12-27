import { createHash, randomUUID } from 'node:crypto';
import { readFile, lstat } from 'node:fs/promises';
import { getDbDriver } from './db-driver';
import { parseHandoffIndex, HandoffCheckError } from './handoff-check';
import { type HandoffIndex, handoffLimits } from './handoff-format';
import { createHandoffCopy, verifyMedia, types, type Extension } from './handoff-restore';
import { readHandoffBody } from './handoff-request';
import { storagePut, ensureLocalCopy } from './storage';

type Entry = { file: string; bytes: number; url?: string };
type Checkpoint = { manifest_hash: string; files_json: string; project_id: string | null };
const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const at = (offset = 0) => new Date(Date.now() + offset).toISOString();
const expiry = 24 * 3600 * 1000;
const busy = '正在保存这一份导入，请稍后继续。';
const missing = '找不到有效的导入记录，请重新选择交接包。';
export class ImportProblem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function list(index: HandoffIndex) {
  const files = new Map<string, Entry>();
  for (const m of index.media) if (m.state === 'ready') files.set(m.file, { file: m.file, bytes: m.bytes });
  return Array.from(files.values());
}
function response(entries: Entry[]) {
  return { saved: entries.filter((e) => e.url).map((e) => e.file), total: entries.length };
}
async function intact(entry: Entry) {
  const path = await ensureLocalCopy(entry.file.slice(6, 38), entry.file.slice(70));
  if (!path) return false;
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size !== entry.bytes || digest(await readFile(path)) !== entry.file.slice(6, 70))
    throw new ImportProblem(422, '已保存的素材完整性异常，请管理员核查存储。');
  return true;
}

// Each operation acquires a short database lease. Storage I/O never holds a SQL transaction.
export async function transferHandoff(req: Request, userId: string) {
  const db = getDbDriver();
  const id = req.headers.get('x-wind-session') || '';
  if (
    req.headers.get('x-wind-import') !== 'resume-copy' ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
  )
    throw new ImportProblem(400, missing);
  const where = 'id=? AND user_id=?';
  const key = [id, userId];
  const cutoff = at(-expiry);
  const method = req.method;
  if (method === 'DELETE') {
    // A late cancellation must not remove a committed project or its receipt.
    const result = await db.run(
      'DELETE FROM handoff_imports WHERE ' + where + ' AND project_id IS NULL',
      key,
    );
    if (!result.changes) {
      const row = await db.get<Checkpoint>('SELECT project_id FROM handoff_imports WHERE ' + where, key);
      if (row?.project_id) return { projectId: row.project_id };
    }
    return { cancelled: true };
  }
  const body = await readHandoffBody(req, method === 'PUT' ? handoffLimits.single : handoffLimits.index);
  const hash = digest(body);
  const index = method === 'PUT' ? null : parseHandoffIndex(body);
  req.signal.throwIfAborted();
  if (method === 'POST' && index) {
    await db.run('DELETE FROM handoff_imports WHERE updated_at < ?', [cutoff]);
    const current = await db.get('SELECT id FROM handoff_imports WHERE ' + where, key);
    if (!current) {
      if (req.headers.get('x-wind-continue') === '1') throw new ImportProblem(404, missing);
      const count = await db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM handoff_imports WHERE user_id=? AND project_id IS NULL',
        [userId],
      );
      if (Number(count?.n) >= 20) throw new ImportProblem(429, '待处理的导入过多，请先完成或撤销已有任务。');
      await db.run(
        'INSERT INTO handoff_imports(id,user_id,manifest_hash,files_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
        [...key, hash, JSON.stringify(list(index)), at()],
      );
    }
  }
  const lease = randomUUID();
  const result = await db.run(
    'UPDATE handoff_imports SET lease=?,lease_until=? WHERE ' +
      where +
      ' AND updated_at>=? AND (lease IS NULL OR lease_until<=?)',
    [lease, at(4 * 60 * 1000), ...key, cutoff, at()],
  );
  if (!result.changes) {
    const existing = await db.get('SELECT id FROM handoff_imports WHERE ' + where + ' AND updated_at>=?', [
      ...key,
      cutoff,
    ]);
    throw existing ? new ImportProblem(409, busy) : new ImportProblem(404, missing);
  }
  const owned = where + ' AND lease=?';
  const args = [...key, lease];
  try {
    const row = await db.get<Checkpoint>('SELECT * FROM handoff_imports WHERE ' + owned, args);
    if (!row) throw new ImportProblem(404, missing);
    if (index && row.manifest_hash !== hash)
      throw new ImportProblem(409, '原始清单已经改变，请重新选择原交接包。');
    if (row.project_id) return { projectId: row.project_id };
    const entries: Entry[] = JSON.parse(row.files_json);
    const save = async () => {
      const saved = await db.run('UPDATE handoff_imports SET files_json=?,updated_at=? WHERE ' + owned, [
        JSON.stringify(entries),
        at(),
        ...args,
      ]);
      if (saved.changes !== 1) throw new ImportProblem(409, missing);
    };
    if (method === 'PUT') {
      const item = entries.find((e) => e.file === req.headers.get('x-wind-file'));
      if (!item || hash !== item.file.slice(6, 70) || body.byteLength !== item.bytes)
        throw new HandoffCheckError('digest');
      if (!item.url) {
        const ext = item.file.slice(71) as Extension;
        try {
          await verifyMedia(ext, body, req.signal);
        } catch {
          throw new HandoffCheckError('corrupt');
        }
        req.signal.throwIfAborted();
        const saved = await storagePut(body, types[ext], '.' + ext);
        item.url = saved.url;
        await save();
      }
      return response(entries);
    }
    if (!index) throw new HandoffCheckError('index');
    // After a restart an old receipt may outlive a missing local object.
    for (const item of entries) {
      req.signal.throwIfAborted();
      if (item.url && !(await intact(item))) delete item.url;
    }
    await save();
    if (method === 'POST') return response(entries);
    const saved = new Map<string, {url:string}>();
    for (const item of entries) {
      if (!item.url) throw new ImportProblem(409, '有素材尚未保存，请继续导入以补齐缺件。');
      saved.set(item.file, {url:item.url});
    }
    // Do not release the lease in finally until the receipt transaction has committed.
    return await db.transaction(async (tx) => {
      const copy = await createHandoffCopy(index, saved, userId, tx, req.signal);
      const done = await tx.run(
        "UPDATE handoff_imports SET project_id=?,files_json='[]',updated_at=? WHERE " +
          owned +
          ' AND project_id IS NULL',
        [copy.projectId, at(), ...args],
      );
      if (done.changes !== 1) throw new ImportProblem(409, missing);
      return { projectId: copy.projectId };
    });
  } finally {
    await db.run('UPDATE handoff_imports SET lease=NULL,lease_until=NULL WHERE ' + owned, args);
  }
}
