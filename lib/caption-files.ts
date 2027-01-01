import type { SpeedCue } from './subtitle-speed';

export type TextFormat = 'srt' | 'vtt';
export type CaptionChange = { id: string; label: string; startMs: number; endMs: number };
export type Candidate = CaptionChange & { original: CaptionChange; number: number; changed: boolean };
export type CaptionPreview = { format: TextFormat; rows: Candidate[]; errors: string[]; missing: number[] };
const maxCueLength = 12_000;
// One UTF-16 code unit expands to at most five in the plain VTT writer (&amp;).
const maxEscapedLength = maxCueLength * 5;
const pad = (v: number, digits = 2) => String(v).padStart(digits, '0');
const formatStamp = (ms: number, format: TextFormat) =>
  pad(Math.floor(ms / 3600000)) +
  ':' +
  pad(Math.floor(ms / 60000) % 60) +
  ':' +
  pad(Math.floor(ms / 1000) % 60) +
  (format === 'vtt' ? '.' : ',') +
  pad(ms % 1000, 3);
const escapeVtt = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const decodeVtt = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const clean = (s: string) => s.replace(/\r\n?/g, '\n');
const isBad = (s: string) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/.test(s);

export function numberedCaptions(cues: readonly SpeedCue[]): CaptionChange[] {
  return cues
    .filter((c) => !c.muted && !!c.label.trim() && /^subtitle-shot-\d+$/.test(c.id))
    .map((c) => ({
      id: c.id,
      label: clean(c.label),
      startMs: Math.round(c.startSec * 1000),
      endMs: Math.round((c.startSec + c.durationSec) * 1000),
    }))
    .sort((a, b) => a.startMs - b.startMs);
}
export function renderTextFile(cues: readonly CaptionChange[], format: TextFormat) {
  if (!cues.length) throw Error('没有已启用的对白。');
  const blocks = cues.map(({ label, startMs, endMs }, i) => {
    const body = clean(label);
    if (
      body.split('\n').some((line) => !line.trim()) ||
      isBad(body) ||
      body.length > maxCueLength ||
      ![startMs, endMs].every(Number.isSafeInteger) ||
      startMs < 0 ||
      endMs <= startMs ||
      endMs > 359999999
    )
      throw Error('请检查第 ' + (i + 1) + ' 条的时间、空行或异常字符。');
    if (format === 'srt' && body.includes('-->'))
      throw Error('第 ' + (i + 1) + ' 条含时间分隔符，请用 VTT 导出。');
    return [
      i + 1,
      formatStamp(startMs, format) + ' --> ' + formatStamp(endMs, format),
      format === 'vtt' ? escapeVtt(body) : body,
    ].join('\n');
  });
  return (format === 'vtt' ? 'WEBVTT\n\n' : '') + blocks.join('\n\n') + '\n\n';
}

function stamp(s: string, format: TextFormat) {
  const m = (
    format === 'vtt' ? /^(?:(\d{2}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/ : /^(\d{2}):([0-5]\d):([0-5]\d),(\d{3})$/
  ).exec(s);
  return m ? Number(m[1] || 0) * 3600000 + Number(m[2]) * 60000 + Number(m[3]) * 1000 + Number(m[4]) : NaN;
}
export function previewTextFile(
  input: string,
  originals: readonly CaptionChange[],
  limitMs: number,
): CaptionPreview {
  const raw = clean(input.replace(/^\uFEFF/, '')).replace(/\n+$/, '');
  const format: TextFormat = /^WEBVTT(?:[ \t]|$|\n)/.test(raw) ? 'vtt' : 'srt';
  const blocks = raw.split(/\n(?:[ \t]*\n)+/);
  const errors: string[] = [];
  const rows: Candidate[] = [];
  if (format === 'vtt' && !/^WEBVTT[ \t]*$/.test(blocks.shift() ?? ''))
    errors.push('仅支持带标准 WEBVTT 头的纯文本文件。');
  if (
    !raw ||
    isBad(raw) ||
    !blocks.length ||
    blocks.length > 5000 ||
    !Number.isSafeInteger(limitMs) ||
    limitMs <= 0
  )
    errors.push('请检查文件编码、字幕数量和时间线时长。');
  const used = new Set<number>();
  const starts = new Map<number, number[]>();
  originals.forEach((c, i) => {
    const a = starts.get(c.startMs) ?? [];
    a.push(i + 1);
    starts.set(c.startMs, a);
  });
  let previous = -1;
  if (!errors.length)
    blocks.forEach((block, i) => {
      const parts = block.split('\n');
      const error = (why: string) => errors.push('第 ' + (i + 1) + ' 块 · ' + why);
      const serial = parts[0].includes('-->') ? undefined : parts.shift()?.trim();
      if (serial !== undefined && !/^[1-9]\d{0,5}$/.test(serial)) return error('需要正整数编号。');
      const time = parts
        .shift()
        ?.trim()
        .split(/[ \t]+-->[ \t]+/);
      if (time?.length !== 2) return error('无法识别时间行。');
      const startMs = stamp(time[0], format),
        endMs = stamp(time[1], format);
      if (!Number.isFinite(startMs + endMs) || endMs <= startMs || endMs > limitMs)
        return error('时间倒置、超出片长或格式不符。');
      if (startMs < previous) return error('时间顺序颠倒。');
      previous = startMs;
      const at = starts.get(startMs);
      const number = serial ? Number(serial) : at?.length === 1 ? at[0] : 0;
      const original = originals[number - 1];
      if (!original || used.has(number)) return error('缺少唯一对应行或编号重复。');
      if (at?.length && !at.includes(number)) return error('编号与另一行的起点冲突，请核对漏行或重编号。');
      const text = parts.join('\n');
      if (
        !text.trim() ||
        text.length > (format === 'vtt' ? maxEscapedLength : maxCueLength) ||
        text.includes('-->') ||
        (format === 'vtt' && text.includes('<'))
      )
        return error('请检查空行、标签、分隔符或过长文字。');
      const label = format === 'vtt' ? decodeVtt(text) : text;
      if (label.length > maxCueLength) return error('字幕正文超过 12,000 个 UTF-16 代码单元。');
      used.add(number);
      rows.push({
        number,
        original,
        id: original.id,
        startMs,
        endMs,
        label,
        changed: label !== original.label || startMs !== original.startMs || endMs !== original.endMs,
      });
    });
  return { format, rows, errors, missing: originals.flatMap((_, i) => (used.has(i + 1) ? [] : [i + 1])) };
}

// A selective import must be checked against the rows it leaves intact too.
export function checkSelection(originals: readonly CaptionChange[], selected: readonly CaptionChange[]) {
  const replacements = new Map(selected.map((c) => [c.id, c]));
  const conflicts = new Set<number>();
  const final = originals.map((c) => replacements.get(c.id) ?? c);
  // A running maximum in each direction detects nested overlaps as well as neighbours.
  let latestEnd = -1,
    latestSelectedEnd = -1;
  for (let i = 0; i < final.length; i++) {
    const current = final[i],
      changed = replacements.has(current.id);
    if (i && current.startMs < final[i - 1].startMs) {
      conflicts.add(i);
      conflicts.add(i + 1);
    }
    if (current.startMs < (changed ? latestEnd : latestSelectedEnd)) conflicts.add(i + 1);
    latestEnd = Math.max(latestEnd, current.endMs);
    if (changed) latestSelectedEnd = Math.max(latestSelectedEnd, current.endMs);
  }
  let nextStart = Infinity,
    nextSelectedStart = Infinity;
  for (let i = final.length - 1; i >= 0; i--) {
    const current = final[i],
      changed = replacements.has(current.id);
    if (current.endMs > (changed ? nextStart : nextSelectedStart)) conflicts.add(i + 1);
    nextStart = Math.min(nextStart, current.startMs);
    if (changed) nextSelectedStart = Math.min(nextSelectedStart, current.startMs);
  }
  return [...conflicts].sort((a, b) => a - b);
}
