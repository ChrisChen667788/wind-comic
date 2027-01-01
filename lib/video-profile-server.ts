import {
  WAN_DURATION_MIN,
  WAN_DURATION_MAX,
  WAN_RESOLUTIONS,
  WAN_RATIOS,
  wanModel,
  wanResolution,
} from '@/services/wan.service';
import { viduModel, VIDU_Q4_RESOLUTIONS } from '@/services/vidu.service';
import { LTX_ALLOWED_ASPECTS, LTX_DURATIONS_PRO, LTX_DURATIONS_FAST } from '@/services/ltx.service';
import { GROK_ASPECTS } from '@/services/grok-imagine.service';
import { SEEDANCE_ALLOWED_DURATIONS, SEEDANCE_ALLOWED_ASPECTS } from '@/services/seedance.service';
import { API_CONFIG } from './config';
import { nanoid } from 'nanoid';
import { videoRatePerSec } from './budget-estimate';
import { isH3KnownUnavailable } from './h3-availability';
import {
  apiVersionFor,
  defaultVideoModel,
  LEGACY_VIDEO_MODEL,
  V2_DURATION_MAX,
  V2_DURATION_MIN,
  V2_RATIOS,
  V2_RESOLUTIONS,
} from './minimax-video-api';
import { publicVideoLabels } from './shot-video-capabilities';
import { parseRequestedAspect, PROJECT_ASPECTS } from './video-aspect';
import type { VideoCandidate, VideoProfile } from './video-profile';
import type { VideoProvider } from './video-providers/types';
import {
  ARK_MIN_SECONDS,
  ARK_RATIOS,
  arkModelSpec,
  arkResolution,
  isListedArkModel,
  seedanceArkModel,
} from '@/services/seedance-ark.service';

const budget = (id: string) => ({ basis: 'budgetPerSecond' as const, cny: videoRatePerSec(id) });

// Keep operator identifiers solely in the opaque revision. Only return known public catalog names.
export function describeCandidate(p: Pick<VideoProvider, 'id' | 'maxDurationSec'>, subject: boolean) {
  const limit = p.maxDurationSec;
  const candidate: VideoCandidate = {
    provider: publicVideoLabels([p])[0],
    model: null,
    limit: Number.isFinite(limit) && limit > 0 ? limit : null,
  };
  const identity = [p.id];
  if (p.id === 'seedance-ark') {
    const model = seedanceArkModel();
    const resolution = arkResolution();
    identity.push(model, resolution);
    if (isListedArkModel(model)) {
      const spec = arkModelSpec(model);
      candidate.model = model;
      candidate.range = [ARK_MIN_SECONDS, spec.maxDuration];
      candidate.followFrame = !subject;
      if (subject) candidate.ratios = ARK_RATIOS;
      candidate.resolutions = spec.resolutions;
      candidate.selected = spec.resolutions.includes(resolution) ? resolution : null;
      const cny = spec.priceYuanPerMTok[resolution];
      if (candidate.selected && cny) candidate.price = { basis: 'listPerMillion', cny };
    }
  } else if (p.id === 'minimax-video') {
    const configured = defaultVideoModel();
    const model = subject
      ? 'S2V-01'
      : isH3KnownUnavailable() && apiVersionFor(configured) === 'v2'
        ? LEGACY_VIDEO_MODEL
        : configured;
    const resolution = process.env.MINIMAX_VIDEO_RESOLUTION || '768P';
    identity.push(model, configured, resolution);
    if (
      ['MiniMax-H3', 'MiniMax-H3-Max', LEGACY_VIDEO_MODEL, 'MiniMax-Hailuo-2.3-Fast', 'S2V-01'].includes(
        model,
      )
    ) {
      candidate.model = model;
      candidate.price = budget('minimax');
      if (apiVersionFor(model) === 'v2') {
        candidate.range = [V2_DURATION_MIN, V2_DURATION_MAX];
        candidate.ratios = V2_RATIOS;
        candidate.resolutions = V2_RESOLUTIONS.filter((r) => r !== (model === 'MiniMax-H3' ? '480P' : '2K'));
        candidate.selected = candidate.resolutions.includes(resolution) ? resolution : null;
      }
    }
  } else if (p.id === 'kling') {
    const model = process.env.KELING_VIDEO_MODEL || 'kling-v3';
    identity.push(model);
    if (model === 'kling-v3') {
      candidate.model = model;
      candidate.price = budget('kling');
      candidate.durations = [5, 10];
      candidate.ratios = PROJECT_ASPECTS;
    }
  } else if (p.id === 'wan') {
    candidate.model = wanModel();
    candidate.range = [WAN_DURATION_MIN, WAN_DURATION_MAX];
    candidate.resolutions = WAN_RESOLUTIONS;
    candidate.selected = wanResolution();
    candidate.ratios = WAN_RATIOS;
  } else if (p.id === 'vidu') {
    candidate.model = viduModel();
    const resolution = process.env.VIDU_RESOLUTION || '720p';
    identity.push(resolution);
    candidate.price = budget('vidu');
    if (candidate.model === 'viduq4-preview') {
      candidate.range = [3, 16];
      candidate.resolutions = VIDU_Q4_RESOLUTIONS;
      candidate.selected = VIDU_Q4_RESOLUTIONS.includes(resolution) ? resolution : null;
    }
  } else if (p.id === 'ltx') {
    const standard = 'fal-ai/ltx-2.3/image-to-video';
    const model = process.env.LTX_MODEL_I2V || standard;
    identity.push(model);
    if (model === standard || model === standard + '/fast') {
      candidate.model = model === standard ? 'LTX 2.3 Pro' : 'LTX 2.3 Fast';
      candidate.durations = model === standard ? LTX_DURATIONS_PRO : LTX_DURATIONS_FAST;
      candidate.ratios = [...LTX_ALLOWED_ASPECTS];
      candidate.selected = '1080p';
    }
  } else if (p.id === 'grok-imagine') {
    const model = process.env.GROK_VIDEO_MODEL || 'grok-imagine-video';
    identity.push(model);
    if (model === 'grok-imagine-video') {
      candidate.model = model;
      candidate.range = [1, 15];
      candidate.resolutions = ['480p', '720p'];
      candidate.selected = '720p';
      candidate.ratios = [...GROK_ASPECTS];
    }
  } else if (p.id === 'seedance') {
    candidate.model = '即梦图生视频 Lite';
    candidate.price = budget('seedance');
    candidate.durations = SEEDANCE_ALLOWED_DURATIONS;
    candidate.ratios = SEEDANCE_ALLOWED_ASPECTS;
    candidate.resolutions = ['360p', '480p', '720p'];
    candidate.selected = '720p';
  } else if (p.id === 'veo') {
    const model = API_CONFIG.veo.model;
    identity.push(model, ...API_CONFIG.veo.fallbackModels);
    if (['veo3.1', 'veo3.1-pro'].includes(model)) {
      candidate.model = model;
      candidate.price = budget('veo');
      candidate.ratios = PROJECT_ASPECTS;
    }
  } else if (p.id === 'qyt-vidu') {
    const model = process.env.QYT_VIDU_MODEL || 'viduq3';
    identity.push(model);
    if (model === 'viduq3') {
      candidate.model = model;
      candidate.range = [4, 8];
    }
  } else if (p.id === 'selfhost') {
    identity.push(process.env.SELFHOST_VIDEO_MODEL || 'selfhost');
  }
  return { identity, candidate };
}

export function videoProfile(
  candidates: VideoCandidate[],
  seconds: number,
  subject: boolean,
  aspect: unknown,
): VideoProfile {
  return {
    version: 1,
    run: nanoid(),
    checkedAt: new Date().toISOString(),
    seconds,
    aspect: parseRequestedAspect(aspect),
    subject,
    candidates,
  };
}
