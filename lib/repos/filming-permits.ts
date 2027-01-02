import { getDbDriver, type DbExecutor } from '../db-driver';
import { currentProjectAssets } from '../storyboard-latest';
import { inventorySources } from '../project-inventory';
import { validExpiry, type RightsUse } from '../asset-rights';
import { locationText } from '../location-cards';
import type { PermitReport, PermitRow, PermitSpec, PermitState } from '../filming-permits';
import { projectRights, projectAttachment } from './asset-rights';
import { listProjectAssets } from './asset-repo';
type Stored = PermitSpec & { fingerprint: string; rightsRevision: number };
type Row = { ref: string; revision: number; spec: string };
export class PermitChanged extends Error {}
const visual = new Set(['storyboard', 'video', 'scene', 'cover', 'storyboard-sketch', 'final_video']);
async function visualFiles(id: string, db: DbExecutor) {
  const files = new Map<string, { version: number; fingerprint: string }>();
  for (const row of currentProjectAssets(await listProjectAssets(id, db))) {
    if (!visual.has(row.type)) continue;
    for (const [i, url] of inventorySources(row).entries()) {
      if (!url) continue;
      const { ref, fingerprint } = projectAttachment(id, row.id, i, url, row.version);
      files.set(ref, { version: row.version, fingerprint });
    }
  }
  return files;
}
export async function filmingPermits(
  id: string,
  purpose: RightsUse,
  editable: boolean,
): Promise<PermitReport> {
  const db = getDbDriver();
  const { today, rows } = await projectRights(id, purpose, false, db);
  const files = await visualFiles(id, db);
  const saved = new Map(
    (
      await db.query<Row>('SELECT ref,revision,spec FROM project_filming_permits WHERE project_id=?', [id])
    ).map((x) => [x.ref, x]),
  );
  const result: PermitRow[] = [];
  for (const row of rows) {
    const file = files.get(row.ref);
    if (!file || file.fingerprint !== row.fingerprint) continue;
    const prev = saved.get(row.ref);
    const permit: Stored | undefined = prev ? JSON.parse(prev.spec) : undefined;
    const stale =
      permit &&
      (permit.fingerprint !== row.fingerprint ||
        permit.rightsRevision !== row.revision ||
        row.state === 'changed');
    const state: PermitState = stale
      ? 'stale'
      : !permit
        ? 'pending'
        : permit.status === 'allowed' && permit.expires && permit.expires < today
          ? 'expired'
          : permit.status;
    result.push({
      ...row,
      version: file.version,
      permit: state,
      permitRevision: prev?.revision ?? 0,
      deadline: stale ? '' : (permit?.expires ?? ''),
      ...(editable && !stale && permit ? { record: permit.record } : {}),
    });
  }
  result.sort((a, b) => (a.shot ?? Infinity) - (b.shot ?? Infinity) || a.slot - b.slot);
  return { today, purpose, editable, rows: result };
}
export async function setPermit(id: string, actor: string, value: unknown) {
  const x = value as PermitSpec & Pick<PermitRow, 'ref' | 'revision' | 'fingerprint' | 'permitRevision'>;
  if (
    !x ||
    typeof x.ref !== 'string' ||
    typeof x.fingerprint !== 'string' ||
    !Number.isSafeInteger(x.revision) ||
    !Number.isSafeInteger(x.permitRevision) ||
    x.permitRevision < 0 ||
    x.permitRevision >= 2147483647 ||
    !['allowed', 'exempt', 'denied', 'pending'].includes(x.status) ||
    !validExpiry(x.expires) ||
    (x.status !== 'allowed' && x.expires)
  )
    return null;
  const record = locationText(x.record, 120);
  if (!record) return null;
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const owner = await tx.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?' + lock, [id]);
    if (owner?.user_id !== actor) throw new PermitChanged();
    const file = (await visualFiles(id, tx)).get(x.ref);
    const row = (await projectRights(id, 'internal', false, tx)).rows.find((r) => r.ref === x.ref);
    if (
      !file ||
      file.fingerprint !== x.fingerprint ||
      !row ||
      row.fingerprint !== x.fingerprint ||
      row.revision !== x.revision ||
      row.state === 'changed'
    )
      throw new PermitChanged();
    const spec = JSON.stringify({
      fingerprint: x.fingerprint,
      rightsRevision: row.revision,
      status: x.status,
      expires: x.expires,
      record,
    });
    const saved =
      x.permitRevision === 0
        ? await tx.run(
            'INSERT INTO project_filming_permits(project_id,ref,revision,spec) VALUES(?,?,1,?) ON CONFLICT DO NOTHING',
            [id, x.ref, spec],
          )
        : await tx.run(
            'UPDATE project_filming_permits SET spec=?,revision=revision+1 WHERE project_id=? AND ref=? AND revision=?',
            [spec, id, x.ref, x.permitRevision],
          );
    if (saved.changes !== 1) throw new PermitChanged();
    return { permitRevision: x.permitRevision + 1 };
  });
}
