import { it, expect } from 'vitest';
import { defaultWorkflow } from '@/lib/agent-workflow-core';
import { inspectWorkspace, workspaceCopy, maxWorkspaceSize, exportWorkspace } from '@/lib/workspace-contract';
import { executionGraph } from '@/lib/workflow-replay';

it('结构可移植，旧版顺序和依赖不变，不迁移工作区 ID、私人标签或脚本', () => {
  const original = defaultWorkflow('private-title');
  original.id = 'private-id';
  original.nodes[0].label = 'private content';
  const preview = inspectWorkspace(JSON.stringify(original));
  expect(preview.legacy).toBe(true);
  expect(preview.issues).toEqual([]);
  expect(preview.replay).toBe(true);
  const pkg = exportWorkspace(original)!;
  expect(JSON.stringify(pkg)).not.toMatch(/private|https?:|config|name|label|\.mp4/);
  expect(pkg).toEqual(preview.upgrade);
  expect(inspectWorkspace(JSON.stringify(pkg)).upgrade).toEqual(pkg);
  const a = workspaceCopy(pkg),
    b = workspaceCopy(pkg);
  expect(a.id).not.toBe(b.id);
  expect(a.nodes).toEqual(defaultWorkflow().nodes);
  expect(executionGraph(a, 'real')).not.toBeNull();
  expect(original.nodes[0].label).toBe('private content');
});
it('跨层依赖可满足输入，断边给出缺少的上游；同名异构能力和未来版本都不自动转换', () => {
  const original = defaultWorkflow();
  original.nodes[6].dependsOn = [];
  const result = inspectWorkspace(JSON.stringify(original));
  expect(result.issues.join(' ')).toContain('storyboards');
  expect(result.upgrade).toBeNull();
  const pkg = exportWorkspace(defaultWorkflow())!;
  pkg.steps[1].inputs = ['remote-input'];
  expect(inspectWorkspace(JSON.stringify(pkg)).issues.join('')).toContain('输入输出');
  expect(() => workspaceCopy(pkg)).toThrow();
  expect(inspectWorkspace(JSON.stringify({ ...pkg, version: 20 })).upgrade).toBeNull();
});
it('自定义字段、脚本、未知种类、异常参数不运行、不转发、不显示原值', () => {
  const original = defaultWorkflow();
  for (const change of [
    { kind: 'custom' },
    { config: { prompt: 'private-test' } },
    { kind: '__proto__' },
    { adapter: 'private-test' },
    { kind: 'private-test' },
  ]) {
    const graph = structuredClone(original);
    Object.assign(graph.nodes[0], change);
    expect(exportWorkspace(graph)).toBeNull();
    const info = inspectWorkspace(JSON.stringify(graph));
    expect(info.upgrade).toBeNull();
    expect(JSON.stringify(info)).not.toMatch(/private-test|__proto__/);
  }
});
it('旧版可改名的节点保留连线。非标准拓扑不能显示支持真实局部重跑', () => {
  const old = {
    nodes: [
      { kind: 'director', id: 'a', dependsOn: [] },
      { kind: 'writer', id: 'b', dependsOn: ['a'] },
    ],
  };
  const info = inspectWorkspace(JSON.stringify(old));
  expect(info.replay).toBe(false);
  const copy = workspaceCopy(info.upgrade!);
  expect(copy.nodes[1].dependsOn).toEqual([copy.nodes[0].id]);
});
it('限制文件字节、节点数、重复依赖、循环和额外能力，解析错误不抛给页面', () => {
  const old = defaultWorkflow();
  for (const row of [
    null,
    'not-graph',
    { nodes: [] },
    { nodes: Array(129).fill(old.nodes[0]) },
    { nodes: [old.nodes[0], old.nodes[0]] },
    { ...old, secret: 'x' },
  ])
    expect(inspectWorkspace(JSON.stringify(row)).upgrade).toBeNull();
  for (const deps of [['not-found'], ['director', 'director'], ['writer'], ['video']]) {
    const copy = structuredClone(old);
    copy.nodes[1].dependsOn = deps;
    expect(inspectWorkspace(JSON.stringify(copy)).upgrade).toBeNull();
  }
  expect(inspectWorkspace('文'.repeat(maxWorkspaceSize / 2)).upgrade).toBeNull();
  expect(inspectWorkspace('{').upgrade).toBeNull();
});
