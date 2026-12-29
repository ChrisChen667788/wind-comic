import type { GlbStats } from './glb';

function formatSize(bytes: number, mib: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (mib < 1) return `${Number((bytes / 1024).toFixed(2))} KiB`;
  const rounded = Number(mib.toFixed(2));
  const above = (rounded === 10 || rounded === 30) && mib > rounded;
  return `${above ? '> ' : ''}${rounded} MiB`;
}

// Advisory authoring thresholds only. The decoder has separate hard limits.
export function inspectModel(mesh: Pick<GlbStats, 'triangles' | 'textures' | 'materials'>, bytes: number) {
  const tips: string[] = [];
  const mib = bytes / (1024 * 1024);
  if (mesh.triangles > 50000) tips.push('面数较多，可在副本上减面，或切换到粗模。');
  if (mesh.materials > 16) tips.push('材质较多，可合并相同材质并烘焙贴图。');
  if (mesh.textures > 8) tips.push('图片较多，可合并图集并缩小不常露面的贴图。');
  if (mib > 10) tips.push('文件较大，可另存移动预览版，减少高分辨率贴图。');
  const high = mesh.triangles > 200000 || mib > 30 || tips.length >= 3;
  return {
    triangles: mesh.triangles,
    materials: mesh.materials,
    images: mesh.textures,
    fileSize: formatSize(bytes, mib),
    risk: high ? '较高' : tips.length ? '需留意' : '较低',
    tips,
  };
}
