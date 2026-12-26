import { describe, expect, it } from 'vitest';
import { checkRemoteRefs, checkWorkflows } from '@/scripts/release-evidence.mjs';

const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);
const tag = 'v1.2.3';
const remote = (main = sha, ref = sha) => main + '\trefs/heads/main\n' + ref + '\trefs/tags/' + tag;

function fixture() {
  const success = { status: 'completed', conclusion: 'success' };
  const ci = [
    'Test + Typecheck (20.x)', 'Test + Typecheck (22.x)', 'Security + License',
    'E2E director stage (WebGL + MediaPipe)', 'Build (Next.js)', 'E2E smoke (Playwright)',
  ];
  const docker = ['build (linux/amd64)', 'build (linux/arm64)', 'merge'];
  const runs = ['CI', 'Docker image', 'Docker image'].map((workflowName, databaseId) => ({
    databaseId, attempt: 1, event: 'push', headSha: sha,
    headBranch: databaseId === 2 ? tag : 'main', workflowName, ...success,
  }));
  const details = runs.map(r => ({
    ...r, jobs: (r.workflowName === 'CI' ? ci : docker).map(name => ({ name, ...success })),
  }));
  return { runs, details, check: () => checkWorkflows(runs, tag, sha, (id: number) => details[id]) };
}

describe('发布证据', () => {
  it('轻量和附注 tag 都指向同一提交', () => {
    expect(checkRemoteRefs(remote(), tag, sha)).toBe(sha);
    expect(checkRemoteRefs(remote(sha, other) + '\n' + sha + '\trefs/tags/' + tag + '^{}', tag, sha)).toBe(sha);
  });
  it('默认拒绝 main 前进，历史核对仍要求精确标签', () => {
    expect(() => checkRemoteRefs(remote(other), tag, sha)).toThrow(/main/);
    expect(checkRemoteRefs(remote(other), tag, sha, true)).toBe(other);
    expect(() => checkRemoteRefs(remote(other, other), tag, sha, true)).toThrow(/tag/);
    expect(() => checkRemoteRefs('', tag, sha)).toThrow(/tag/);
  });
  it('核对六项 CI 和两个分支各三项镜像任务', () => {
    const report = fixture().check();
    expect(report.map((r: { jobs: string[] }) => r.jobs.length)).toEqual([6, 3, 3]);
  });
  it.each([
    { headSha: other }, { headBranch: 'main' }, { event: 'workflow_dispatch' },
    { status: 'queued' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' },
  ])('不接受其他运行或未成功的标签任务 %j', (bad) => {
    const f = fixture();
    Object.assign(f.runs[2], bad);
    expect(f.check).toThrow(/Docker image/);
  });
  it.each(['build (linux/arm64)', 'build (linux/amd64)', 'merge'])('不能缺少 %s', (name) => {
    const f = fixture();
    f.details[1].jobs = f.details[1].jobs.filter(j => j.name !== name);
    expect(f.check).toThrow(/缺少成功任务/);
  });
  it('不能用旧成功覆盖新失败或混用重试详情', () => {
    const f = fixture();
    f.runs.push({ ...f.runs[1], databaseId: 99, conclusion: 'failure' });
    expect(f.check).toThrow(/未通过/);
    f.runs.pop();
    f.details[1].attempt++;
    expect(f.check).toThrow(/不一致/);
  });
  it('拒绝汇总成功但测试跳过的 CI', () => {
    const f = fixture();
    f.details[0].jobs[0].conclusion = 'skipped';
    expect(f.check).toThrow(/缺少成功任务/);
  });
});
