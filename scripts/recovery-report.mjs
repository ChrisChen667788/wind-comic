import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { rehearse, saveDrill } from './upgrade-rehearsal.mjs';
// The standalone report writes only its summary to stdout.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url)
  process.env.WC_QUIET_MEDIA_TOOLS = '1';

// Resolve only inside the verified copy. Never contact a URL, follow an
// original machine path, or replay a signature from the source database.
function safeLocal(data, name) {
  if (!name || name.includes('\\') || name.includes('\0')) return null;
  const parts = name.split('/');
  if (parts.some((p) => !p || p.startsWith('.') || p.includes(':'))) return null;
  if (!['composed', 'media', 'storage', 'covers', 'exports', 'cutouts', 'fonts'].includes(parts[0]))
    return null;
  let f = data;
  for (const part of parts) {
    f = path.join(f, part);
    const stat = fs.lstatSync(f, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return null;
  }
  const st = fs.statSync(f);
  return st.isFile() && st.size > 0 ? f : null;
}
function resolve(data, value, files) {
  if (typeof value !== 'string' || !value || value.length > 8192) return { kind: 'unknown' };
  if (/^https?:\/\//i.test(value)) return { kind: 'external' };
  let original = value;
  if (value.startsWith('/api/serve-file?')) {
    const params = new URLSearchParams(value.split('?')[1]);
    const key = params.get('key');
    if (key) {
      if (!/^[a-f0-9]{16,64}$/i.test(key)) return { kind: 'unknown' };
      const names = files.filter((f) => f.startsWith(key));
      if (names.length !== 1) return { kind: names.length ? 'unknown' : 'missing' };
      const file = safeLocal(data, 'storage/assets/' + names[0]);
      return file ? { kind: 'local', file } : { kind: 'missing' };
    }
    original = params.get('path') || '';
  }
  const normalized = original.replaceAll('\\', '/');
  const match = normalized.match(
    /(?:^|\/)data\/((?:composed|exports|storage|media|covers|cutouts|fonts)\/.+)$/,
  );
  if (!match) return { kind: 'unknown' };
  const file = safeLocal(data, match[1]);
  return file ? { kind: 'local', file } : { kind: 'missing' };
}
async function checkFilm(file) {
  const ext = path.extname(file).toLowerCase();
  const demux = { '.mp4': 'mov', '.mov': 'mov', '.webm': 'matroska' }[ext];
  if (!demux) return false;
  try {
    const { runFfmpeg } = await import('../lib/ffmpeg-bin.ts');
    await runFfmpeg(
      [
        '-v',
        'error',
        '-xerror',
        '-abort_on',
        'empty_output',
        '-nostats',
        '-protocol_whitelist',
        'file',
        '-f',
        demux,
        '-i',
        file,
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-f',
        'null',
        '-',
      ],
      { timeoutMs: 600000 },
    );
    return true;
  } catch {
    return false;
  }
}
async function walk(query, dialect, table, columns, inspect) {
  let last;
  for (;;) {
    const rows = await query(
      'SELECT ' +
        columns +
        ' FROM ' +
        table +
        (last ? ' WHERE id > ' + (dialect === 'sqlite' ? '?' : '$1') : '') +
        ' ORDER BY id LIMIT 250',
      last ? [last] : [],
    );
    for (const row of rows) {
      if (!row.id || typeof row.id !== 'string') throw Error('row');
      await inspect(row);
      last = row.id;
    }
    if (rows.length < 250) break;
  }
}
export async function recoveryReport(folder) {
  let original;
  let unchanged = false;
  const result = await rehearse(folder, async (query, data, dialect, phase) => {
    const counts = {
      projects: 0,
      assets: 0,
      jobs: 0,
      references: 0,
      local: 0,
      external: 0,
      missing: 0,
      unknown: 0,
      finals: 0,
      decoded: 0,
      failed: 0,
    };
    const hash = createHash('sha256');
    const assets = path.join(data, 'storage', 'assets');
    const files = fs.existsSync(assets) ? fs.readdirSync(assets) : [];
    const checked = new Map();
    const update = (record) => hash.update(JSON.stringify(record) + '\n');
    await walk(query, dialect, 'projects', 'id,user_id', (row) => {
      counts.projects++;
      update(['project', row.id, row.user_id]);
    });
    await walk(query, dialect, 'pipeline_jobs', 'id,project_id,state', (row) => {
      counts.jobs++;
      update(['job', row.id, row.project_id, row.state]);
    });
    await walk(
      query,
      dialect,
      'project_assets',
      'id,project_id,type,persistent_url,media_urls',
      async (row) => {
        counts.assets++;
        update(['asset', row.id, row.project_id, row.type, row.persistent_url, row.media_urls]);
        const links = [];
        if (row.persistent_url) links.push(row.persistent_url);
        try {
          const urls = JSON.parse(row.media_urls || '[]');
          if (Array.isArray(urls)) links.push(...urls);
          else links.push(null);
        } catch {
          links.push(null);
        }
        // create-pipeline stores edit decisions without a media link next to
        // final_video. Keep checking older timelines that do carry a video.
        const isFinal =
          row.type === 'final_video' ||
          row.type === 'final_video_alt' ||
          (row.type === 'timeline' && links.length > 0);
        if (isFinal) {
          counts.finals++;
          if (!links.length) links.push(null);
        }
        let first = true;
        for (const link of new Set(links)) {
          const target = resolve(data, link, files);
          counts.references++;
          counts[target.kind]++;
          if (isFinal && first && target.kind === 'local') {
            if (!checked.has(target.file)) checked.set(target.file, await checkFilm(target.file));
            if (checked.get(target.file)) counts.decoded++;
            else counts.failed++;
          }
          first = false;
        }
      },
    );
    const current = hash.digest('hex');
    if (phase === 'before') original = current;
    else unchanged = original === current;
    return counts;
  });
  const { before, after } = result.recovery ?? {};
  const matched = !!(before && after && unchanged && JSON.stringify(before) === JSON.stringify(after));
  const blocked = !result.ok || !matched || after?.missing > 0 || after?.failed > 0;
  const pending =
    after && (!after.finals || after.external || after.unknown || after.decoded !== after.finals);
  return {
    format: 'wc-recovery-1',
    driver: result.driver,
    phase: result.stage,
    dbVerified: result.ok,
    passes: result.passes,
    devicePlayback: 'unverified',
    matched,
    verdict: blocked ? 'failed' : pending ? 'incomplete' : 'local_verified',
    before,
    after,
  };
}
const metrics = {
  projects: '项目',
  assets: '素材记录',
  jobs: '任务',
  references: '引用',
  local: '本地可读',
  external: '外部未访问',
  missing: '缺件',
  unknown: '路径未确认',
  finals: '成片记录',
  decoded: '成片解码通过',
  failed: '解码失败',
};
export function recoveryPage(report) {
  const code = report.verdict;
  const rows = Object.entries(metrics)
    .map(
      ([k, name]) =>
        '<tr><th scope="row">' +
        name +
        '</th>' +
        ['before', 'after']
          .map((phase) => {
            const n = report[phase]?.[k];
            return '<td>' + (Number.isSafeInteger(n) ? n : '未核对') + '</td>';
          })
          .join('') +
        '</tr>',
    )
    .join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>恢复演练报告</title>
 <style>*{box-sizing:border-box}body{background:#131416;color:#faf6ef;margin:0;font:16px/1.6 system-ui}
 main{margin:2vh auto;max-width:740px;padding:20px}h1{font-size:1.6em;color:${code === 'local_verified' ? '#aae1cd' : '#ffca84'}}
 table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:8px 2px;border-bottom:1px solid #383b42}th:first-child{text-align:left;font-weight:400}p{color:#d1d5d9}aside{border-left:3px solid #ffca84;padding-left:12px}</style>
 <main>Wind Comic · 恢复演练<h1>${code === 'local_verified' ? '本地副本核对通过' : code === 'failed' ? '恢复检查未通过' : '仍有项目待核对'}</h1>
 <p>${report.driver === 'sqlite' ? 'SQLite' : report.driver === 'postgres' ? 'PostgreSQL' : '未知数据库'} · ${report.dbVerified ? '两轮迁移通过' : '未完成迁移'} · ${report.matched ? '记录一致' : '记录尚未确认'}</p>
 <table><thead><tr><th>核对内容</th><th>升级前</th><th>升级后</th></tr></thead><tbody>${rows}</tbody></table>
 <p>范围为项目、队列任务、项目素材的持久地址与媒体列表。逐条解码本地成片的首选版本，重复文件每轮只解码一次。未请求外部地址。</p>
 <aside>设备试播未验证。原机签名地址、路径重连、宿主机权限和目标设备性能须另行检查。</aside></main></html>`;
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [folder, parent, ...extra] = process.argv.slice(2);
    if (!folder || !parent || extra.length) throw Error();
    const report = await recoveryReport(folder);
    const directory = saveDrill(folder, parent, report, recoveryPage(report));
    console.log(JSON.stringify({ directory, verdict: report.verdict }));
    process.exitCode = report.verdict === 'local_verified' ? 0 : report.verdict === 'incomplete' ? 2 : 1;
  } catch {
    console.error('恢复演练未完成。请核对本地备份与报告目录。');
    process.exitCode = 1;
  }
}
