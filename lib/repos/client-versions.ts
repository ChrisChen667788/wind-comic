import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getDbDriver } from '../db-driver';
import { listAssetsByType } from './asset-repo';
import { readBrands } from './brand-kits';
import { isPlaceholderAsset } from '../placeholder-provenance';
import { finalSource, finalAsset } from '../series-cut-review';
import { readLocalMedia } from '../handoff-media';
import { projectTextFilter } from '../project-handoff';
import { resolveFFprobePath } from '../ffmpeg-bin';
import {
  channels,
  shapes,
  versionLanguages,
  currentVersions,
  fitsTarget,
  type ClientVersionReport,
  type ClientEvent,
  type ClientTarget,
  type ClientFilm,
  type Decision,
} from '../client-versions';

const digest = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');
export class VersionChanged extends Error {}
export class InvalidTarget extends Error {}
export class DecisionDenied extends Error {}
function target(input: unknown): ClientTarget {
  const v = input as ClientTarget;
  const market = typeof v?.market === 'string' ? v.market.normalize('NFKC').trim() : '';
  const safe = projectTextFilter(() => {});
  if (
    !market ||
    !safe(market, 32) ||
    !/^[\p{Letter}\p{Mark}\p{Number} ()·-]+$/u.test(market) ||
    typeof v.channel !== 'string' ||
    !Object.hasOwn(channels, v.channel) ||
    typeof v.language !== 'string' ||
    !Object.hasOwn(versionLanguages, v.language) ||
    !shapes.includes(v.aspect) ||
    !Number.isSafeInteger(v.limit) ||
    v.limit < 1 ||
    v.limit > 600
  )
    throw new InvalidTarget();
  return { market, channel: v.channel, language: v.language, aspect: v.aspect, limit: v.limit };
}
async function readFilm(
  id: string,
  kit: string,
  revision: number,
  signal?: AbortSignal,
): Promise<ClientFilm | null> {
  const rows = await listAssetsByType(id, 'final_video'),
    file = finalAsset(rows);
  if (!file || isPlaceholderAsset(file)) return null;
  let run;
  try {
    run = JSON.parse(file.data)?.brandRun;
  } catch {
    return null;
  }
  if (run?.id !== kit || run?.revision !== revision || typeof run?.run !== 'string' || !run.run) return null;
  const media = await readLocalMedia(finalSource(rows), signal);
  if (media.state !== 'ready' || media.bytes.subarray(4, 8).toString() !== 'ftyp') return null;
  const dir = await mkdtemp(join(tmpdir(), 'version-review-'));
  try {
    await writeFile(join(dir, 'film.mp4'), media.bytes);
    const { stdout } = await promisify(execFile)(
      resolveFFprobePath(),
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-enable_drefs',
        '0',
        '-select_streams',
        'v',
        '-show_streams',
        '-show_format',
        '-of',
        'json',
        'film.mp4',
      ],
      { cwd: dir, timeout: 15000, maxBuffer: 262144, signal },
    );
    const { streams, format } = JSON.parse(stdout);
    const milliseconds = Math.ceil(Number(format.duration) * 1000);
    if (streams?.length !== 1 || !Number.isSafeInteger(milliseconds) || milliseconds <= 0) return null;
    const [{ width, height, sample_aspect_ratio: sar, side_data_list: rotation, tags }] = streams;
    if (
      !Number.isSafeInteger(width) ||
      width < 1 ||
      !Number.isSafeInteger(height) ||
      height < 1 ||
      (sar && sar !== '1:1') ||
      Number(tags?.rotate ?? 0) !== 0 ||
      rotation?.some((s: { rotation?: number }) => s.rotation)
    )
      return null;
    const bytes = digest(media.bytes);
    return {
      digest: bytes,
      stamp: digest(JSON.stringify([id, kit, revision, file.id, file.version, run.run, bytes])),
      width,
      height,
      milliseconds,
      kitRevision: revision,
    };
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export async function versions(id: string, kitId: string, owner: boolean, signal?: AbortSignal) {
  const { kits, rights } = await readBrands(id);
  const kit = kits.find((k) => k.id === kitId);
  if (!kit) throw new VersionChanged();
  const row = await getDbDriver().get<{ revision: number; entries: string }>(
    'SELECT revision,entries FROM project_client_versions WHERE project_id=? AND kit_id=?',
    [id, kitId],
  );
  const film = kit.ready ? await readFilm(id, kitId, kit.revision, signal) : null;
  if (film) {
    // Keep grants in the stamp, never put internal notes or names in it.
    const grants = rights.rows
      .map((r) => [r.ref, r.fingerprint, r.revision, r.state])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    film.stamp = digest(JSON.stringify([film.stamp, grants]));
  }
  const report: ClientVersionReport = {
    film,
    revision: row?.revision ?? 0,
    events: row ? JSON.parse(row.entries) : [],
    canDecide: owner,
    pending: rights.pending,
  };
  return { kit, report, rights };
}
export async function decideVersion(
  id: string,
  kitId: string,
  owner: boolean,
  input: unknown,
  signal?: AbortSignal,
  authorize?: () => Promise<boolean>,
) {
  const b = input as {
    kitId: string;
    revision: number;
    sequence: number;
    slot: string;
    action: Decision | 'export';
    target: ClientTarget;
    note: string;
    stamp: string;
  };
  if (!b || !['submit', 'approve', 'reject', 'withdraw', 'export'].includes(b.action))
    throw new InvalidTarget();
  if (!owner && b.action !== 'submit' && b.action !== 'export') throw new DecisionDenied();
  const { kit, report } = await versions(id, kitId, owner, signal);
  const { events, film, revision } = report;
  if (b.kitId !== kitId || revision !== b.revision) throw new VersionChanged();
  if (authorize && !(await authorize())) throw new DecisionDenied();
  const previous = currentVersions(events).find((e) => e.sequence === b.sequence);
  let item: Omit<ClientEvent, 'action' | 'sequence' | 'note' | 'at'>;
  if (b.action === 'submit') {
    const spec = target(b.target);
    if (!film || film.stamp !== b.stamp) throw new VersionChanged();
    if (!fitsTarget(film, spec)) throw new InvalidTarget();
    const slot = digest(JSON.stringify([id, kitId, { ...spec, market: spec.market.toLowerCase() }]));
    const latest = currentVersions(events).find((r) => r.slot === slot);
    if (
      latest &&
      latest.film.stamp === film.stamp &&
      (latest.action === 'submit' || latest.action === 'approve')
    )
      throw new VersionChanged();
    item = { target: spec, slot, film };
  } else {
    if (!previous || b.target !== undefined || previous.slot !== b.slot || previous.film.stamp !== b.stamp)
      throw new VersionChanged();
    if (b.action !== 'withdraw' && (!film || film.stamp !== previous.film.stamp)) throw new VersionChanged();
    if (b.action === 'export') {
      if (!film || previous.action !== 'approve' || report.pending) throw new VersionChanged();
      const latest = await getDbDriver().get<{ revision: number }>(
        'SELECT revision FROM project_client_versions WHERE project_id=? AND kit_id=?',
        [id, kitId],
      );
      if (latest?.revision !== revision) throw new VersionChanged();
      // Use only the approved row. The browser cannot override its market or pass another clip.
      return {
        card: {
          format: 1,
          client: kit.client,
          brand: kit.brand,
          product: kit.product,
          edition: kit.revision,
          version: previous.sequence,
          approvedAt: previous.at,
          target: previous.target,
          media: {
            sha256: film.digest,
            width: film.width,
            height: film.height,
            durationMs: film.milliseconds,
          },
        },
      };
    }
    if (
      b.action === 'withdraw'
        ? previous.action !== 'approve' && previous.action !== 'submit'
        : previous.action !== 'submit'
    )
      throw new VersionChanged();
    item = { target: previous.target, film: previous.film, slot: previous.slot };
  }
  const note = projectTextFilter(() => {})(b.note, 300).trim();
  if (!note || /[\p{Cc}\p{Cf}]/u.test(note)) throw new InvalidTarget();
  const next = revision + 1;
  events.push({ ...item, note, action: b.action, sequence: next, at: new Date().toISOString() });
  const params = [JSON.stringify(events), id, kitId];
  const db = getDbDriver();
  const updated =
    revision === 0
      ? await db.run(
          'INSERT INTO project_client_versions(entries,project_id,kit_id,revision) VALUES(?,?,?,1) ON CONFLICT(project_id,kit_id) DO NOTHING',
          params,
        )
      : await db.run(
          'UPDATE project_client_versions SET entries=?,revision=revision+1 WHERE project_id=? AND kit_id=? AND revision=?',
          [...params, revision],
        );
  if (updated.changes !== 1) throw new VersionChanged();
  return { revision: next };
}
