import { createAsset, getAsset, isUniqueViolation } from './asset-repo';
import { profileType, type VideoProfile } from '../video-profile';

// A queued retry reuses the run ID in its original payload. A deliberate rerun gets its own entry.
export async function saveVideoProfile(projectId: string, profile: VideoProfile) {
  const id = 'vp-' + profile.run;
  try {
    await createAsset({ id, projectId, type: profileType, name: '开机视频参数', data: profile });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const previous = await getAsset(id);
    if (
      previous?.project_id !== projectId ||
      previous.type !== profileType ||
      previous.data !== JSON.stringify(profile)
    )
      throw error;
  }
}
