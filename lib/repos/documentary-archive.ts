import { createHash } from 'node:crypto';
import { getDbDriver } from '../db-driver';
import { inventorySources } from '../project-inventory';
import { originLabels } from '../shot-origins';
import { stateLabels } from '../asset-rights';
import { permitLabels } from '../filming-permits';
import { reviewStates, reviewTypes } from '../documentary-review';
import { archiveNotice, interval, type ArchiveEntry, type PublicDossier } from '../documentary-archive';
import {
  documentaryBoard,
  documentaryScript,
  documentaryTargets,
  reviewKey,
  ReviewConflict,
  NotReviewer,
} from './documentary-review';
import { originAnchor, shotOriginInputs } from './shot-origins';
import { projectAttachment } from './asset-rights';
import { filmingPermits } from './filming-permits';

function number(v: number) {
  if (!Number.isSafeInteger(v) || v < 0) throw new ReviewConflict();
  return v;
}
// Join by the actual attachment. Shot, slot and version alone can match multiple assets.
async function attachmentIndex(id: string) {
  const map = new Map<string, string>();
  for (const row of await shotOriginInputs(id, getDbDriver())) {
    inventorySources(row).forEach((url, i) => {
      if (url)
        map.set(
          reviewKey(id, 'visual', originAnchor(row, i, url)),
          projectAttachment(id, row.id, i, url, row.version).ref,
        );
    });
  }
  return map;
}
export async function documentaryArchive(id: string, actor: string, signal?: AbortSignal) {
  const script = await documentaryScript(id, getDbDriver());
  const times = new Map<number, { start: number; end: number }>();
  let cursor = 0;
  for (const shot of script) {
    const d = shot.duration ?? 5;
    if (!Number.isFinite(d) || d <= 0) throw new ReviewConflict();
    const start = number(Math.round(cursor * 1000)),
      end = number(Math.round((cursor += d) * 1000));
    if (end <= start) throw new ReviewConflict();
    times.set(shot.shotNumber, { start, end });
  }
  const snapshot = await documentaryTargets(id, actor, signal);
  const board = await documentaryBoard(id, actor, signal, snapshot);
  if (!board.owner) throw new NotReviewer();
  const links = await attachmentIndex(id);
  const { today, rows: grants } = await filmingPermits(id, 'public', false);
  const rights = new Map(grants.map((g) => [g.ref, g]));
  const pictures = new Map(snapshot.inventory.entries.map((v) => [reviewKey(id, 'visual', v.ref), v]));
  const facts = new Map(
    snapshot.evidence.citations.map((c, i) => [reviewKey(id, 'fact', c.id), { c, index: i + 1 }]),
  );
  const returns = new Map<string, number[]>();
  for (const r of board.returns) {
    if (!returns.has(r.key)) returns.set(r.key, []);
    returns.get(r.key)!.push(number(r.revision));
  }
  // The external file only receives generated labels and numbers. Never serialize a review or source record.
  const rows: ArchiveEntry[] = [];
  const visible = new Set<number>();
  for (const r of board.rows) {
    const timing = times.get(r.shot);
    let start = timing?.start ?? null,
      end = timing?.end ?? null;
    let check = !timing || r.state !== 'pass';
    let source: string, display: string;
    if (r.type === 'visual') {
      const v = pictures.get(r.key)!;
      const g = rights.get(links.get(r.key) ?? '');
      visible.add(r.shot);
      source = [
        v.kind === 'video' ? '视频' : '分镜',
        'v' + number(v.version),
        '附件 ' + number(v.slot),
        originLabels[v.origin],
      ].join(' · ');
      const ok = g?.state === 'ok' && (g.permit === 'allowed' || g.permit === 'exempt');
      check ||= !ok;
      const labels = g ? stateLabels[g.state] + ' / ' + permitLabels[g.permit] : '未匹配许可';
      display = labels + '。' + (check ? '暂不展示' : '非商业公开前标注「' + originLabels[v.origin] + '」');
    } else if (r.type === 'fact') {
      const { c, index } = facts.get(r.key)!;
      source =
        '资料 ' + index + ' · ' + (c.kind === 'line' ? '旁白史料' : '复原依据') + ' · v' + number(c.revision);
      display = check ? '待核实后引用' : '引用时注明史料出处，原文向制片人核对';
    } else {
      if (timing && r.ready) {
        start = number(r.startMs!);
        end = number(r.endMs!);
        check ||= end > Math.round(cursor * 1000);
      }
      source = '字幕轨';
      display = check ? '复核字幕与成片时点' : '按保存的字幕时间展示';
    }
    const prior = returns.get(r.key);
    const review =
      reviewTypes[r.type] +
      ' · ' +
      reviewStates[r.state] +
      ' · r' +
      number(r.revision) +
      (prior ? ' · 退回记录 ' + prior.map((v) => 'r' + v).join('、') : '');
    rows.push({ shot: number(r.shot), start, end, source, review, display, check });
  }
  for (const [shot, timing] of times)
    if (!visible.has(shot))
      rows.push({
        shot,
        ...timing,
        source: '无对应画面',
        review: '需补资料',
        display: '暂不展示',
        check: true,
      });
  rows.sort(
    (a, b) =>
      (a.start ?? Infinity) - (b.start ?? Infinity) ||
      a.shot - b.shot ||
      a.source.localeCompare(b.source, 'zh'),
  );
  const report: PublicDossier = { date: today, attention: rows.filter((r) => r.check).length, rows };
  // Keep the change detector separate from the anonymous download, including changes with the same printed labels.
  const stamp = createHash('sha256')
    .update(
      JSON.stringify([
        id,
        report,
        board.rows.map((r) => [r.binding, r.assignee, r.revision]),
        grants.map((g) => [g.ref, g.fingerprint, g.revision, g.permitRevision]).sort(),
      ]),
    )
    .digest('hex');
  return { report, stamp };
}

const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export function archiveHtml(data: PublicDossier) {
  const rows = data.rows
    .map(
      (r) =>
        `<tr><th scope="row">镜头 ${number(r.shot)}<br><small>${escape(interval(r))}</small></th><td>${escape(r.source)}</td><td>${escape(r.review)}</td><td>${r.check ? '<b>需处理</b> ' : ''}${escape(r.display)}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>纪实交付档案</title>
  <style>body{margin:4% auto;width:92%;max-width:1100px;font:1rem/1.65 system-ui;color:#153039}h1{margin-bottom:0}small{font-variant-numeric:tabular-nums}table{width:100%;border-collapse:collapse}td,th{padding:.7rem;text-align:left;vertical-align:top;border-bottom:1px solid #a4b5bc;overflow-wrap:anywhere}thead{background:#e7f3f0}b{color:#98301b}tr{break-inside:avoid} @media screen and (max-width:680px){thead{display:none}td,th{display:block;border:none;padding:.2rem}tr{display:block;padding:.6rem 0;border-top:1px solid #a4b5bc}}</style></head>
  <body><h1>纪实交付档案</h1><p>非商业公开复核 · ${escape(data.date)} · 共 ${data.rows.length} 条，需处理 ${number(data.attention)} 条</p>
  <p>${archiveNotice} 资料编号仅对应本次导出。仅列当前审核结论及对应退回轮次，已去除原文、位置、人员和媒体文件。</p>
  <table><thead><tr><th>镜头与时间码</th><th>来源</th><th>审核记录</th><th>展示说明</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}
