import {
  handoffFormat,
  handoffKinds,
  handoffLimits,
  handoffVersion,
  subtitleHandoffVersion,
  validSubtitleTiming,
  type HandoffIndex,
} from './handoff-format';

// Only the flat, uncompressed ZIP subset emitted by Wind Comic. No file is extracted to disk.
export const maxPackageBytes = handoffLimits.total + handoffLimits.index + 128 * 1024;
const mediaName = /^media\/[a-f0-9]{64}\.(webp|mp4|mp3|wav)$/;
const errors = {
  size: '文件或素材超出限制，请在来源项目中精简后重新打包。',
  corrupt: '文件已损坏或被重新压缩，请使用直接下载的原始 ZIP。',
  version: '无法识别此格式或版本，请检查导出工具版本并保留原文件。',
  path: '包内存在不支持的路径、重复文件或附加内容，请重新导出。',
  index: '项目清单不完整或镜号冲突，请在原项目核对后重新导出。',
  missing: '清单引用的媒体没有随包附上，请重新下载完整 ZIP。',
  digest: '媒体内容和清单不一致，请核对来源或重新导出。',
  crypto: '当前浏览器无法核对媒体摘要，请通过 HTTPS 或 localhost 打开后再检查。',
} as const;
export class HandoffCheckError extends Error {
  constructor(public code: keyof typeof errors) {
    super(errors[code]);
  }
}
const reject = (code: keyof typeof errors): never => {
  throw new HandoffCheckError(code);
};
const check = (ok: unknown, code: keyof typeof errors = 'corrupt') => {
  if (!ok) reject(code);
};
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1;
  return i;
});
type OnProgress = (percent: number) => void;
const chunkSize = 4 * 1024 * 1024;
function decode(data: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return reject('corrupt');
  }
}
async function entries(data: Uint8Array, signal?: AbortSignal, progress?: OnProgress) {
  check(data.byteLength <= maxPackageBytes, 'size');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (i: number) => view.getUint16(i, true);
  const u32 = (i: number) => view.getUint32(i, true);
  const end = data.length - 22;
  check(end > 0 && u32(end) === 0x06054b50 && !u32(end + 4) && !u16(end + 20));
  const count = u16(end + 10);
  check(count === u16(end + 8) && count > 0);
  check(count <= handoffLimits.files + 1, 'size');
  const dir = u32(end + 16);
  check(dir + u32(end + 12) === end);
  let ptr = dir,
    offset = 0,
    mediaBytes = 0;
  let nextYield = chunkSize;
  const files = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    check(ptr + 46 <= end && u32(ptr) === 0x02014b50);
    check(
      !u16(ptr + 8) &&
        !u16(ptr + 10) &&
        !u16(ptr + 30) &&
        !u16(ptr + 32) &&
        !u16(ptr + 34) &&
        !u32(ptr + 38) &&
        u32(ptr + 42) === offset,
    );
    const len = u16(ptr + 28);
    check(len <= 80 && ptr + 46 + len <= end, 'path');
    const name = decode(data.subarray(ptr + 46, ptr + 46 + len));
    check((name === 'project.json' || mediaName.test(name)) && !files.has(name), 'path');
    const bytes = u32(ptr + 20);
    check(bytes > 0 && bytes === u32(ptr + 24));
    if (name === 'project.json') check(bytes <= handoffLimits.index, 'size');
    else {
      mediaBytes += bytes;
      check(bytes <= handoffLimits.single && mediaBytes <= handoffLimits.total, 'size');
    }
    const start = offset + 30 + len;
    check(start + bytes <= dir && u32(offset) === 0x04034b50);
    check(!u16(offset + 6) && !u16(offset + 8) && u16(offset + 26) === len && !u16(offset + 28));
    check(decode(data.subarray(offset + 30, start)) === name, 'path');
    check(u32(offset + 18) === bytes && u32(offset + 22) === bytes && u32(offset + 14) === u32(ptr + 16));
    const content = data.subarray(start, start + bytes);
    // Yield between chunks in the browser, even for archives made of many small files.
    let crc = 0xffffffff;
    for (let pos = start; pos < start + bytes;) {
      const stop = progress ? Math.min(nextYield, start + bytes) : start + bytes;
      for (; pos < stop; pos++) crc = table[(crc ^ data[pos]) & 255] ^ (crc >>> 8);
      if (progress && pos >= nextYield) {
        progress(Math.floor((pos * 100) / data.length));
        await new Promise((resolve) => setTimeout(resolve, 0));
        signal?.throwIfAborted();
        nextYield = pos + chunkSize;
      }
    }
    check(~crc >>> 0 === u32(ptr + 16));
    files.set(name, content);
    offset = start + bytes;
    ptr += 46 + len;
  }
  check(ptr === end && offset === dir);
  return files;
}
const exact = (value: unknown, keys: string[]) =>
  value &&
  typeof value === 'object' &&
  Object.keys(value).length === keys.length &&
  keys.every((k) => Object.hasOwn(value, k));
const text = (value: unknown, max = 4096) => typeof value === 'string' && value.length <= max;
const positive = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0;
export function parseHandoffIndex(input: Uint8Array | undefined): HandoffIndex {
  if (!input) return reject('index');
  check(input.byteLength <= handoffLimits.index, 'size');
  let index: any;
  try {
    index = JSON.parse(decode(input));
  } catch {
    return reject('index');
  }
  const revised = index?.version === subtitleHandoffVersion;
  check(index?.format === handoffFormat && (index?.version === handoffVersion || revised), 'version');
  check(
    exact(index, [
      'format',
      'version',
      'title',
      'synopsis',
      'shots',
      'media',
      'withheld',
      ...(revised ? ['subtitleEdits'] : []),
    ]) &&
      text(index.title, 200) &&
      text(index.synopsis, 12000) &&
      Number.isSafeInteger(index.withheld) &&
      index.withheld >= 0 &&
      Array.isArray(index.shots) &&
      index.shots.length <= handoffLimits.shots &&
      Array.isArray(index.media) &&
      index.media.length <= handoffLimits.files,
    'index',
  );
  const seen = new Set<number>();
  for (const s of index.shots) {
    check(
      exact(s, ['number', 'duration', 'description', 'dialogue', 'action', 'characters']) &&
        positive(s.number) &&
        !seen.has(s.number) &&
        Number.isFinite(s.duration) &&
        s.duration > 0 &&
        s.duration <= 3600 &&
        text(s.description) &&
        text(s.action) &&
        text(s.dialogue) &&
        Array.isArray(s.characters) &&
        s.characters.length <= 64 &&
        s.characters.every((c: unknown) => text(c, 160)),
      'index',
    );
    seen.add(s.number);
  }
  if (revised) {
    check(Array.isArray(index.subtitleEdits) && index.subtitleEdits.length <= index.shots.length, 'index');
    const available = new Set<number>();
    for (const shot of index.shots) if (shot.dialogue.trim()) available.add(shot.number);
    for (const edit of index.subtitleEdits) {
      check(
        exact(edit, ['shot', 'offset', 'duration', 'muted', 'text']) &&
          available.delete(edit.shot) &&
          typeof edit.muted === 'boolean' &&
          (edit.text === null || text(edit.text)) &&
          validSubtitleTiming(edit.offset, edit.duration),
        'index',
      );
    }
  }
  const sizes = new Map<string, number>();
  let total = 0;
  for (const m of index.media) {
    const keys = ['kind', 'shot', 'name', 'state'];
    if (m?.state === 'ready') keys.push('file', 'bytes', 'sha256');
    check(
      exact(m, keys) &&
        handoffKinds.includes(m.kind) &&
        text(m.name, 160) &&
        (m.shot === null || positive(m.shot)),
      'index',
    );
    if (m.state === 'ready') {
      check(
        positive(m.bytes) &&
          typeof m.file === 'string' &&
          mediaName.test(m.file) &&
          m.sha256 === m.file.slice(6, 70),
        'index',
      );
      if (sizes.has(m.file)) check(sizes.get(m.file) === m.bytes, 'digest');
      else {
        total += m.bytes;
        check(m.bytes <= handoffLimits.single && total <= handoffLimits.total, 'size');
        sizes.set(m.file, m.bytes);
      }
    } else check(['external', 'missing', 'unsupported', 'too-large', 'excluded'].includes(m.state), 'index');
  }
  return index;
}

export async function checkHandoff(data: Uint8Array, signal?: AbortSignal, progress?: OnProgress) {
  signal?.throwIfAborted();
  const files = await entries(data, signal, progress);
  signal?.throwIfAborted();
  const index = parseHandoffIndex(files.get('project.json'));
  files.delete('project.json');
  const seen = new Set<string>();
  const omissions = { external: 0, missing: 0, unsupported: 0, 'too-large': 0, excluded: 0 };
  for (const m of index.media) {
    signal?.throwIfAborted();
    if (m.state !== 'ready') {
      omissions[m.state]++;
      continue;
    }
    const content = files.get(m.file);
    if (!content) return reject('missing');
    check(content.byteLength === m.bytes, 'digest');
    if (seen.has(m.file)) continue;
    if (!globalThis.crypto?.subtle) return reject('crypto');
    // Pass the exact entry view, never its whole backing archive or Buffer pool.
    const entry =
      content.buffer instanceof ArrayBuffer
        ? new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
        : Uint8Array.from(content);
    const hash = await globalThis.crypto.subtle.digest('SHA-256', entry);
    signal?.throwIfAborted();
    const hex = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('');
    check(hex === m.sha256, 'digest');
    seen.add(m.file);
  }
  check(seen.size === files.size, 'path');
  return { index, files, omissions };
}
