import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';
import {
  buildHandoff,
  projectTextFilter,
  InvalidCaptionEdit,
  InvalidShotList,
  PackageLimit,
} from './project-handoff';
import { type HandoffIndex, subtitleHandoffVersion } from './handoff-format';
import { readLocalMedia } from './handoff-media';
import { finalSource } from './series-cut-review';
import { cuesToSrt } from './narration-timeline';
import { isPrimaryScript } from './script-asset';
import { getDbDriver } from './db-driver';
import { listAssetsByType } from './repos/asset-repo';
import { listSeriesEpisodes } from './repos/series-repo';

export class DeliveryInput extends Error {}
const digest = (bytes: Uint8Array) => ({
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});
const limit = 32 * 1024 * 1024;
const round = (n: number) => Math.round(n * 1000) / 1000;

export function seasonSubtitles(index: HandoffIndex) {
  const edits = new Map(
    (index.version === subtitleHandoffVersion ? index.subtitleEdits : []).map((edit) => [edit.shot, edit]),
  );
  let cursor = 0;
  const cues = [];
  for (const shot of index.shots) {
    const edit = edits.get(shot.number);
    const start = Math.max(0, cursor + (edit?.offset ?? 0));
    cursor += shot.duration;
    const text = (edit?.text || shot.dialogue).replace(/[\r\n\u0000]+/g, ' ').trim();
    if (edit?.muted || !text) continue;
    cues.push({
      text,
      start: round(start),
      end: Math.max(round(start) + 0.001, round(start + (edit?.duration ?? shot.duration))),
    });
  }
  return cuesToSrt(cues.sort((a, b) => a.start - b.start));
}

function sheet(raw: string | null, withheld: () => void) {
  const text = projectTextFilter(withheld);
  let value;
  try {
    value = JSON.parse(raw || 'null');
  } catch {
    value = null;
  }
  const state = value?.passed === true ? '通过' : value?.passed === false ? '需复核' : '未记录结论';
  const score = value?.overallScore;
  const items = Array.isArray(value?.items) ? value.items : [];
  if (items.length > 2000) throw new PackageLimit();
  return {
    state,
    score: typeof score === 'number' && score >= 0 && score <= 100 ? score : null,
    summary: text(value?.summary),
    items: items.map((x: Record<string, unknown> | null) => ({
      shot:
        typeof x?.shotNumber === 'number' && Number.isSafeInteger(x.shotNumber) && x.shotNumber > 0
          ? x.shotNumber
          : null,
      severity:
        typeof x?.severity === 'string' && ['minor', 'major', 'critical'].includes(x.severity)
          ? x.severity
          : null,
      issue: text(x?.issue),
      suggestion: text(x?.suggestion),
    })),
  };
}
async function movie(url: string, signal: AbortSignal) {
  if (!url) return { state: 'missing', reason: '没有成片地址' };
  const source = await readLocalMedia(url, signal);
  if (source.state !== 'ready') {
    const reasons = {
      external: '仅有外链，未下载',
      missing: '本机文件不可用',
      unsupported: '无法稳定读取成片',
      'too-large': '文件超过 48 MiB，未计算摘要',
    };
    return { state: source.state, reason: reasons[source.state] };
  }
  if (source.bytes.toString('ascii', 4, 8) !== 'ftyp')
    return { state: 'unsupported', reason: '未识别为 MP4 容器' };
  return { state: 'hashed', ...digest(source.bytes) };
}

export async function buildSeasonDelivery(seriesId: string, user: string, signal: AbortSignal) {
  const rows = await listSeriesEpisodes(seriesId, user);
  if (!rows.length) return null;
  const episodes = new Map<number, string>();
  for (const r of rows) {
    const n = r.episode_number;
    if (n == null || !Number.isSafeInteger(n) || n < 1 || episodes.has(n))
      throw new DeliveryInput('集号无效或重复，请先检查剧集顺序。');
    episodes.set(n, r.id);
  }
  const ids = Array.from(episodes.keys()).sort((a, b) => a - b);
  const start = ids[0],
    last = ids[ids.length - 1];
  if (last - start >= 500) throw new DeliveryInput('集号跨度超过 500，请检查集号。');
  const width = Math.max(3, String(last).length);
  const files: Record<string, Uint8Array> = {};
  const manifest = [];
  let size = 0,
    withheld = 0,
    unverified = 0;
  function add(file: string, content: unknown) {
    const data = Buffer.from(typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
    if ((size += data.length) > limit) throw new PackageLimit();
    files[file] = data;
    return { file, ...digest(data) };
  }
  const summary = [
    '剧季交付清单',
    '本包不含视频，成片摘要仅用于文件核对。字幕时间依据剧本和时间线的编辑记录。',
    '',
  ];
  for (let n = start; n <= last; n++) {
    signal.throwIfAborted();
    const id = episodes.get(n);
    const dir = 'E' + String(n).padStart(width, '0') + '/';
    if (!id) {
      const reason = '此集号没有项目';
      manifest.push({
        number: n,
        movie: { state: 'absent', reason },
        files: [add(dir + 'missing.txt', reason + '\n')],
      });
      unverified++;
      summary.push('第 ' + n + ' 集 · ' + reason);
      continue;
    }
    const [scripts, videos, project] = await Promise.all([
      listAssetsByType(id, 'script'),
      listAssetsByType(id, 'final_video'),
      getDbDriver().get<{ director_notes: string | null; script_data: string | null }>(
        'SELECT director_notes,script_data FROM projects WHERE id=? AND series_id=? AND user_id=? AND episode_number=?',
        [id, seriesId, user, n],
      ),
    ]);
    if (!project) throw new DeliveryInput('导出期间剧集发生变化，请刷新后重试。');
    // Only originals may enter an episode package. Handoff chooses the newest eligible revision.
    const originals = scripts.filter(row => isPrimaryScript(row.name));
    const { index } = await buildHandoff(id, originals, false, signal, true, project.script_data);
    const media = await movie(finalSource(videos), signal);
    const review = sheet(project.director_notes, () => {
      withheld++;
    });
    withheld += index.withheld;
    const entry = [
      add(dir + 'script.json', { title: index.title, synopsis: index.synopsis, shots: index.shots }),
      add(dir + 'review.json', review),
      add(dir + 'subtitles.srt', seasonSubtitles(index)),
    ];
    const notes: string[] = [];
    if (media.reason) {
      notes.push(media.reason);
      unverified++;
    }
    if (!index.shots.length) notes.push('未找到有效主剧本镜头');
    if (!entry[2].bytes) notes.push('没有可交付的对白字幕');
    if (notes.length) entry.push(add(dir + 'notes.txt', notes.join('\n') + '\n'));
    manifest.push({ number: n, movie: media, review: review.state, files: entry });
    summary.push('第 ' + n + ' 集 · ' + review.state + ' · ' + (notes.join('，') || '已计算成片摘要'));
  }
  signal.throwIfAborted();
  const current = await listSeriesEpisodes(seriesId, user);
  if (
    current.length !== episodes.size ||
    current.some((e) => e.episode_number == null || episodes.get(e.episode_number) !== e.id)
  )
    throw new DeliveryInput('导出期间剧集发生变化，请刷新后重试。');
  const readme = add('README.txt', summary.join('\n') + '\n已隐藏字段 ' + withheld + ' 处。\n');
  add('manifest.json', { format: 'wind-comic-season', version: 1, withheld, readme, episodes: manifest });
  return { zip: zipSync(files, { level: 0 }), count: manifest.length, unverified, withheld };
}

export function deliveryFailure(e: unknown) {
  if (e instanceof InvalidShotList) return '剧本镜号重复或无效，请先修正剧本。';
  if (e instanceof InvalidCaptionEdit) return '部分字幕时间无效，请先修正字幕轨。';
  if (e instanceof PackageLimit) return '资料超过打包限制，请分开交付。';
  if (e instanceof DeliveryInput) return e.message;
  return null;
}
