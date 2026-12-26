import { pipelineUserId } from './helpers/pipeline-user';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliveryRequirements, hasStoryboardImage, readCreationRequirements, scriptRequirements } from '@/lib/creation-requirements';
import { runCreatePipeline } from '@/lib/create-pipeline';
import * as checkpoints from '@/lib/pipeline-checkpoints';
import { getProject } from '@/lib/repos/project-repo';
import { HybridOrchestrator } from '@/services/hybrid-orchestrator';

const idea = '以小团为主角，自主创作一部不少于60秒的原创动画短片，请用普通话配音。';
const requirements = readCreationRequirements(idea, '5s');
const shot = { shotNumber: 1, characters: ['小团'], duration: 60, dialogue: '我找到你了。' };
const master = { finalVideoUrl: '/api/serve-file?key=film', composedShots: [1], mixedSpeech: true };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('explicit animation deliverables', () => {
  it('keeps film length separate from per-shot timing and honours a silent brief', () => {
    expect(requirements).toEqual({ animation: true, lead: '小团', minSeconds: 60, mandarinVoice: true, defaultShotSeconds: 5 });
    expect(readCreationRequirements('自主生成一段不少于1min的小团为主角的动画')).toMatchObject({
      animation: true, lead: '小团', minSeconds: 60,
    });
    const silent = readCreationRequirements('原创动画短片，每镜至少3秒，无需普通话配音');
    expect(silent.minSeconds).toBeUndefined();
    expect(silent.mandarinVoice).toBe(false);
    expect(scriptRequirements(requirements, [shot])).toEqual([]);
  });
  it('rejects rewritten identities, short plans and stage directions or ellipses as dialogue', () => {
    for (const dialogue of ['…', '小北：（敲门）', '...']) {
      expect(scriptRequirements(requirements, [{ duration: 48, characters: ['小北'], dialogue }])).toHaveLength(3);
    }
  });
  it('requires the measured master, all shots, an accepted review, and a mixed speech stem', () => {
    expect(deliveryRequirements(requirements, [1], master, true, 60)).toEqual([]);
    expect(deliveryRequirements(requirements, [1, 2], { ...master, mixedSpeech: false }, false, 59.006)).toHaveLength(4);
    expect(deliveryRequirements(requirements, [1], master, true)).toHaveLength(1);
    expect(deliveryRequirements(readCreationRequirements('制作产品宣传片'), [1], null)).toEqual([]);
  });
  it('distinguishes a rendered image from packaged and inline placeholders', () => {
    for (const url of ['', 'data:image/svg+xml,<svg/>', 'https://example.test/api/mock-assets/shot/2', 'text']) {
      expect(hasStoryboardImage(url)).toBe(false);
    }
    expect(hasStoryboardImage('/api/serve-file?key=real')).toBe(true);
  });
});

describe('native pipeline, resumed from saved stages', () => {
  it.each(['director', 'writer', 'storyboardRender', 'video'] as const)('stops at %s and persists failure before edit', async stage => {
    vi.stubEnv('MOCK_ENGINES', '1');
    const cp = checkpoints.emptyCheckpoints();
    cp.plan = { characters: [{ name: stage === 'director' ? '小北' : '小团' }], scenes: [] };
    cp.styleBibleUrl = 'https://example.test/style.png';
    cp.script = { title: '开门', shots: [{ ...shot, duration: stage === 'writer' ? 48 : 60 }] };
    cp.characters = [{ character: '小团' }];
    cp.scenes = [{ name: '门口' }];
    const board = { shotNumber: 1, prompt: '推开门', imageUrl: 'https://example.test/shot.png' };
    cp.storyboardPlans = [board];
    if (stage === 'video') cp.storyboards = [board];
    vi.spyOn(checkpoints, 'loadCheckpoints').mockResolvedValue(cp);
    vi.spyOn(HybridOrchestrator.prototype, 'runStoryboardRenderer').mockResolvedValue([{ ...board, imageUrl: 'data:image/svg+xml,<svg/>' }]);
    const video = vi.spyOn(HybridOrchestrator.prototype, 'runVideoProducer').mockResolvedValue([{ shotNumber: 1, videoUrl: '', status: 'error' }]);
    const edit = vi.spyOn(HybridOrchestrator.prototype, 'runEditor');
    const projectId = randomUUID();
    const events = vi.fn();
    await runCreatePipeline({ actorId: await pipelineUserId(), projectId, idea, requirements }, events, { resume: true });
    expect(events).toHaveBeenCalledWith('error', expect.objectContaining({ code: 'CREATION_REQUIREMENTS_UNMET', stage }));
    expect(events.mock.calls.some(([name]) => name === 'complete')).toBe(false);
    expect((await getProject(projectId))?.status).toBe('failed');
    expect(video).toHaveBeenCalledTimes(stage === 'video' ? 1 : 0);
    expect(edit).not.toHaveBeenCalled();
  });
});

it.each([true, false])('uses the repaired master and the second review (passed=%s)', async passed => {
  vi.stubEnv('MOCK_ENGINES', '1');
  const cp = checkpoints.emptyCheckpoints();
  const oldUrl = '/api/serve-file?key=old.mp4';
  const newUrl = '/api/serve-file?key=new.mp4';
  const board = { shotNumber: 1, prompt: '推开门', imageUrl: '/api/serve-file?key=real.png' };
  cp.plan = { characters: [{ name: '小团' }], scenes: [] };
  cp.script = { title: '开门', shots: [shot] };
  cp.styleBibleUrl = board.imageUrl;
  cp.characters = [{ name: '小团' }];
  cp.scenes = [{ name: '门口' }];
  cp.storyboardPlans = cp.storyboards = [board];
  cp.videos = [{ shotNumber: 1, videoUrl: oldUrl }];
  cp.hasFinalVideo = true;
  cp.editResult = { ...master, finalVideoUrl: oldUrl };
  cp.review = { passed: false, items: [] };
  vi.spyOn(checkpoints, 'loadCheckpoints').mockResolvedValue(cp);
  vi.spyOn(HybridOrchestrator.prototype, 'executeReviewFeedback').mockResolvedValue({
    storyboards: [board], videos: [{ shotNumber: 1, videoUrl: newUrl }],
  });
  const edit = vi.spyOn(HybridOrchestrator.prototype, 'runEditor')
    .mockResolvedValue({ ...cp.editResult, finalVideoUrl: newUrl } as Awaited<ReturnType<HybridOrchestrator['runEditor']>>);
  const secondReview = { passed, items: [], score: passed ? 92 : 78 } as Awaited<ReturnType<HybridOrchestrator['runDirectorReview']>>;
  const review = vi.spyOn(HybridOrchestrator.prototype, 'runDirectorReview').mockResolvedValue(secondReview);
  const events = vi.fn();
  const projectId = randomUUID();
  await runCreatePipeline({ actorId: await pipelineUserId(), projectId, idea: '以小团为主角的原创动画短片' }, events, { resume: true });
  expect(edit).toHaveBeenCalledTimes(1);
  expect(review).toHaveBeenCalledWith(cp.script, [{ shotNumber: 1, videoUrl: newUrl }], expect.objectContaining({ finalVideoUrl: newUrl }));
  expect((await getProject(projectId))?.status).toBe(passed ? 'completed' : 'failed');
  if (passed) {
    expect(events).toHaveBeenCalledWith('complete', expect.objectContaining({ review: secondReview, editResult: expect.objectContaining({ finalVideoUrl: newUrl }) }));
  } else {
    expect(events).toHaveBeenCalledWith('error', expect.objectContaining({ stage: 'finalize' }));
  }
});
