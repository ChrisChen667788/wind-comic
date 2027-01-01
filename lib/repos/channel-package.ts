import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { zipSync, strToU8 } from 'fflate';
import { readLocalMedia, cleanHandoffMedia } from '../handoff-media';
import { resolveFFmpegPath, resolveFFprobePath } from '../ffmpeg-bin';
import { finalSource } from '../series-cut-review';
import { listAssetsByType } from './asset-repo';
import { decideVersion, VersionChanged, InvalidTarget } from './client-versions';
import { channels, versionLanguages, shapes } from '../client-versions';
const run = promisify(execFile);
const hash = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
const local = ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0'];
export class IncompleteDelivery extends Error {}
type Card = NonNullable<Awaited<ReturnType<typeof decideVersion>>['card']>;
type Stream = {
  index: number;
  codec_type: string;
  codec_name: string;
  width: number;
  height: number;
  nb_frames?: string;
  sample_aspect_ratio?: string;
  disposition?: { attached_pic?: number };
};
type Packet = {
  stream_index: number;
  data_hash: string;
  pts_time: string;
  dts_time: string;
  duration_time: string;
};
async function examine(file: string, card: Card, signal?: AbortSignal) {
  const { stdout, stderr } = await run(
    resolveFFprobePath(),
    [
      ...local,
      '-show_streams',
      '-show_format',
      '-show_packets',
      '-show_entries',
      'packet=stream_index,pts_time,dts_time,duration_time,data_hash',
      '-show_data_hash',
      'sha256',
      '-of',
      'json',
      file,
    ],
    { timeout: 30000, signal, maxBuffer: 16 * 1024 * 1024 },
  );
  if (stderr.trim()) throw new IncompleteDelivery();
  const { streams, packets, format } = JSON.parse(stdout) as {
    streams: Stream[];
    packets: Packet[];
    format: { duration: string };
  };
  const videos = streams.filter((s) => s.codec_type === 'video'),
    audio = streams.filter((s) => s.codec_type === 'audio');
  if (videos.length !== 1 || audio.length > 1 || streams.length !== 1 + audio.length)
    throw new IncompleteDelivery();
  const [v] = videos;
  const { width, height, durationMs } = card.media;
  const [x, y] = card.target.aspect.split(':').map(Number);
  if (
    v.width !== width ||
    v.height !== height ||
    width * y !== height * x ||
    width * height > 24000000 ||
    Math.ceil(Number(format.duration) * 1000) !== durationMs ||
    durationMs > card.target.limit * 1000 ||
    v.disposition?.attached_pic ||
    v.codec_name !== 'h264' ||
    audio.some((a) => a.codec_name !== 'aac') ||
    (v.sample_aspect_ratio && v.sample_aspect_ratio !== '1:1')
  )
    throw new IncompleteDelivery();
  return [v, ...audio].map((s) => {
    const seq = packets.filter((p) => p.stream_index === s.index);
    if (
      !seq.length ||
      seq.length !== Number(s.nb_frames) ||
      seq.some(
        (p) =>
          !/^SHA256:[a-f0-9]{64}$/i.test(p.data_hash) ||
          !Number.isFinite(Number(p.pts_time)) ||
          !Number.isFinite(Number(p.dts_time)),
      )
    )
      throw new IncompleteDelivery();
    return {
      codec: s.codec_name,
      packets: seq.length,
      proof: hash(
        Buffer.from(JSON.stringify(seq.map((p) => [p.pts_time, p.dts_time, p.duration_time, p.data_hash]))),
      ),
    };
  });
}
export async function makeChannelPackage(
  id: string,
  kitId: string,
  input: unknown,
  signal?: AbortSignal,
  authorized?: () => Promise<boolean>,
) {
  const body = input as Record<string, unknown>;
  if (
    !body ||
    body.action !== 'package' ||
    Object.keys(body).some((k) => !['action', 'revision', 'stamp', 'sequence', 'kitId', 'slot'].includes(k))
  )
    throw new InvalidTarget();
  const approved = async () => {
    const result = await decideVersion(id, kitId, false, { ...body, action: 'export' }, signal, authorized);
    if (!result.card) throw new VersionChanged();
    return result.card;
  };
  const card = await approved();
  const { channel, aspect, language } = card.target;
  if (
    !Object.hasOwn(channels, channel) ||
    !Object.hasOwn(versionLanguages, language) ||
    !shapes.includes(aspect) ||
    !Number.isSafeInteger(card.version)
  )
    throw new InvalidTarget();
  const src = await readLocalMedia(finalSource(await listAssetsByType(id, 'final_video')), signal);
  if (src.state !== 'ready' || hash(src.bytes) !== card.media.sha256) throw new VersionChanged();
  const dir = await mkdtemp(join(tmpdir(), 'channel-delivery-'));
  try {
    const inputFile = join(dir, 'approved.mp4'),
      out = join(dir, 'out.mp4'),
      poster = join(dir, 'poster.png');
    await writeFile(inputFile, src.bytes, { flag: 'wx', mode: 0o600 });
    const inputProof = await examine(inputFile, card, signal);
    const clean = await cleanHandoffMedia(src.bytes, signal);
    if (clean.state !== 'ready' || clean.ext !== 'mp4') throw new IncompleteDelivery();
    await writeFile(out, clean.bytes, { flag: 'wx', mode: 0o600 });
    const checked = await examine(out, card, signal);
    if (JSON.stringify(checked) !== JSON.stringify(inputProof)) throw new IncompleteDelivery();
    const ffmpeg = async (args: string[]) => {
      const { stderr } = await run(
        resolveFFmpegPath(),
        ['-nostdin', '-xerror', '-threads', '2', ...local, '-i', out, ...args],
        { timeout: 90000, signal, maxBuffer: 65536 },
      );
      if (stderr.trim()) throw new IncompleteDelivery();
    };
    await ffmpeg(['-map', '0:v:0', '-map', '0:a:0?', '-f', 'null', '-']);
    const index = Math.floor(checked[0].packets / 3);
    await ffmpeg([
      '-map',
      '0:v:0',
      '-map_metadata',
      '-1',
      '-vf',
      'select=eq(n\\,' + index + ')',
      '-frames:v',
      '1',
      '-threads',
      '1',
      poster,
    ]);
    const image = await sharp(await readFile(poster), { limitInputPixels: 24000000 })
      .resize({ width: 960, height: 960, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true });
    const base = [
      channel,
      language,
      aspect.replace(':', 'x'),
      'v' + card.version,
      card.media.sha256.slice(0, 10),
    ].join('-');
    const mp4 = base + '.mp4',
      jpg = base + '.jpg';
    const manifest = {
      format: 'wind-comic.channel/1',
      client: card.client,
      brand: card.brand,
      product: card.product,
      edition: card.edition,
      version: card.version,
      approvedAt: card.approvedAt,
      target: card.target,
      approvedSha256: card.media.sha256,
      video: {
        file: mp4,
        width: card.media.width,
        height: card.media.height,
        durationMs: card.media.durationMs,
        sha256: hash(clean.bytes),
        streams: checked,
      },
      thumbnail: {
        file: jpg,
        frameIndex: index,
        width: image.info.width,
        height: image.info.height,
        sha256: hash(image.data),
      },
    };
    const zip = zipSync(
      { [mp4]: clean.bytes, [jpg]: image.data, 'manifest.json': strToU8(JSON.stringify(manifest, null, 2)) },
      { level: 0 },
    );
    if (JSON.stringify(await approved()) !== JSON.stringify(card)) throw new VersionChanged();
    return { name: base + '.zip', sha256: card.media.sha256, version: card.version, zip };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
