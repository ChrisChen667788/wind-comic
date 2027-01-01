// Server only. Use the same filters as dispatch, without calling generate or exposing plugin IDs.
import { createHmac, randomBytes } from 'node:crypto';
import './video-providers/builtins';
import { describeCandidate, videoProfile } from './video-profile-server';
import type { VideoProfile } from './video-profile';
import { autoDiscoverProviders, selectProviders } from './video-providers/registry';
import { videoChainPrimary } from './plugin-chain-router';
import { computeStorageReadiness } from './engine-readiness';
import {
  availableShotChains,
  defaultShotDuration,
  shotProfileKey,
  type VideoReadiness,
} from './shot-video-capabilities';

// GET and POST can load separate route bundles. Keep the development fallback process-local.
function revisionSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const scope = globalThis as typeof globalThis & { windShotRevisionSecret?: Buffer };
  return (scope.windShotRevisionSecret ??= randomBytes(32));
}

// The public readiness endpoint receives only the digest. Capture the selected profile
// in the authenticated create request, during the very same selection pass.
export async function videoReadiness(review?: {
  duration: unknown; subject: boolean; aspect: unknown; capture: (profile: VideoProfile) => void;
}): Promise<VideoReadiness> {
  const storage = computeStorageReadiness();
  const mock = process.env.MOCK_ENGINES === '1';
  if (mock || !(await videoChainPrimary())) {
    return { storage, videoPriority: mock ? 'demo' : 'legacy', videoOrder: [] };
  }
  try {
    // The settings route can be the first request after boot, before the orchestrator runs.
    if (process.env.VIDEO_PROVIDERS_DIR) await autoDiscoverProviders(process.env.VIDEO_PROVIDERS_DIR);
    // Several plugins can share one public label. Bind the review to the actual ordered IDs
    // without sending operator-specific identifiers to the browser. No second selection pass.
    const shotRevisions: Record<string, string> = {};
    const shotCapabilities = availableShotChains((input) => {
      const chain = selectProviders(input);
      if (!input.hasLastFrame) {
        const key = shotProfileKey(input.durationSec + 's', input.hasSubjectReference);
        const details = chain.map(p => describeCandidate(p, !!input.hasSubjectReference));
        if (review && review.duration === input.durationSec + 's' && review.subject === input.hasSubjectReference) {
          review.capture(videoProfile(details.map(d => d.candidate), input.durationSec!, review.subject, review.aspect));
        }
        shotRevisions[key] = createHmac('sha256', revisionSecret())
          .update(JSON.stringify(['wind:shot-order:v2', key, details]))
          .digest('base64url');
      }
      return chain;
    }, !storage.publicReachable);
    const videoOrder = shotCapabilities[defaultShotDuration].first;
    const videoPriority = videoOrder[0] === 'Seedance（方舟）' ? 'seedance-ark' : 'registry';
    return { storage, videoPriority, videoOrder, shotCapabilities, shotRevisions };
  } catch {
    return { storage, videoPriority: 'registry', videoOrder: [] };
  }
}
