import { zipSync } from 'fflate';
import { trials, type Trial } from './trial-scenes';
import { targets, boardArt } from './trial-art';
import { handoffFormat, handoffVersion, type HandoffIndex } from './handoff-format';
import { checkHandoff } from './handoff-check';

type Artwork = ReturnType<typeof boardArt>;
async function webp({ svg, w, h }: Artwork) {
  const source = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image(w, h);
    img.src = source;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, w, h);
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.94));
    if (out?.type !== 'image/webp') throw Error('WebP unavailable');
    return new Uint8Array(await out.arrayBuffer());
  } finally {
    URL.revokeObjectURL(source);
  }
}
export async function trialPackage(id: Trial, render: (art: Artwork) => Promise<Uint8Array> = webp) {
  if (!Object.hasOwn(trials, id)) throw Error('Invalid example');
  const scene = trials[id];
  const index: HandoffIndex = {
    format: handoffFormat,
    version: handoffVersion,
    title: '示范 · ' + scene.title,
    synopsis: [
      '原创示意分镜 · 无实拍素材或生成视频',
      scene.place,
      scene.style,
      '目标 ' + scene.ratio + ' · 10 秒',
      '人工检查 · ' + scene.check,
    ].join('。'),
    shots: scene.shots.map((caption, i) => ({
      number: i + 1,
      duration: i === 1 ? 4 : 3,
      description: caption,
      action: targets[id][i],
      characters: ['campaign', 'tourism'].includes(id) ? [] : [scene.subject],
      dialogue: '',
    })),
    media: [],
    withheld: 0,
  };
  const entries: Record<string, Uint8Array> = {};
  for (const shot of index.shots) {
    const data = await render(boardArt(id, shot.number - 1));
    if (String.fromCharCode(...data.slice(0, 4), ...data.slice(8, 12)) !== 'RIFFWEBP')
      throw Error('Invalid WebP');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', Uint8Array.from(data));
    const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const file = 'media/' + sha256 + '.webp';
    if (entries[file]) throw Error('Duplicate board');
    entries[file] = data;
    index.media.push({
      kind: 'storyboard',
      name: '示意镜头 ' + shot.number,
      shot: shot.number,
      state: 'ready',
      file,
      bytes: data.length,
      sha256,
    });
  }
  const bytes = zipSync(
    { 'project.json': new TextEncoder().encode(JSON.stringify(index)), ...entries },
    { level: 0 },
  );
  await checkHandoff(bytes);
  return bytes;
}
