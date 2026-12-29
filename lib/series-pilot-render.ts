import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { hasStoryboardImage } from './creation-requirements';
import { movementToKenBurns } from './emotion-camera';
import { dimsForAspect } from './video-reframe';
import { runFfmpeg } from './ffmpeg-bin';
import { probeVideoIntegrity, stillFrameToVideo } from '@/services/video-composer';

type Shot = { shotNumber: number; duration?: number; cameraMovement?: string };
type Board = { shotNumber: number; imageUrl?: string };

// Demo shots are local numbered cards. No remote source or user text is embedded.
async function demoBoard(number: number) {
  const sharp = (await import('sharp')).default;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960">
 <rect width="960" height="960" fill="#142834"/><circle cx="480" cy="480" r="200" fill="#203d4c"/>
 <g text-anchor="middle" font-family="sans-serif"><text x="480" y="436" font-size="29" fill="#82e5cf">DEMO</text>
 <text x="480" y="555" fill="white" font-size="110">${number}</text></g></svg>`;
  return 'data:image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
}
// Preview only. Keep the frame order from the selected script and fail the whole
// cut if a source is missing. Never fall back to a paid motion or editing path.
export async function renderSeriesPilot(shots: Shot[], boards: Board[], aspect: string, demo = false) {
  if (!shots.length || shots.length > 120) throw Error('试制集需要 1 至 120 个镜头。');
  const frames = new Map(boards.map((b) => [b.shotNumber, b.imageUrl]));
  const seen = new Set<number>();
  let total = 0;
  const inputs = shots.map((s) => {
    const image = frames.get(s.shotNumber);
    if (
      !Number.isSafeInteger(s.shotNumber) ||
      s.shotNumber < 1 ||
      seen.has(s.shotNumber) ||
      (!demo && !hasStoryboardImage(image))
    )
      throw Error('请核对镜号和分镜图。');
    seen.add(s.shotNumber);
    const seconds = s.duration ?? 5;
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 30) throw Error('单镜试制时长为 1 至 30 秒。');
    total += seconds;
    return {
      number: s.shotNumber,
      image,
      seconds,
      dir: movementToKenBurns(s.cameraMovement) ?? ('in' as const),
    };
  });
  if (total > 600) throw Error('试制集最长 10 分钟。');
  const dir = await mkdtemp(join(tmpdir(), 'wind-pilot-'));
  try {
    const files: string[] = [];
    for (const frame of inputs) {
      const source = demo ? await demoBoard(frame.number) : frame.image;
      if (!source) throw Error('缺少分镜图。');
      const clip = await stillFrameToVideo(source, frame.seconds, dir, frame.dir, dimsForAspect(aspect));
      const name = basename(clip);
      if (!/^animatic-[0-9]+\.mp4$/.test(name)) throw Error('试制片段生成失败。');
      files.push('file ' + name);
    }
    const list = join(dir, 'clips.txt'),
      output = join(dir, 'pilot.mp4');
    await writeFile(list, files.join('\n') + '\n');
    await runFfmpeg([
      '-v',
      'error',
      '-f',
      'concat',
      '-safe',
      '1',
      '-i',
      list,
      '-map',
      '0:v:0',
      '-an',
      '-c:v',
      'copy',
      '-movflags',
      '+faststart',
      output,
    ]);
    const info = await probeVideoIntegrity(output);
    if (
      !info.ok ||
      !info.durationSec ||
      Math.abs(info.durationSec - total) > 0.3 + inputs.length * 0.08 ||
      (await stat(output)).size > 96 * 1024 * 1024
    )
      throw Error('试制集时长或文件大小异常。');
    return { bytes: await readFile(output), duration: info.durationSec };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
