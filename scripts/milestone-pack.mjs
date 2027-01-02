import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { mainTable, subjectMatchesVersion, compareVersions } from './release.mjs';
import { isMain } from './lib/is-main.mjs';

const project = 'https://github.com/ChrisChen667788/wind-comic';
const version = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const oid = /^[a-f0-9]{40}$/;
function check(ok) {
  if (!ok) throw Error('Invalid or incomplete milestone evidence');
}
const hashRow = (row, sha, latest) => {
  const value = row.cells[2]?.replaceAll('`', '');
  return (latest && value === '待填') || (/^[0-9a-f]{7,40}$/.test(value) && sha.startsWith(value));
};
export function milestone({ from, to, ledger, history, tags, documents }) {
  check(version.test(from) && version.test(to) && compareVersions(from.slice(1), to.slice(1)) < 0);
  const rows = mainTable(ledger, to.slice(1));
  check(rows);
  const end = rows.findIndex((row) => 'v' + row.version === from);
  check(end > 0);
  const chain = rows.slice(0, end + 1).reverse();
  check(hashRow(chain[0], tags.get(from), false));
  const map = new Map();
  for (const row of chain) {
    const tag = 'v' + row.version;
    const sha = tags.get(tag);
    check(version.test(tag) && oid.test(sha) && !map.has(sha) && hashRow(row, sha, tag === to));
    map.set(sha, tag);
  }
  for (const [tag, sha] of tags) {
    if (
      !version.test(tag) ||
      compareVersions(tag.slice(1), from.slice(1)) < 0 ||
      compareVersions(tag.slice(1), to.slice(1)) > 0
    )
      continue;
    check(map.get(sha) === tag);
  }
  let head = tags.get(from);
  const versions = [],
    changes = [],
    seen = new Set([head]);
  const prIds = new Set();
  for (const { sha, parents, subject } of history) {
    check(oid.test(sha) && !seen.has(sha) && parents[0] === head && parents.every((p) => oid.test(p)));
    head = sha;
    seen.add(sha);
    const merge = parents.length > 1;
    const id = (merge ? /^Merge pull request #(\d+)\b/ : /\(#(\d+)\)$/).exec(subject)?.[1];
    const pr = id ? Number(id) : null;
    if (id) {
      check(Number.isSafeInteger(pr) && pr > 0 && !prIds.has(pr));
      prIds.add(pr);
    }
    const tag = map.get(sha);
    if (!tag) {
      check(!/^v\d+\.\d+(?:\.\d+)?(?=[:：\s]|$)/.test(subject));
      changes.push({ sha, merge, pr });
      continue;
    }
    const row = chain[versions.length + 1];
    check(
      row &&
        'v' + row.version === tag &&
        subjectMatchesVersion(subject, row.version) &&
        compareVersions(row.version, chain[versions.length].version) > 0,
    );
    const date = row.cells[1];
    const title = /^\*\*([^*\r\n]{1,140})\*\*/.exec(row.cells[3])?.[1];
    check(
      title &&
        !/[<>|\[\]\\`]/.test(title) &&
        !/(?:https?:|@|(?:token|password|secret|[a-z]+_key)\s*=)/i.test(title) &&
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        new Date(date).toISOString().slice(0, 10) === date,
    );
    versions.push({ tag, sha, title, date, patch: !tag.endsWith('.0'), merge, pr });
  }
  check(versions.length === end && head === tags.get(to));
  const links = [
    ['docs/DEPLOYMENT.md', '部署和升级'],
    ['docs/postgres-migration.md', '数据库迁移'],
    ['docs/project-handoff.md', '项目交接与回退'],
    ['docs/stage-models.md', '导演台示例'],
    ['docs/creator-guide.md', '创作示例'],
    ['docs/CREATOR-BENCHMARK.md', '复测方法'],
  ].filter(([f]) => documents.has(f));
  const limits = [
    '先用备份副本演练升级。回退时恢复匹配的应用版本、数据库和素材。不可仅回退程序后直接复用升级后的库。',
    '本地标签记录不代表线上 CI、镜像或镜像站已通过。合并识别依据父提交数量，PR 编号只采用标准合并标题或压缩提交尾注，缺少编号不能推断未经过 PR。',
  ];
  if (compareVersions(to.slice(1), '14.0.0') >= 0)
    limits.push('含字幕修订的 v2 交接包需要兼容的接收端。交给旧版时另存 v1 并保留原件。');
  return {
    schema: 1,
    from,
    to,
    base: tags.get(from),
    target: head,
    independent: versions.filter((v) => !v.patch).length,
    patches: versions.filter((v) => v.patch).length,
    versions,
    changes,
    links,
    limits,
    commits: history.length,
    merges: history.filter((x) => x.parents.length > 1).length,
    prs: [...prIds].sort((a, b) => a - b),
  };
}
export function collectMilestone(from, to, dir = process.cwd()) {
  check(version.test(from) && version.test(to));
  const git = (...a) =>
    execFileSync('git', a, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 ** 2,
    }).trimEnd();
  const tags = new Map();
  for (const tag of git('tag', '--list', 'v*').split('\n')) {
    if (
      !version.test(tag) ||
      compareVersions(tag.slice(1), from.slice(1)) < 0 ||
      compareVersions(tag.slice(1), to.slice(1)) > 0
    )
      continue;
    tags.set(tag, git('rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}'));
  }
  check(tags.has(from) && tags.has(to));
  const target = tags.get(to);
  const text = git(
    'log',
    '--reverse',
    '--first-parent',
    '--format=%H%x09%P%x09%s',
    tags.get(from) + '..' + target,
  );
  const history = text.split('\n').map((line) => {
    const [sha, ps, ...rest] = line.split('\t');
    return { sha, parents: ps.split(' '), subject: rest.join('\t') };
  });
  for (const [tag, sha] of tags) {
    const pkg = JSON.parse(git('show', sha + ':package.json'));
    check('v' + pkg.version === tag);
  }
  const ledger = git('show', target + ':VERSIONS.md');
  const documents = new Set(git('ls-tree', '-r', '--name-only', target, '--', 'docs').split('\n'));
  return milestone({ from, to, ledger, tags, history, documents });
}
export function renderMilestone(r) {
  const title = 'Wind Comic · ' + r.from + ' → ' + r.to;
  const brief =
    '起点不计入。本区间有 ' +
    r.independent +
    ' 个独立版本和 ' +
    r.patches +
    ' 个补丁。沿主线核对 ' +
    r.commits +
    ' 个提交，其中 ' +
    r.merges +
    ' 个为合并提交，识别 ' +
    r.prs.length +
    ' 个 PR 编号。';
  const steps = [
    '在隔离环境恢复起点版本的备份，记录当前数据库和存储类型。',
    '按版本表检查跨主版本变化和补丁，阅读目标标签下的迁移说明。',
    '在副本中验证登录、打开旧工程、导入示例和重新导出。验证通过后再切换环境，保留原备份。',
  ];
  const urls = [
    ['变更对照', project + '/compare/' + r.from + '...' + r.to],
    ...r.links.map(([file, name]) => [name, project + '/blob/' + r.to + '/' + file]),
  ];
  const rows = [...r.versions, ...r.changes].map((c) => [
    c.tag || '附加提交',
    c.title || '详见提交',
    c.date || '',
    c.patch ? '补丁' : c.tag ? '独立版本' : '不计版',
    c.merge ? '合并' : '单父提交',
    c.pr ? '#' + c.pr : '—',
    c.sha,
  ]);
  const columns = ['标签', '交付', '日期', '计数', '提交方式', 'PR 线索', '提交'];
  const dest = (i, v) =>
    i === 6
      ? project + '/commit/' + v
      : i === 5 && v.startsWith('#')
        ? project + '/pull/' + v.slice(1)
        : i === 0 && version.test(v)
          ? project + '/tree/' + v
          : null;
  const esc = (t) =>
    t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const fmt = (v, i, html) => {
    const url = dest(i, v),
      label = i === 6 ? v.slice(0, 10) : v;
    return html
      ? url
        ? '<a href="' + url + '">' + esc(label) + '</a>'
        : esc(label)
      : url
        ? '[' + label + '](' + url + ')'
        : label;
  };
  const md = [
    '# ' + title,
    '',
    brief,
    '',
    '## 升级演练',
    '',
    ...steps.map((v, i) => i + 1 + '. ' + v),
    '',
    urls.map(([v, u]) => '[' + v + '](' + u + ')').join(' · '),
    '',
    '## 限制和回退',
    '',
    ...r.limits.map((v) => '- ' + v),
    '',
    '## 交付和其他主线提交',
    '',
    '| ' + columns.join(' | ') + ' |',
    '|' + columns.map(() => '---').join('|') + '|',
    ...rows.map((row) => '| ' + row.map((v, i) => fmt(v, i, false)).join(' | ') + ' |'),
    '',
  ].join('\n');
  const html =
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>' +
    title +
    '</title><style>body{background:#f7f8fb;color:#243241;max-width:1080px;margin:2em auto;font:16px/1.65 system-ui;padding:0 1em}h1{font-size:clamp(22px,3vw,34px)}a{color:#17539d}nav{display:flex;gap:12px;flex-wrap:wrap}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,315px),1fr));gap:1em}article{padding:14px;background:white;border:1px solid #d1dce7;border-radius:12px;overflow-wrap:anywhere}article p{margin:5px 0}small{color:#506476}</style><h1>' +
    title +
    '</h1><p>' +
    brief +
    '</p><h2>升级演练</h2><ol>' +
    steps.map((v) => '<li>' + v + '</li>').join('') +
    '</ol><nav>' +
    urls.map(([v, u]) => '<a href="' + u + '">' + v + '</a>').join('') +
    '</nav><h2>限制和回退</h2><ul>' +
    r.limits.map((v) => '<li>' + v + '</li>').join('') +
    '</ul><h2>交付和其他主线提交</h2><section>' +
    rows
      .map((row) => {
        const a = row.map((v, i) => fmt(v, i, true));
        return (
          '<article>' +
          a[0] +
          ' · ' +
          a[3] +
          ' ' +
          a[2] +
          '<p>' +
          a[1] +
          '</p><small>' +
          a.slice(4).join(' · ') +
          '</small></article>'
        );
      })
      .join('') +
    '</section></html>';
  return { html, md };
}
if (isMain(import.meta.url)) {
  try {
    const { values: v } = parseArgs({
      options: { from: { type: 'string' }, to: { type: 'string' }, out: { type: 'string' } },
    });
    check(v.out);
    const r = collectMilestone(v.from, v.to),
      { html, md } = renderMilestone(r);
    mkdirSync(v.out, { mode: 0o700 });
    for (const [name, content] of [
      ['index.html', html],
      ['README.md', md],
      ['ledger.json', JSON.stringify(r, null, 2) + '\n'],
    ])
      writeFileSync(join(v.out, name), content, { flag: 'wx', mode: 0o600 });
    console.log('independent', r.independent, 'patches', r.patches, 'commits', r.commits, 'merges', r.merges);
  } catch {
    console.error('生成失败。核对完整本地标签、首父历史、台账、包版本和新输出目录。');
    process.exitCode = 2;
  }
}
