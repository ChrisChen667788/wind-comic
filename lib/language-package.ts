import { Zip, ZipPassThrough, strToU8 } from 'fflate';
import { previewTextFile } from './caption-files';
import type { AddressTerm } from './address-terms';
export type Delivery = {
  revision: string;
  editions: Array<{
    lang: string;
    edition: string;
    review: 'approved' | 'pending' | 'outdated';
    terms: Pick<AddressTerm, 'speaker' | 'listener' | 'scene' | 'address'>[];
    dialogue: string[];
  }>;
};
export const materials = { video: '成片', subtitles: '字幕', voice: '独立声轨' };
export type Kind = keyof typeof materials;
export type Sources = Record<string, Partial<Record<Kind, File>>>;
export const formats = { video: '.mp4', subtitles: '.srt,.vtt', voice: '.wav,.mp3' };
export const kinds = Object.keys(materials) as Kind[];
const maxBytes = 512 * 1024 * 1024;
const chunk = 1024 * 1024;
const json = (data: unknown) => strToU8(JSON.stringify(data, null, 2) + '\n');
const normalize = (s: string) => s.trim().normalize('NFC').replace(/\s+/g, ' ');
async function inspect(file: File, kind: Kind, dialogue: string[]) {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (!file.size || !ext || !formats[kind].split(',').includes('.' + ext))
    throw new Error('文件为空或扩展名不符。');
  if (kind === 'subtitles') {
    if (file.size > 2 * chunk) throw new Error('字幕请控制在 2 MiB 内。');
    const text = await file.text();
    const original = dialogue.map((label, i) => ({ id: String(i), label, startMs: -1, endMs: -1 }));
    const parsed = previewTextFile(text, original, 359999999);
    if (
      ext !== parsed.format ||
      !dialogue.length ||
      parsed.errors.length ||
      parsed.missing.length ||
      parsed.rows.some((r, i) => r.number !== i + 1 || normalize(r.label) !== normalize(dialogue[i]))
    )
      throw new Error('请按定稿对白顺序提供带编号的纯文本字幕，逐条核对数量、时间和译文。');
  } else {
    const a = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const mark = (start: number, len: number) => String.fromCharCode(...a.slice(start, start + len));
    if (!(
      (ext === 'mp4' && file.size > 16 && mark(4, 4) === 'ftyp') ||
      (ext === 'wav' && file.size > 44 && mark(0, 4) === 'RIFF' && mark(8, 4) === 'WAVE') ||
      (ext === 'mp3' && file.size > 16 && (mark(0, 3) === 'ID3' || (a[0] === 255 && (a[1] & 224) === 224)))
    ))
      throw new Error('媒体文件头与格式不符。');
  }
  return ext;
}
// All files come from the local picker. Never put paths, URLs, original filenames,
// reviewer notes or account identifiers in archive metadata.
export async function buildDelivery(
  data: Delivery,
  files: Sources,
  check: () => Promise<Delivery>,
  progress?: (n: number) => void,
) {
  const seen = new Set<string>();
  const rows = data.editions.map((e) => {
    if (!/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(e.lang) || seen.has(e.lang))
      throw new Error('请检查重复或无效的语种。');
    seen.add(e.lang);
    return {
      language: e.lang,
      review: e.review,
      tracks: {} as Record<Kind | 'terms', { path: string; bytes: number } | null>,
      missing: [] as string[],
    };
  });
  if (!data.editions.some((e) => e.review === 'approved'))
    throw new Error('请先完成至少一种语言的全稿复审。');
  const checkRevision = async () => {
    if ((await check()).revision !== data.revision)
      throw new Error('项目或复审已变化，请重新读取后核对文件。');
  };
  await checkRevision();
  const queue: { path: string; content: File | Uint8Array }[] = [];
  let total = 0;
  const add = (path: string, content: File | Uint8Array) => {
    const bytes = ArrayBuffer.isView(content) ? content.length : content.size;
    total += bytes;
    if (total > maxBytes) throw new Error('单包最多 512 MiB，请减少文件后重试。');
    queue.push({ path, content });
    return { path, bytes };
  };
  const used = new Set<File>();
  for (const [i, entry] of data.editions.entries()) {
    const { lang, terms, dialogue, review } = entry;
    const row = rows[i];
    if (review !== 'approved') continue;
    for (const kind of kinds) {
      const file = files[lang]?.[kind];
      if (!file) {
        row.tracks[kind] = null;
        row.missing.push(kind);
        continue;
      }
      if (used.has(file)) throw new Error('请分别选择各语种的文件。');
      used.add(file);
      try {
        const ext = await inspect(file, kind, dialogue);
        row.tracks[kind] = add(lang + '/' + kind + '.' + ext, file);
      } catch (e) {
        throw new Error(
          lang + ' · ' + materials[kind] + ' · ' + (e instanceof Error ? e.message : '无法读取。'),
        );
      }
    }
    row.tracks.terms = terms.length
      ? add(
          lang + '/terms.json',
          json(terms.map(({ speaker, listener, address, scene }) => ({ speaker, listener, address, scene }))),
        )
      : null;
    if (!terms.length) row.missing.push('terms');
  }
  add('manifest.json', json({ format: 'wind-comic/languages/1', selection: 'manual', languages: rows }));
  const parts: Blob[] = [];
  let complete = false,
    failure: Error | undefined;
  const zip = new Zip((error, bytes, last) => {
    if (error) {
      failure = error;
      return;
    }
    parts.push(new Blob([new Uint8Array(bytes)]));
    complete = last;
  });
  let done = 0;
  try {
    for (const { path, content } of queue) {
      const item = new ZipPassThrough(path);
      item.mtime = new Date(2000, 0, 1);
      zip.add(item);
      if (ArrayBuffer.isView(content)) {
        item.push(content, true);
        done += content.length;
      } else
        for (let start = 0; start < content.size; start += chunk) {
          const bytes = new Uint8Array(await content.slice(start, start + chunk).arrayBuffer());
          if (bytes.length !== Math.min(chunk, content.size - start))
            throw new Error('文件已变化，请重新选择。');
          item.push(bytes, start + chunk >= content.size);
          if (failure) throw failure;
          done += bytes.length;
          progress?.(Math.floor((100 * done) / total));
        }
    }
    zip.end();
    if (failure || !complete) throw failure ?? new Error('交付包未生成完整，请重试。');
    await checkRevision();
    progress?.(100);
    return new Blob(parts, { type: 'application/zip' });
  } catch (e) {
    zip.terminate();
    throw e;
  }
}
