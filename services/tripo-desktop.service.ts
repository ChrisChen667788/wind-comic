/** Optional local bridge. The only credential is the operator's existing broker session.
 * No client-supplied executable, file name, task id, project, or owner is accepted. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { mockEnginesEnabled } from '@/lib/mock-providers';
import { findUserById } from '@/lib/repos/user-repo';
import { requireLiveEngine } from '@/lib/engine-access';
import { generationCredits, isDualMode, studioEstimate, type DesktopInfo, type DesktopLimits, type DesktopMode } from '@/lib/stage-model-generate';
import type { JobRow } from '@/lib/repos/stage-model-job-repo';
import type { TripoImage } from './tripo.service';

type Reply = Record<string, unknown>;
const digest = (v: Buffer | string) => createHash('sha256').update(v).digest('hex');
const ref = (id: string) => ({ project: 'wind-comic', source: 'wind', request_id: 'wind-' + id });
const positive = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
const credit = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

export async function desktopOwner(userId: string): Promise<boolean> {
  if (mockEnginesEnabled() || !userId || !['', 'sqlite'].includes((process.env.DB_DRIVER || '').toLowerCase())) return false;
  try {
    const root = await realpath(/* turbopackIgnore: true */ process.cwd());
    const file = join(homedir(), '.config', 'wind-comic', digest(root) + '.tripo-owner');
    const stat = await lstat(file);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size >= 1024 ||
      (await readFile(file, 'utf8')).trim() !== userId) return false;
    const account = await findUserById(userId);
    return !!account && account.email.trim().toLowerCase() !== 'demo@qfmanju.ai';
  } catch { return false; }
}

/** stdin only. Never echo stderr, signed URLs or local file paths back to the browser. */
async function run(userId: string, op: 'status' | 'quote' | 'submit' | 'poll' | 'archive', data: object): Promise<Reply> {
  requireLiveEngine();
  if (!await desktopOwner(userId)) throw Error('本机路由未绑定');
  const home = homedir();
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error('本机路由不可用'));
    const child = execFile(join(home, '.local', 'bin', 'tripo-router'), [op], {
      cwd: home, maxBuffer: 512 * 1024, timeout: op === 'status' ? 5000 : op === 'quote' ? 15000 : 120000,
      killSignal: 'SIGKILL', encoding: 'utf8',
      env: { NODE_ENV: process.env.NODE_ENV, HOME: home, PATH: process.env.PATH, LANG: process.env.LANG || 'en_US.UTF-8', TMPDIR: process.env.TMPDIR, USER: process.env.USER },
    }, (error, out) => {
      if (error) return fail();
      try {
        const value = JSON.parse(out);
        if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
        resolve(value);
      } catch { fail(); }
    });
    child.stdin?.on('error', fail);
    child.stdin?.end(JSON.stringify(data));
  });
}

function limits(v: unknown): DesktopLimits | undefined {
  const { per_job, per_day, per_project } = (v ?? {}) as Reply;
  if (positive(per_job) && positive(per_day) && positive(per_project)) return { per_job, per_day, per_project };
}

export async function desktopInfo(userId: string): Promise<DesktopInfo | undefined> {
  if (!await desktopOwner(userId)) return;
  try {
    const s = await run(userId, 'status', {});
    const apiLimits = limits(s.api_limits), studioLimits = limits(s.studio_limits);
    return { api: s.api_ready === true && !!apiLimits, studio: s.studio_ready === true && !!studioLimits, apiLimits, studioLimits };
  } catch { return { api: false, studio: false }; }
}

/** Return a one-shot closure so the caller can journal the request BEFORE a paid write. */
export async function prepareDesktop(row: JobRow, mode: DesktopMode, image?: TripoImage) {
  const scope = mode === 'fallback' ? 'studio' : mode;
  const payload = {
    ...ref(row.id), owner_ref: digest(JSON.stringify([await realpath(/* turbopackIgnore: true */ process.cwd()), row.user_id])),
    prompt: row.prompt, mode: scope, grade: row.grade,
    ...(image ? { image_b64: image.data.toString('base64') } : {}),
    api_cap: generationCredits(row.grade, !!image), studio_cap: studioEstimate(row.grade, !!image),
  };
  const s = await desktopInfo(row.user_id);
  if (!s || (scope !== 'api' && (!s.studio || !s.studioLimits || payload.studio_cap > s.studioLimits.per_job)) ||
    (scope !== 'studio' && (!s.api || !s.apiLimits || payload.api_cap > s.apiLimits.per_job))) throw Error('核价失败');
  const quote = await run(row.user_id, 'quote', payload);
  if (quote.state !== 'ready' ||
    (scope !== 'api' && (!positive(quote.studio_estimate) || quote.studio_estimate > payload.studio_cap)) ||
    (scope !== 'studio' && (!positive(quote.api_estimate) || quote.api_estimate > payload.api_cap))) throw Error('核价失败');
  return {
    estimate: scope === 'studio' ? Number(quote.studio_estimate) : Number(quote.api_estimate),
    studioQuote: scope === 'api' ? 0 : Number(quote.studio_estimate),
    submit: () => run(row.user_id, 'submit', payload),
  };
}

export const brokerId = (r: Reply) => typeof r.job_id === 'string' && /^[\w.-]{1,160}$/.test(r.job_id) ? r.job_id : '';
export const brokerChannel = (r: Reply): 'api' | 'studio' | undefined => r.channel === 'api' || r.channel === 'studio' ? r.channel : undefined;

/** Recover by local id even when the server stopped before receiving the broker response. */
export async function pollDesktop(row: JobRow) {
  const r = await run(row.user_id, 'poll', row.task_id ? { job_id: row.task_id } : ref(row.id));
  const channel = brokerChannel(r);
  if (row.task_id && brokerId(r) !== row.task_id) throw Error('任务不匹配');
  if (r.state === 'failed' || (r.state === 'blocked' && brokerId(r) && !r.task_id && !r.asset_id)) return { status: 'failed' as const, error: '本机路由未完成。请核对路由台账及授权，不会重新提交。' };
  if (r.state !== 'done') return {
    status: 'syncing' as const, progress: Math.min(99, Math.max(0, Number(r.progress) || 0)),
    taskId: brokerId(r), channel, unknown: r.state !== 'running',
  };
  // When the broker coalesces two Wind orders it returns the original receipt, including its first charge.
  const reused = r.reused === true || (!!row.task_id && r.source === 'wind' && r.project === 'wind-comic' &&
    typeof r.request_id === 'string' && r.request_id.startsWith('wind-') && r.request_id !== ref(row.id).request_id);
  if (!channel || (!reused && !isDualMode(row.desktop_mode) && channel !== (row.desktop_mode === 'api' ? 'api' : 'studio'))) throw Error('积分渠道不匹配');
  const amount = reused ? 0 : channel === 'api' ? r.api_credits : r.studio_credits;
  const estimate = channel === 'api' ? r.api_estimate : r.studio_estimate;
  return {
    status: 'archived' as const, channel, reused, credits: credit(amount) ? amount : undefined,
    estimate: positive(estimate) ? estimate : undefined,
    read: async () => {
      const { library } = await run(row.user_id, 'status', {});
      if (typeof library !== 'string' || !isAbsolute(library) || typeof r.path !== 'string' || !isAbsolute(r.path) ||
        typeof r.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.sha256)) throw Error('缺少归档回执');
      const folder = join(await realpath(library), 'objects');
      const file = await realpath(r.path);
      if (!file.startsWith(folder + sep) || !file.endsWith('.glb')) throw Error('非归档文件');
      const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await fd.stat();
        if (!stat.isFile() || stat.size > 120 * 1024 * 1024) throw Error('归档文件异常');
        const buf = await fd.readFile();
        if (digest(buf) !== r.sha256) throw Error('归档校验失败');
        return buf;
      } finally { await fd.close(); }
    },
  };
}

/** Also preserve completed native API assets for the mapped local owner only. */
export async function archiveNative(row: JobRow, buf: Buffer) {
  if (row.task_id.startsWith('mock-') || !await desktopOwner(row.user_id)) return;
  const dir = await mkdtemp(join(tmpdir(), 'wind-archive-'));
  try {
    const path = join(dir, 'model.glb');
    await writeFile(path, buf, { mode: 0o600, flag: 'wx' });
    const r = await run(row.user_id, 'archive', { ...ref(row.id), channel: 'api', path, task_id: row.task_id });
    if (r.state !== 'done' || r.sha256 !== digest(buf)) throw Error('本机归档失败');
  } finally { await rm(dir, { recursive: true, force: true }); }
}
