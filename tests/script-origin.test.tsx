import { it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { parseScript, getWriterScriptContext } from '@/lib/script-parser';
import { traceScriptSource } from '@/lib/script-origin';
import { ShotSource } from '@/components/project/shot-source';
import { runWriter } from '@/services/agents/writer-agent';
import { planTimeline } from '@/lib/repos/timeline-identity';
import type { Script } from '@/types/agents';

const raw = '1-1 车站 日\n林：等我。\n林：别走。\n1-2 河边 夜\n林：等我。\n林：现在回家。';
const parsed = parseScript(raw);
function make(...shots: any[]): Script {
  return {
    title: 'test',
    synopsis: '',
    shots: shots.map((s, i) => ({ shotNumber: i + 1, characters: ['林'], dialogue: '等我。', ...s })),
  };
}
it('numbers scenes and lines, so the same words in two scenes can be traced across a timeline reorder', () => {
  const context = getWriterScriptContext(parsed);
  expect(context).toContain('场次 2 · 场景 1-2');
  expect(context).toContain('[2] 林：现在回家。');
  const script = make({ sourceScene: 1, sourceLine: 1 }, { sourceScene: 2, sourceLine: 1 }, {});
  traceScriptSource(script, parsed);
  const { shots } = planTimeline({ id: 'a', data: JSON.stringify(script) }, script.shots, {
    shotOrder: [2, 1, 3],
  });
  expect(shots[0].scriptSource).toMatchObject({ sceneId: '1-2', scene: 2, start: 1, end: 1, kind: 'exact' });
  expect(shots[1].scriptSource).toMatchObject({ sceneId: '1-1', scene: 1, start: 1, end: 1, kind: 'exact' });
  expect(shots[2].scriptSource).toEqual({ kind: 'unresolved', revision: shots[0].scriptSource?.revision });
});
it('anchors multi-line quotations, excerpts and unique cross-scene matches, preserving no original text', () => {
  const script = make(
    { sourceScene: 1, sourceLine: 1, sourceEnd: 2, dialogue: '等我。\n别走。' },
    { sourceScene: 2, sourceLine: 2, dialogue: '现在' },
    { dialogue: '别走。' },
  );
  traceScriptSource(script, parsed);
  const refs = script.shots.map((s) => s.scriptSource);
  expect(refs[0]).toMatchObject({ start: 1, end: 2, scene: 1, kind: 'exact' });
  expect(refs[1]).toMatchObject({ start: 2, end: 2, scene: 2, kind: 'excerpt' });
  expect(refs[2]).toMatchObject({ start: 2, end: 2, scene: 1, kind: 'exact' });
  expect(JSON.stringify(refs)).not.toContain('等我');
});
it('rejects an invalid scene, unrelated text, invented provenance and out-of-bounds hints', () => {
  const script = make(
    { scriptSource: { revision: 'fake' }, sourceScene: 9876, dialogue: '别走。' },
    { sourceScene: 2, sourceLine: 70000, dialogue: '别走。' },
    { sourceScene: 2, dialogue: '' },
  );
  traceScriptSource(script, parsed);
  expect(script.shots.map((s) => s.scriptSource?.kind)).toEqual(['unresolved', 'scene', 'scene']);
  expect(script.shots[0]).not.toHaveProperty('sourceScene');
  expect(script.shots[1].scriptSource).not.toHaveProperty('start');
  traceScriptSource(script, null);
  expect(script.shots[0]).not.toHaveProperty('scriptSource');
});
it('normalizes line endings but differentiates a new draft', () => {
  const id = (s: string) => {
    const script = make({});
    traceScriptSource(script, parseScript(s));
    return script.shots[0].scriptSource?.revision;
  };
  expect(id(raw)).toMatch(/^[0-9a-f]{64}$/);
  expect(id(raw)).toEqual(id(raw.replaceAll('\n', '\r\n')));
  expect(id(raw)).not.toEqual(id(raw + '\n林：好。'));
});
it('shows the source, range and rewrite warning without displaying untrusted objects', () => {
  const script = make({ sourceScene: 1, sourceLine: 1, sourceEnd: 2, dialogue: '等我。别走。' });
  traceScriptSource(script, parsed);
  const { container, rerender } = render(
    <ShotSource source={{ ...script.shots[0].scriptSource!, edited: true }} />,
  );
  expect(container.textContent).toContain('第 1 场（1-1） · 对白第 1–2 句 · 已改写');
  rerender(<ShotSource source={{ revision: {} as any, kind: 'scene' }} />);
  expect(container.textContent).toBe('');
});
it('attaches source references even on empty model output without sending an extra request', async () => {
  const callLLM = vi.fn(async () => '');
  const ctx = {
    characterAppearanceMap: {},
    originalIdea: '',
    parsedScript: parsed,
    template: null,
    openai: {},
    qualityLedger: [],
    targetLanguage: () => 'zh',
    callLLM,
    update: vi.fn(),
    emit: vi.fn(),
    fallbackScript: () => make({ sourceScene: 2, sourceLine: 1 }),
  };
  const result = await runWriter(
    ctx as any,
    { characters: [], scenes: [], storyStructure: { totalShots: 4 }, style: '日常', genre: '生活' } as any,
  );
  expect(result.shots[0].scriptSource).toMatchObject({ scene: 2, start: 1 });
  expect(callLLM.mock.calls.length).toBeLessThanOrEqual(2);
});
it('traces imported dialogue on the real project timeline after storing and re-reading the script', async () => {
  const { db, now } = await import('@/lib/db');
  const { createAsset, listAssetsByType } = await import('@/lib/repos/asset-repo');
  const { nanoid } = await import('nanoid');
  const id = nanoid();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','Editor','member',?)",
  ).run(id, id + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Example','active',?,?)",
  ).run(id, id, now(), now());
  const script = make({ sourceScene: 2, sourceLine: 1 }, { sourceScene: 1, sourceLine: 1 });
  traceScriptSource(script, parsed);
  await createAsset({ projectId: id, name: '剧本', type: 'script', data: script });
  const [row] = await listAssetsByType(id, 'script');
  const stored = JSON.parse(row.data);
  expect(stored.shots.map((s: any) => s.scriptSource.sceneId)).toEqual(['1-2', '1-1']);
  expect(row.data).not.toContain('sourceLine');
  expect(row.data).not.toContain('河边');
});

it('never joins words across a space or invents an excerpt in the middle of a word', () => {
  const source = parseScript('1-1 停车场 日\nAna: We stand a part.\nAna: Something happened.');
  const script = make(
    { sourceScene: 1, sourceLine: 1, dialogue: 'We stand apart.' },
    { sourceScene: 1, sourceLine: 2, dialogue: 'Some' },
    { sourceScene: 1, sourceLine: 2, dialogue: 'Something' },
    { dialogue: 'We  stand  a part.' },
  );
  traceScriptSource(script, source);
  expect(script.shots.map((s) => s.scriptSource?.kind)).toEqual(['scene', 'scene', 'excerpt', 'exact']);
});

it('distinguishes a word boundary from two quoted lines and keeps the same locations with CR-only drafts', () => {
  const source = parseScript('1-1 停车场 日\rAna: No\rAna: where\r1-2 河边 夜\rAna: Wait here.');
  const script = make(
    { sourceScene: 1, sourceLine: 1, sourceEnd: 2, dialogue: 'Nowhere' },
    { sourceScene: 1, sourceLine: 1, sourceEnd: 2, dialogue: 'No\nwhere' },
    { dialogue: 'Wait here.' },
  );
  traceScriptSource(script, source);
  expect(script.shots.map((s) => s.scriptSource?.kind)).toEqual(['scene', 'exact', 'exact']);
  expect(script.shots[2].scriptSource).toMatchObject({ scene: 2, start: 1 });
});
