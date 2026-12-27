import type { ScriptSource } from '@/types/agents';

export const documentTypes = '.txt,.md,.fountain';
export const pageMark = '[[分页]]';
const byteLimit = 128 * 1024;
type Place = NonNullable<ScriptSource['document']>;

export function documentLines(text: string) {
  const lines = text.trim().split(/\r\n?|\n/);
  const paged = lines.some((line) => line.trim() === pageMark);
  let page = 1;
  let paragraph = 0;
  const entries: { raw: string; place: Place }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    if (raw === pageMark) {
      page++;
      paragraph = 0;
      continue;
    }
    entries.push({ raw, place: { line: i + 1, paragraph: ++paragraph, ...(paged ? { page } : {}) } });
  }
  return { entries, pages: paged ? page : undefined };
}

export function placeLabel(place?: Place) {
  const positive = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
  if (
    !place ||
    !positive(place.line) ||
    !positive(place.paragraph) ||
    (place.page !== undefined && !positive(place.page))
  )
    return '';
  return (place.page ? '第 ' + place.page + ' 页 · ' : '') + '第 ' + place.paragraph + ' 段';
}

export async function readDocument(file: File) {
  if (!/\.(?:txt|md|fountain)$/i.test(file.name))
    throw Error('支持 UTF-8 的 TXT、Markdown 或 Fountain 文本。请先将其他文档导出为文本。');
  if (file.size > byteLimit) throw Error('文件超过 128 KB，请分段导入。');
  let raw: string;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw Error('无法读取文件，请检查权限和 UTF-8 编码。');
  }
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(raw) || /^%PDF-/.test(raw.trimStart()))
    throw Error('无法提取纯文本，请检查文件格式。');
  // Convert explicit breaks before trimming, including consecutive breaks for empty pages.
  let text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\f+/g, (breaks) => '\n' + (pageMark + '\n').repeat(breaks.length));
  if (/\.fountain$/i.test(file.name)) text = text.replace(/^[ \t]*={3,}[ \t]*$/gm, pageMark);
  text = text.trim();
  if (text.length > 32000) throw Error('文本超过 32,000 字，请分段导入。');
  const { entries, pages } = documentLines(text);
  if (!entries.length) throw Error('没有提取到正文。原有内容已保留。');
  return { text, entries, pages };
}

export async function locateDocument(file: File, source: ScriptSource) {
  const { text, entries } = await readDocument(file);
  if (!globalThis.crypto?.subtle) throw Error('本页无法核对原稿版本。请在 HTTPS 或本机打开。');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const revision = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  if (revision !== source.revision) throw Error('原稿版本不同。请选择提交制作时的文本。');
  const entry = entries.find(({ place }) => place.line === source.document?.line);
  if (
    !entry ||
    entry.place.paragraph !== source.document?.paragraph ||
    entry.place.page !== source.document.page
  )
    throw Error('原稿位置缺失，请核对提交时的段落。');
  return entry.raw;
}
