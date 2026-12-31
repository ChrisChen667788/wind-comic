export type BoardCheck = {
  number: number;
  board: string | null;
  version: number;
  state: 'open' | 'locked' | 'changed' | 'unlocked' | 'missing';
  revision: string;
  videos: {id: string; reviewed: boolean; blocked?: 'missing' | 'placeholder'}[];
};
export type BoardDecision = 'lock' | 'unlock' | 'approve' | 'return';
export const blockedLabel={placeholder:'示意片',missing:'缺少视频'};
export const boardLabels = {
  open: '未锁定', locked: '已锁定', changed: '分镜或主稿已变化', unlocked: '已解锁', missing: '缺少分镜图',
};

// This is a preflight check of a recorded video asset, not a media download.
// Some storage providers and signed CDN links use extensionless object IDs.
const videoFile = /\.(?:mp4|webm|mov|avi|mkv|m3u8|ts|m4v|mpeg|mpg|m2ts|ogv)$/i;
const otherFile = /\.(?:avif|bmp|gif|heic|heif|ico|jpe?g|jfif|png|apng|svgz?|tiff?|webp|jxl|wav|mp3|m4a|aac|flac|oga|ogg|opus|aiff?|pdf|txt|html?|json|xml|srt|vtt|ass|zip|glb|gltf)$/i;

function remoteVideo(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  const remote = new URL(value);
  return !otherFile.test(decodeURIComponent(remote.pathname));
}

export function isVideoUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    if (url.startsWith('/api/serve-file?')) {
      const params = new URL(url, 'https://local.invalid').searchParams;
      // Match the handler's key > proxy > path precedence. URLSearchParams
      // already decoded local paths. The nested upstream has its own query.
      const key = params.get('key');
      if (key) return !otherFile.test(key);
      const proxy = params.get('proxy');
      if (proxy) return remoteVideo(proxy);
      return videoFile.test(params.get('path') || '');
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(url)) return remoteVideo(url);
    return videoFile.test(decodeURIComponent(url.split(/[?#]/, 1)[0]));
  } catch {
    return false;
  }
}
