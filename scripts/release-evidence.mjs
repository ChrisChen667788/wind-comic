#!/usr/bin/env node
// 发布后只读核对，不创建 tag、不重跑工作流，也不读取运行日志。
import { execFileSync } from 'node:child_process';
import { inspectMirrors } from './lib/release-mirrors.mjs';
import { auditReleaseVideos } from './lib/release-media.mjs';
import { isMain } from './lib/is-main.mjs';
import { mainTable, subjectMatchesVersion } from './release.mjs';

const repo = 'ChrisChen667788/wind-comic';
const ci = [
  'Test + Typecheck (20.x)', 'Test + Typecheck (22.x)', 'Security + License',
  'E2E director stage (WebGL + MediaPipe)', 'Build (Next.js)', 'E2E smoke (Playwright)',
];
const docker = ['build (linux/amd64)', 'build (linux/arm64)', 'merge'];

function requireCheck(ok, reason) {
  if (!ok) throw new Error(reason);
}
function run(tool, ...args) {
  try {
    return execFileSync(tool, args, { stdio: 'pipe', timeout: 45_000, maxBuffer: 8 << 20, encoding: 'utf8' }).trim();
  } catch {
    throw new Error(`${tool} ${args[0]} 查询失败，请检查本地历史、网络和读取权限`);
  }
}
const git = (...args) => run('git', ...args);
const gh = (...args) => JSON.parse(run('gh', 'run', ...args, '--repo', repo));

export function checkRemoteRefs(lines, tag, sha, historical = false) {
  const refs = new Map(lines.trim().split('\n').map((line) => {
    const [hash, name] = line.split(/\s+/);
    return [name, hash];
  }));
  const ref = 'refs/tags/' + tag;
  const main = refs.get('refs/heads/main');
  requireCheck(refs.has(ref) && (refs.get(ref + '^{}') ?? refs.get(ref)) === sha, '远端 tag 指向不一致');
  requireCheck(/^[a-f0-9]{40}$/.test(main ?? ''), '无法确认远端 main');
  requireCheck(historical || main === sha, '远端 main 已变化');
  return main;
}

function successful(r) {
  return r.status === 'completed' && r.conclusion === 'success';
}

export function requiredWorkflows(tag) {
  return [['CI', 'main', [...ci]], ['Docker image', 'main', [...docker]], ['Docker image', tag, [...docker]]];
}

export function checkWorkflows(runs, tag, sha, details) {
  return requiredWorkflows(tag)
    .map(([name, branch, required]) => {
      const match = (r) => r.event === 'push' && r.headSha === sha &&
        r.workflowName === name && r.headBranch === branch;
      // 新运行会取代曾经成功的旧运行。单次重跑沿用同一 ID，必须再对 attempt。
      const current = runs.filter(match).sort((a, b) =>
        b.databaseId - a.databaseId || b.attempt - a.attempt)[0];
      const label = `${name} (${branch})`;
      requireCheck(current && Number.isSafeInteger(current.databaseId), label + ' 缺少运行记录');
      requireCheck(successful(current), label + ' 未通过');
      const detail = details(current.databaseId);
      requireCheck(match(detail) && detail.databaseId === current.databaseId &&
        detail.attempt >= 1 && detail.attempt === current.attempt && successful(detail),
        label + ' 详情与列表不一致');
      const jobs = detail.jobs ?? [];
      for (const job of required) {
        const items = jobs.filter((j) => j.name === job);
        requireCheck(items.length === 1 && successful(items[0]), `${label} 缺少成功任务 ${job}`);
      }
      requireCheck(jobs.every(successful), label + ' 仍有未完成或跳过的任务');
      return { name, branch, attempt: current.attempt, jobs: jobs.map((job) => job.name),
        url: `https://github.com/${repo}/actions/runs/${current.databaseId}` };
    });
}

export function auditRelease(tag, historical = false) {
  requireCheck(/^v\d+\.\d+\.\d+$/.test(tag), '请给出完整版本号 vX.Y.Z');
  const sha = git('rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}');
  const version = tag.slice(1);
  const read = (file) => git('show', sha + ':' + file);
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  requireCheck(pkg.version === version && lock.version === version &&
    lock.packages?.['']?.version === version, 'tag、清单和依赖锁的版本不一致');
  const row = mainTable(read('VERSIONS.md'), version)?.[0];
  requireCheck(row?.cells.length === 4 && row.cells[3].length > 0 && !row.raw.includes('TODO') &&
    subjectMatchesVersion(git('show', '-s', '--format=%s', sha), version), '台账或发版标题不一致');
  const refs = () => checkRemoteRefs(git('ls-remote', 'origin', 'refs/heads/main',
    'refs/tags/' + tag, 'refs/tags/' + tag + '^{}'), tag, sha, historical);
  const main = refs();
  if (main !== sha) requireCheck(git('merge-base', sha, main) === sha, '此版本不在远端 main 的历史中');
  const fields = 'databaseId,attempt,event,workflowName,headBranch,headSha,status,conclusion';
  const runs = gh('list', '--commit', sha, '--event', 'push', '--limit', '100', '--json', fields);
  const evidence = checkWorkflows(runs, tag, sha, (id) => gh('view', String(id), '--json', fields + ',jobs'));
  requireCheck(refs() === main, '核对期间远端 main 发生变化，请重试');
  return { tag, sha, main, evidence };
}

if (isMain(import.meta.url)) {
  try {
    const [tag, ...flags] = process.argv.slice(2);
    const mirrors = flags.filter(f => f.startsWith('--mirrors='));
    requireCheck(mirrors.length <= 1 && flags.every(f => ['--json', '--historical', '--media', ...mirrors].includes(f)),
      '仅支持 --historical、--media、--mirrors=目录 及 --json');
    requireCheck(!mirrors.length || !flags.includes('--historical'), '镜像比较只适用于当前主线');
    const result = auditRelease(tag, flags.includes('--historical'));
    if (mirrors.length) {
      result.mirrors = inspectMirrors(process.cwd(), tag, result.sha, mirrors[0].slice('--mirrors='.length));
      const ref='refs/tags/'+tag;
      checkRemoteRefs(git('ls-remote','origin','refs/heads/main',ref,ref+'^{}'),tag,result.sha);
      if (!result.mirrors.ok) process.exitCode = 1;
    }
    if (flags.includes('--media')) {
      result.media = await auditReleaseVideos(result.sha);
      if (result.media.failures.length) process.exitCode = 1;
    }
    if (flags.includes('--json')) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`${tag} ${result.sha} 工作流已通过核对`);
      if (result.mirrors) console.log(JSON.stringify(result.mirrors, null, 2));
      if (result.media) {
        console.log(`本地 MP4 已核对 ${result.media.verified.length}/${result.media.count}`);
        for (const item of result.media.failures) console.error(JSON.stringify(item));
      }
      for (const item of result.evidence) console.log(`${item.name} ${item.branch} · ${item.jobs.length} 项通过 · ${item.url}`);
    }
  } catch (e) {
    console.error('[release-evidence]', e.message);
    process.exitCode = 1;
  }
}
