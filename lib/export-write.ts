import fs from 'node:fs';
import path from 'node:path';
import { probeMediaFull } from './film-health';
import { diskSize, estimateExport, safetyBytes, type ExportBudget } from './export-space';

export class ExportSpaceError extends Error {
  constructor(
    readonly need: number,
    readonly low: boolean,
  ) {
    super(
      (low ? '导出空间不足' : '未能核对导出空间') +
        '。预计需要 ' +
        diskSize(need) +
        '。原成片保留。可核对已结束任务的临时导出目录，勿清理正在使用的文件。',
    );
  }
}
function noSpace(e: unknown) {
  const code = (e as NodeJS.ErrnoException)?.code;
  return (
    code === 'ENOSPC' ||
    code === 'EDQUOT' ||
    (e instanceof Error && /no space left on device|disk quota exceeded|\bENOSPC\b/i.test(e.message))
  );
}
export function exportFailure(e: unknown) {
  const known = e instanceof ExportSpaceError;
  if (!known && !noSpace(e)) return null;
  return Response.json(
    {
      error: known ? e.message : '写入时空间或配额不足。请检查临时卷与导出卷，保留原成片。',
      code: 'export_space',
    },
    { status: known && !e.low ? 503 : 507, headers: { 'Cache-Control': 'private, no-store' } },
  );
}
export async function exportEstimate(source: string, pixels: number) {
  const size = (await fs.promises.stat(source)).size;
  const media = await probeMediaFull(source).catch(() => null);
  return estimateExport(size, media?.durationSec, pixels);
}

// Same-process reservations are per filesystem, including concurrent exports
// from different projects. The on-disk amount has already reduced bavail.
type Lease = { remaining: number };
const reserved = new Map<string, Set<Lease>>();
export async function volumeSpace(dir: string) {
  const [file, volume] = await Promise.all([
    fs.promises.stat(dir, { bigint: true }),
    fs.promises.statfs(dir, { bigint: true }),
  ]);
  if (volume.bsize <= BigInt(0) || volume.bavail < BigInt(0)) throw Error('容量未知');
  return {
    device: file.dev.toString(),
    free: Math.min(Number.MAX_SAFE_INTEGER, Number(volume.bsize * volume.bavail)),
  };
}
function remaining(device: string, own?: Lease) {
  let n = 0;
  for (const lease of reserved.get(device) ?? []) if (lease !== own) n += lease.remaining;
  return n;
}
export async function availableForExport(dir: string) {
  const { device, free } = await volumeSpace(dir);
  return Math.max(0, free - remaining(device));
}
export async function writeExport(
  destination: string,
  budget: ExportBudget,
  render: (filename: string, signal: AbortSignal) => Promise<void>,
) {
  const dir = path.dirname(destination);
  let begin;
  try {
    begin = await volumeSpace(dir);
  } catch {
    throw new ExportSpaceError(budget.needed, false);
  }
  const { device, free } = begin;
  if (free - remaining(device) < budget.needed) throw new ExportSpaceError(budget.needed, true);
  const lease = { remaining: budget.needed - safetyBytes };
  const group = reserved.get(device) ?? new Set<Lease>();
  group.add(lease);
  reserved.set(device, group);
  const controller = new AbortController();
  let folder: string | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let issue: ExportSpaceError | undefined;
  let checking: Promise<void> | undefined;
  try {
    folder = fs.mkdtempSync(path.join(dir, '.wc-export-'));
    const part = path.join(folder, 'render.mp4');
    const check = async () => {
      try {
        const info = await volumeSpace(dir);
        if (info.device !== device) throw Error('目标卷变化');
        const used = fs.statSync(part, { throwIfNoEntry: false })?.size ?? 0;
        lease.remaining = Math.max(0, budget.needed - safetyBytes - used);
        if (info.free - remaining(device, lease) < safetyBytes + lease.remaining)
          issue = new ExportSpaceError(budget.needed, true);
      } catch {
        issue = new ExportSpaceError(budget.needed, false);
      }
      if (issue && !controller.signal.aborted) controller.abort();
    };
    timer = setInterval(() => {
      if (!checking && !issue)
        checking = check().finally(() => {
          checking = undefined;
        });
    }, 500);
    await render(part, controller.signal);
    clearInterval(timer);
    await checking;
    if (!issue) await check();
    if (issue) throw issue;
    const final = fs.lstatSync(part);
    if (!final.isFile() || !final.size) throw Error('未生成有效的导出文件');
    // The staging directory is on the target volume. A failed rename leaves
    // any previous delivery intact. Never unlink the old file to retry.
    fs.renameSync(part, destination);
  } catch (error) {
    if (issue) throw issue;
    if (noSpace(error)) throw new ExportSpaceError(budget.needed, true);
    throw error;
  } finally {
    clearInterval(timer);
    await checking;
    group.delete(lease);
    if (!group.size) reserved.delete(device);
    if (folder)
      try {
        fs.rmSync(folder, { recursive: true, force: true });
      } catch {
        console.warn('[export] 临时导出文件清理失败');
      }
  }
}
export function stopOnLowSpace(command: { kill(signal: 'SIGKILL'): unknown }, signal: AbortSignal) {
  const stop = () => {
    try {
      command.kill('SIGKILL');
    } catch {
      /* process already closed */
    }
  };
  if (signal.aborted) stop();
  else signal.addEventListener('abort', stop, { once: true });
}
