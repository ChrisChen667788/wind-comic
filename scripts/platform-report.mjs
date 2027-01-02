#!/usr/bin/env node
// Offline review of already collected evidence. Never serialize the original inputs.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { requiredWorkflows } from './release-evidence.mjs';
import { isMain } from './lib/is-main.mjs';
import { parseMediaPointer } from './lib/release-media.mjs';

const hex = (n, s) => typeof s === 'string' && s.length === n && /^[a-f0-9]+$/.test(s);
const shaOK = (s) => hex(40, s);
const tagOK = (s) => typeof s === 'string' && /^v\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(s);
const digest = (s) => typeof s === 'string' && s.startsWith('sha256:') && hex(64, s.slice(7));
const runURL = (s) =>
  typeof s === 'string' &&
  /^https:\/\/github\.com\/ChrisChen667788\/wind-comic\/actions\/runs\/[1-9]\d{0,19}$/.test(s);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const lists = (o, names) => names.every((k) => Array.isArray(o?.[k]));
const clean = (o, names) => lists(o, names) && names.every((k) => !o[k].length);
const diffKeys = ['missing', 'different', 'remoteOnly'];
const identity = (o, t) => o?.tag === t.tag && o?.sha === t.sha;
const success = '通过',
  missing = '缺件',
  failed = '失败',
  waiting = '等待';
const result = (entry, valid) => (entry == null ? missing : valid ? success : failed);

export function taggedInventory(tag, root = process.cwd()) {
  if (!tagOK(tag)) throw Error('需要已发布的完整标签');
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 30000,
      maxBuffer: 16 << 20,
      env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    });
  const sha = git('rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}').trim();
  if (!shaOK(sha) || JSON.parse(git('show', sha + ':package.json')).version !== tag.slice(1))
    throw Error('标签版本不一致');
  const names = git('ls-tree', '--full-tree', '-r', '-z', '--name-only', sha).split('\0').filter(Boolean);
  const videos = names
    .filter((n) => n.toLowerCase().endsWith('.mp4'))
    .map((name) => ({ name, ...parseMediaPointer(git('show', sha + ':' + name)) }));
  const pages = ['README.md', 'README.zh-CN.md', 'docs/modelscope-intro.md'].every(
    (n) => names.includes(n) && git('show', sha + ':' + n).trim().length > 0,
  );
  return { sha, tag, files: names.length, videos, pages };
}

function mediaMatch(expected, media) {
  if (
    !expected.length ||
    media?.scope !== 'local-mp4' ||
    media.count !== expected.length ||
    !clean(media, ['failures']) ||
    !Array.isArray(media.verified) ||
    media.verified.length !== expected.length
  )
    return false;
  const rows = new Map(media.verified.map((v) => [v?.name, v]));
  return expected.every((v) => rows.get(v.name)?.size === v.size && rows.get(v.name)?.sha256 === v.sha256);
}
function validImage(image, name) {
  return (
    image?.tag === name &&
    digest(image.digest) &&
    digest(image.linux?.amd64) &&
    digest(image.linux?.arm64) &&
    image.linux.amd64 !== image.linux.arm64
  );
}
function diffNote(o) {
  return lists(o, diffKeys)
    ? '缺少 ' +
        o.missing.length +
        ' 项，内容不同 ' +
        o.different.length +
        ' 项，远端独有 ' +
        o.remoteOnly.length +
        ' 项'
    : '无逐项对比';
}
export function platformReport(t, { audit, images, source } = {}) {
  const { tag, sha, files, videos, pages } = t;
  if (!tagOK(tag) || !shaOK(sha) || !positive(files) || !Array.isArray(videos))
    throw Error('无法确认目标版本');
  const rows = [];
  const add = (area, label, state, detail = '') => rows.push({ area, label, state, detail });
  const ok = identity(audit, t);
  const state = (v, condition) => (audit == null ? missing : !ok ? failed : result(v, condition));
  const git = 'GitHub',
    ghcr = '容器镜像',
    ms = 'ModelScope',
    ag = 'AtomGit';
  add(git, '主线与正式标签', state(audit?.main, audit?.main === sha), sha.slice(0, 12));
  add(git, '中英文介绍页与模型卡', result(pages, pages === true), '检查目标提交中的三个文件');
  const runs = Array.isArray(audit?.evidence) ? audit.evidence : [];
  const workflows = requiredWorkflows(tag);
  for (const [name, branch, jobs] of workflows) {
    const selected = runs.filter((r) => r?.name === name && r?.branch === branch),
      r = selected[0];
    const valid =
      selected.length === 1 &&
      positive(r.attempt) &&
      runURL(r.url) &&
      runs.filter((x) => x?.url === r.url).length === 1 &&
      Array.isArray(r.jobs) &&
      r.jobs.length === jobs.length &&
      jobs.every((j) => r.jobs.includes(j)) &&
      runs.length === workflows.length;
    add(
      git,
      name + ' · ' + branch,
      state(r, valid),
      valid && ok ? jobs.length + ' 项 · 运行 ' + r.url.split('/').at(-1) : '需要完整的工作流回执',
    );
  }
  const g = source?.gitObjects;
  const src =
    identity(source, t) &&
    source.version === tag.slice(1) &&
    source.sourceRef === 'refs/tags/' + tag &&
    source.workflow === '.github/workflows/source-evidence.yml' &&
    runURL(source.url) &&
    !runs.some((r) => r?.url === source.url) &&
    positive(source.runtimeComponents) &&
    ['source.tar.gz', 'runtime.cdx.json'].every((n) => hex(64, source.checksums?.[n])) &&
    g?.tracked === files &&
    g.archive === files &&
    g.missing === 0 &&
    g.added === 0 &&
    g.different === 0;
  add(git, '源码归档与组件清单', result(source, src), src ? files + ' 个文件' : '请核对源码工作流及清单');
  add(
    '本机媒体',
    'MP4 文件头、长度和摘要',
    state(audit?.media, mediaMatch(videos, audit?.media)),
    '目标 ' + videos.length + ' 个视频',
  );
  const c = images?.canonical,
    canonical = identity(images, t) && validImage(c, 'commit-' + sha);
  const registry = Array.isArray(images?.registry) ? images.registry : [];
  add(ghcr, '提交镜像 · amd64 和 arm64', result(c, canonical), canonical ? c.digest : '');
  for (const name of [tag.slice(1), 'sha-' + sha.slice(0, 7), 'latest']) {
    const selected = registry.filter((x) => x?.tag === name),
      r = selected[0];
    const same =
      canonical &&
      registry.length === 3 &&
      selected.length === 1 &&
      validImage(r, name) &&
      r.digest === c.digest &&
      r.linux.amd64 === c.linux.amd64 &&
      r.linux.arm64 === c.linux.arm64;
    add(ghcr, name, result(r, same), same ? '索引与两种架构均一致' : '需与提交镜像的三个摘要逐个对照');
  }
  const mirrors = audit?.mirrors,
    m = mirrors?.modelScope,
    a = mirrors?.atomGit;
  const base = shaOK(m?.sha) && m?.sourceCount === files;
  const aligned = base && m.remoteCount === files && m.ok === true && clean(m, diffKeys);
  add(ms, 'master 文件树', state(m, aligned), diffNote(m));
  add(
    ms,
    'README 模型卡',
    state(
      m?.converted,
      aligned && pages === true && Array.isArray(m.converted) && m.converted.includes('README.md'),
    ),
    '与源版本的模型介绍页比对',
  );
  const lag = ok && a?.relation === 'behind' && a.ok === false && shaOK(a.main) && a.main !== sha;
  const sameMain = a?.relation === 'match' && a.main === sha;
  const tagMissing = ok && a?.tagStatus === 'missing' && a.tagged === null;
  const sameTag = a?.tagStatus === 'match' && a.tagged === sha;
  add(
    ag,
    'main',
    lag ? waiting : state(a?.main, sameMain),
    shaOK(a?.main) ? a.main.slice(0, 12) : '未取得提交号',
  );
  add(
    ag,
    tag,
    tagMissing ? (lag ? waiting : missing) : state(a, sameTag),
    tagMissing ? '尚未读到标签' : '核对标签指向',
  );
  add(
    ag,
    '介绍页和媒体文件树',
    lag ? waiting : state(a?.changes, sameMain && clean(a?.changes, diffKeys)),
    diffNote(a?.changes),
  );
  const both =
    aligned && sameMain && sameTag && a.ok === true && mirrors.ok === true && clean(a.changes, diffKeys);
  add(
    '交叉核对',
    '两处同步回执',
    lag && aligned && mirrors?.ok === false && (tagMissing || sameTag) ? waiting : state(mirrors, both),
    '只读快照，不会触发同步',
  );
  return {
    schema: 1,
    tag,
    sha,
    rows,
    passed: rows.filter((x) => x.state === success).length,
    allPassed: rows.every((x) => x.state === success),
  };
}
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function renderReport(r) {
  const order = { [failed]: 0, [missing]: 1, [waiting]: 2, [success]: 3 };
  const cards = [...r.rows]
    .sort((a, b) => order[a.state] - order[b.state])
    .map(
      (row) =>
        '<article><header><b>' +
        esc(row.area) +
        '</b><strong class="' +
        (row.state === success ? 'good' : row.state === waiting ? 'wait' : 'bad') +
        '">' +
        esc(row.state) +
        '</strong></header><h2>' +
        esc(row.label) +
        '</h2><p>' +
        esc(row.detail) +
        '</p></article>',
    )
    .join('');
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>Wind Comic · 发行核验</title><style>body{max-width:64rem;margin:2rem auto;padding:0 1rem;background:#f6f7fb;color:#222d41;font:1rem/1.55 system-ui;overflow-wrap:anywhere}h1{font-size:clamp(1.4rem,4vw,2rem)}h2{font-size:1.06rem;margin:.7rem 0 .35rem}main{display:grid;gap:.8rem;grid-template-columns:repeat(auto-fit,minmax(min(18rem,100%),1fr))}article{padding:1rem;background:white;border:1px solid #d6dce6;border-radius:.7rem}header{display:flex;justify-content:space-between}article p{margin:0;color:#42516b;font-size:.95rem}.good{color:#00654c}.wait{color:#845000}.bad{color:#aa2032}</style><body><b>Wind Comic · ' +
    esc(r.tag) +
    '</b><h1>' +
    (r.allPassed ? '快照全部通过' : '尚未全部通过') +
    ' · ' +
    r.passed +
    ' / ' +
    r.rows.length +
    '</h1><p>按收集时的回执核对，优先列出未通过项。ModelScope 检查 master 和模型卡，AtomGit 检查自动拉取的主线和标签。媒体核验限本地文件和仓库记录，远端下载与页面渲染需另测。</p><main>' +
    cards +
    '</main></body></html>'
  );
}
function read(file) {
  if (!file) return null;
  const st = statSync(file);
  if (!st.isFile() || st.size > 8 << 20) throw Error('无效回执');
  return JSON.parse(readFileSync(file, 'utf8'));
}
if (isMain(import.meta.url)) {
  try {
    const { values: v } = parseArgs({
      options: Object.fromEntries(
        ['tag', 'audit', 'images', 'source', 'out'].map((k) => [k, { type: 'string' }]),
      ),
    });
    const report = platformReport(taggedInventory(v.tag), {
      audit: read(v.audit),
      images: read(v.images),
      source: read(v.source),
    });
    mkdirSync(v.out, { mode: 0o700 });
    for (const [file, data] of [
      ['summary.json', JSON.stringify(report, null, 2) + '\n'],
      ['index.html', renderReport(report)],
    ])
      writeFileSync(join(v.out, file), data, { flag: 'wx', mode: 0o600 });
    console.log(report.tag, report.passed + '/' + report.rows.length);
    if (!report.allPassed) process.exitCode = 1;
  } catch {
    console.error('请核对完整标签、本地回执和新输出目录。');
    process.exitCode = 2;
  }
}
