import { it, vi, expect } from 'vitest';
import { HybridOrchestrator } from '@/services/hybrid-orchestrator';
import { runWriter } from '@/services/agents/writer-agent';

it('brief stays in user context for the director and both writing passes even on a long plan', async () => {
  const stop = new Error('fixture halt after recording director input');
  const recorded = vi.fn(async (_sys: string, _prompt: string) => {
    throw stop;
  });
  const idea = 'A rower arrives at a mountain lake just before midnight.';
  const creationRequirements = {
    creativeBrief: { kind: 'film', fields: { camera: '岸边的固定机位', seconds: '42' } },
  };
  const ctx = {
    openai: {},
    creationRequirements,
    lockedCharacters: [],
    template: null,
    projectId: '',
    qualityLedger: [],
    parsedScript: null,
    originalIdea: '',
    characterAppearanceMap: {},
    update: vi.fn(),
    emit: vi.fn(),
    targetLanguage: () => 'en',
    skillDirectiveBlock: '',
    callLLM: recorded,
  };
  await expect(HybridOrchestrator.prototype.runDirector.call(ctx as never, idea)).rejects.toBe(stop);
  expect(ctx.originalIdea).toBe(idea);
  const script = { title: 'sample', synopsis: '', shots: [] };
  const writer = vi.fn(async (_sys: string, _user: string) => '');
  await runWriter(
    { ...ctx, callLLM: writer, fallbackScript: () => script } as never,
    {
      genre: '剧情',
      style: 'cinematic',
      characters: [],
      scenes: [],
      storyStructure: { totalShots: 6 },
      synopsis: 'a'.repeat(9200),
    } as never,
  );
  expect(writer).toHaveBeenCalledTimes(2);
  for (const [sys, user] of [...recorded.mock.calls, ...writer.mock.calls]) {
    expect(sys).not.toContain('岸边的固定机位');
    expect(user).toContain('岸边的固定机位');
    expect(user).toContain('42 秒');
  }
});
