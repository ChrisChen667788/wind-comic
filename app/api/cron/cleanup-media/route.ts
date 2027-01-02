/**
 * GET/POST /api/cron/cleanup-media (v12.191) — 媒体定时清理。
 *
 * data/ 已累积 3.5GB(用户磁盘之痛的一半根源):storage 30 天、composed/exports 7 天、
 * media(images/audio/videos)14 天 —— **只删「有持久引用保护之外」的过期文件**?
 * 保守起见:composed 成片可再合成、exports 可再导出、media 中间物可再生 —— 按 mtime 清;
 * storage(persistAsset 注册表)walk 现有 cleanup()。带 CRON_SECRET 校验(env 未设则仅本机)。
 * 只保留 ?dryRun=1 预览。清理须由管理员逐项复核。
 */
import { NextResponse } from 'next/server';
import { shouldRefuseSweep } from '@/lib/cleanup-guard';
import fs from 'fs';
import path from 'path';
import { cleanup } from '@/lib/asset-storage';
import { collectStorageReferences } from '@/lib/storage-references';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** 内容寻址的文件名 = key + 扩展名;引用里只有 key 时补全成文件名来比 */
const KNOWN_EXTS = ['mp4', 'mov', 'webm', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'mp3', 'wav', 'm4a', 'aac', 'srt', 'glb'];

/**
 * 按龄清理目录 —— **被数据库引用的文件永不删除**(v12.342)。
 *
 * 原实现只看 mtime 就删,理由是「composed 成片可再合成、exports 可再导出、media 中间物可再生」。
 * 但「可再生」不等于「可以删」:再生要花钱、要时间,而用户并不知道自己的成片有 7 天保质期。
 * 实际后果:`data/composed` 已被清空,而 `project_assets` 里仍有 **33 条**指向它的引用 ——
 * 用户点开历史项目,成片播不出来,系统对此毫无察觉。storage 那边同样如此(见 lib/asset-storage）。
 *
 * 现在:先取库里所有仍被引用的**文件名**,命中的一律跳过,不管多老。
 * 取引用失败就整轮不删 —— 删除不可逆,占磁盘可逆。
 */
async function referencedBasenames(): Promise<Set<string> | null> {
  try {
    // v13.35:引用从**全库**取(lib/storage-references),不再只看 project_assets 两列 ——
    // 角色库、资产库、项目封面、评论附件同样会指向这里的文件。
    // URL 编码(v12.394)与 `?key=` 形态(v12.398)两个老坑都在那边处理。
    const { names, keys } = await collectStorageReferences();
    const out = new Set(names);
    for (const k of keys) {
      out.add(k);
      for (const ext of KNOWN_EXTS) out.add(`${k}.${ext}`);
    }
    return out;
  } catch (e) {
    console.error('[cleanup-media] 读引用失败,本轮不删任何文件:', e instanceof Error ? e.message : e);
    return null;
  }
}

function sweepDir(dir: string, maxAgeDays: number, dryRun: boolean, referenced: Set<string> | null): { removed: number; freedMB: number; skippedReferenced: number; refused?: boolean } {
  let removed = 0, freed = 0, skippedReferenced = 0;
  if (referenced === null) return { removed: 0, freedMB: 0, skippedReferenced: 0 };  // 读不到引用 → 不删
  try {
    if (!fs.existsSync(dir)) return { removed: 0, freedMB: 0, skippedReferenced: 0 };
    const cutoff = Date.now() - maxAgeDays * 24 * 3600 * 1000;
    // v12.398:遍历只**统计**,删除挪到自检之后 —— 边走边删的话,
    // 等发现「一个都没被引用」时,前面的已经删掉了。
    const tally = { total: 0, referenced: 0, doomed: [] as Array<{ path: string; size: number }> };
    const walk = (d: string) => {
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        const st = fs.statSync(p);
        if (st.isDirectory()) { walk(p); continue; }
        tally.total++;
        if (referenced.has(f)) { tally.referenced++; continue; }   // 被引用 → 永不删
        if (st.mtimeMs < cutoff) tally.doomed.push({ path: p, size: st.size });
      }
    };
    walk(dir);

    // v12.398:**先数一遍,再决定删不删**。
    //
    // v12.394 那个 bug 的形态是「保护名单恒空」—— 正则从 URL 编码路径里抽出
    // `2Ffinal-xxx.mp4`,与磁盘上的真名永远对不上,于是**每一个**被引用的成片
    // 都被判成孤儿。那次 owner 丢了 30 个项目 534 个素材。
    //
    // 这道自检就是冲着那种形态来的:一个非空目录里**一个文件都没被引用**,
    // 在正常运行的系统里几乎不可能 —— 远比「引用集算错了」更不可能。
    // 与其相信自己的正则,不如在这一刻停手:少清一次磁盘,总好过再删一次素材。
    //
    // dryRun 也走这条 —— 否则演练说「会删 100 个」而真跑却拒绝,两边对不上更让人困惑。
    // v12.399:判据抽到 lib/cleanup-guard —— asset-storage 那条清理路径要用同一份。
    const verdict = shouldRefuseSweep(tally, dir);
    if (verdict.refuse) {
      console.error(`[cleanup-media] ${verdict.reason}`);
      return { removed: 0, freedMB: 0, skippedReferenced: 0, refused: true };
    }
    for (const d of tally.doomed) {
      if (!dryRun) fs.unlinkSync(d.path);
      freed += d.size;
      removed++;
    }
    skippedReferenced = tally.referenced;
  } catch { /* 单目录失败不阻塞其他 */ }
  return { removed, freedMB: Math.round(freed / 1024 / 1024), skippedReferenced };
}

async function handle(request: Request) {
  const url = new URL(request.url);
  // v12.234(二轮对抗复检 · HIGH):原写 `if (secret && ...)` —— **CRON_SECRET 未设时整个守卫被短路**,
  // 匿名 GET 一下就按 mtime 批量删 data/composed / exports / media 里的成片。
  // 兄弟端点 run-scheduled-publishes 早就是「生产未设密钥 → 503 拒跑」,本端点漏了同款兜底;
  // 而删除比发布更不可逆。护栏的默认必须是拒绝,不能是「没配置就等于不设防」。
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: '未配置 CRON_SECRET,拒绝在生产无保护执行媒体清理' }, { status: 503 },
      );
    }
    console.warn('[cron/cleanup-media] 未设 CRON_SECRET,非生产环境放行(生产会 503)');
  } else {
    // v12.236(第三轮对抗复检):密钥原本**只能**从 `?secret=` 读 —— 完整 URL 会被
    // Nginx/Vercel/CDN 的访问日志原样记下,等于把可触发**不可逆批量删除**的密钥明文写进日志;
    // 而兄弟端点 run-scheduled-publishes 早就用 Authorization 头。现在优先收头;
    // query 形式暂时保留(用户本机 launchd 定时任务在用),但每次命中都告警,提示改用头。
    const auth = request.headers.get('authorization') || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const queryed = url.searchParams.get('secret') || '';
    if (bearer !== secret && queryed !== secret) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (!bearer && queryed === secret) {
      console.warn(
        '[cron/cleanup-media] ⚠️ 密钥走 ?secret= 查询参数,会明文进访问日志。' +
        '请改用 `Authorization: Bearer $CRON_SECRET`(该形式已支持)。',
      );
    }
  }
  const dryRun = url.searchParams.get('dryRun') === '1';
  if (!dryRun) {
    return NextResponse.json({ error: '需要管理员逐项复核。定时任务仅支持 dryRun=1 预览。' }, { status: 409 });
  }
  const root = process.cwd();
  // 一次性取引用清单,三个目录共用;取不到则整轮不删(见 referencedBasenames)
  const refs = await referencedBasenames();
  const report = {
    dryRun,
    referenceLookup: refs === null ? 'failed(本轮不删)' : `${refs.size} 个被引用文件受保护`,
    composed: sweepDir(path.join(root, 'data', 'composed'), 7, dryRun, refs),
    exports: sweepDir(path.join(root, 'data', 'exports'), 7, dryRun, refs),
    media: sweepDir(path.join(root, 'data', 'media'), 14, dryRun, refs),
    storage: await cleanup({ maxAgeDays: 30, dryRun }),   // v12.342:干跑也走同一条逻辑,报告才有意义
  };
  const totalRemoved = report.composed.removed + report.exports.removed + report.media.removed + (report.storage.removed || 0);
  return NextResponse.json({ ...report, totalRemoved, ranAt: new Date().toISOString() });
}

export async function GET(request: Request) { return handle(request); }
export async function POST(request: Request) { return handle(request); }
