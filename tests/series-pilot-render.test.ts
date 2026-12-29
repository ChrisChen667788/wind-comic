import { randomUUID } from 'node:crypto';
import { it, vi, expect, afterEach } from 'vitest';
import { pipelineUserId } from './helpers/pipeline-user';
import { runCreatePipeline } from '@/lib/create-pipeline';
import { getProject } from '@/lib/repos/project-repo';
import { listProjectAssets } from '@/lib/repos/asset-repo';
import { HybridOrchestrator } from '@/services/hybrid-orchestrator';
import * as checkpoints from '@/lib/pipeline-checkpoints';
import * as store from '@/lib/storage';
import * as render from '@/lib/series-pilot-render';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('rejects missing images, invalid timing and duplicate shots before local rendering', async () => {
  const boards = [{ shotNumber: 1, imageUrl: '/api/serve-file?key=demo' }];
  for (const list of [
    [],
    [{ shotNumber: 2 }],
    [{ shotNumber: 1, duration: 90 }],
    [{ shotNumber: 1 }, { shotNumber: 1 }],
  ]) {
    await expect(render.renderSeriesPilot(list, boards, '16:9')).rejects.toThrow();
  }
});
it.each([true, false])(
  'a pilot stops before video, editor and automated retakes, successful render %s',
  async (ok) => {
    vi.stubEnv('MOCK_ENGINES', '1');
    const projectId = randomUUID();
    const cp = checkpoints.emptyCheckpoints();
    const imageUrl = '/api/serve-file?key=trial.png';
    cp.plan = { characters: [{ name: '阿青' }], scenes: [] };
    cp.styleBibleUrl = imageUrl;
    cp.script = {
      title: '门',
      shots: [{ shotNumber: 1, characters: ['阿青'], duration: 4, dialogue: '开门。' }],
    };
    cp.characters = [{ name: '阿青' }];
    cp.scenes = [{ name: '庭院' }];
    cp.storyboardPlans = cp.storyboards = [{ shotNumber: 1, imageUrl, prompt: '推开门' }];
    vi.spyOn(checkpoints, 'loadCheckpoints').mockResolvedValue(cp);
    const video = vi.spyOn(HybridOrchestrator.prototype, 'runVideoProducer');
    const edit = vi.spyOn(HybridOrchestrator.prototype, 'runEditor');
    const retake = vi.spyOn(HybridOrchestrator.prototype, 'executeReviewFeedback');
    const renderer = vi.spyOn(render, 'renderSeriesPilot');
    if (ok) renderer.mockResolvedValue({ bytes: Buffer.from('example'), duration: 4 });
    else renderer.mockRejectedValue(new Error('missing'));
    const put = vi.spyOn(store, 'storagePut').mockResolvedValue({
      url: '/api/serve-file?key=sample.mp4',
      ext: '.mp4',
      key: 'sample',
      size: 7,
      driver: 'local',
      absPath: '',
    });
    const emit = vi.fn();
    await runCreatePipeline(
      {
        projectId,
        actorId: await pipelineUserId(),
        idea: '小院里有人敲门',
        pilotAttempt: 'run1',
        aspect: '9:16',
      },
      emit,
      { resume: true },
    );
    expect(renderer).toHaveBeenCalledWith(expect.any(Array), expect.any(Array), '9:16', true);
    expect(video).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    expect(retake).not.toHaveBeenCalled();
    const assets = await listProjectAssets(projectId);
    expect(assets.some((a) => a.type === 'final_video')).toBe(false);
    expect((await getProject(projectId))?.status).toBe(ok ? 'draft' : 'failed');
    if (ok) {
      expect(emit).toHaveBeenCalledWith('complete', { projectId, pilot: true });
      expect(JSON.parse(assets.find((a) => a.type === 'pilot_video')!.data)).toMatchObject({
        pilotAttempt: 'run1',
        isAnimatic: true,
      });
    } else {
      expect(put).not.toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith('error', expect.objectContaining({ stage: 'pilot' }));
      expect(assets.some((a) => a.type === 'pilot_video')).toBe(false);
    }
  },
);
