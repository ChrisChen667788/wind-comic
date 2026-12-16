/**
 * lib/font-file — 从字体文件里读「一个字有多宽」和「这个字体到底叫什么」。
 *
 * ## 为什么要自己读
 *
 * 往画面里烧字(字幕、片头片尾卡、封面标题、品牌片头)之前,得先知道一行装得下几个字。烧字的 libass 不告诉我们:
 * 它只在空格处折行(ffmpeg-static 6.0 编进去的版本没带 Unicode 折行库),中文和日文没有空格,
 * 超宽就直接画到画面外面,**不报错**。所以折行得在交给它之前算好,算就要有真实的字宽。
 *
 * 另一件事是名字。libass 按**字体名**选字,不按文件名。原来各处拿文件名去掉扩展名当字体名:
 * `SourceHanSansCN-Regular.otf` 恰好对得上;`NotoSansCJK-Regular.ttc` 对不上 —— 这个文件里装着
 * 日 / 韩 / 简 / 繁 / 港 十款字体,没有一款叫 `NotoSansCJK-Regular`。在官方镜像里实测,libass 拿这个名字
 * 选到的是 DejaVu Sans(拉丁字母)+ Noto Sans Mono CJK **HK**(汉字按香港字形)。
 *
 * 只读用得到的表(head / hhea / OS/2 / hmtx / cmap / name),不把十几 MB 的字体整个读进来。
 * 任何一步读不懂都返回空 / null,由调用方退回估算 —— 绝不因为字体怪就让出片失败。
 */
import fs from 'fs';

export interface FontFace {
  /** 在字体集合(.ttc)里的序号;单字体文件恒为 0 */
  index: number;
  family: string;
  fullName: string;
  psName: string;
  /** CFF 轮廓(OTF);libass 对它按 PostScript 名匹配,对 TrueType 按全名匹配 */
  isCff: boolean;
  /**
   * libass 的「字号」是**行高**(OS/2 的 winAscent + winDescent),不是字身高。
   * lineRatio = 行高 / 字身高:思源 / Noto CJK 是 1.448,即 FontSize=106 烧出来的汉字只有 73px 宽。
   */
  lineRatio: number;
  /** 基线以上 / 以下的高度(以字身高为 1),与 lineRatio 同口径 */
  ascent: number;
  descent: number;
  /** 字宽(以字身高为 1);字体里没有这个字返回 null */
  advance(codePoint: number): number | null;
}

interface TableRef { offset: number; length: number }

const cache = new Map<string, FontFace[]>();

/** 读出字体文件里的全部字体;读不了返回空数组。按「路径 + 大小 + 修改时间」缓存。 */
export function readFontFaces(file: string | null | undefined): FontFace[] {
  if (!file) return [];
  let fd: number | null = null;
  try {
    const st = fs.statSync(file);
    const key = `${file}|${st.size}|${st.mtimeMs}`;
    const hit = cache.get(key);
    if (hit) return hit;
    fd = fs.openSync(file, 'r');
    const read = (offset: number, length: number): Buffer => {
      if (offset < 0 || length < 0 || offset + length > st.size) throw new Error('font table out of range');
      const buf = Buffer.alloc(length);
      fs.readSync(fd as number, buf, 0, length, offset);
      return buf;
    };
    const faces: FontFace[] = [];
    const head = read(0, 12);
    if (head.toString('latin1', 0, 4) === 'ttcf') {
      const n = Math.min(head.readUInt32BE(8), 64);
      const offs = read(12, n * 4);
      for (let i = 0; i < n; i++) {
        const face = tryParseFace(read, offs.readUInt32BE(i * 4), i);
        if (face) faces.push(face);
      }
    } else {
      const face = tryParseFace(read, 0, 0);
      if (face) faces.push(face);
    }
    cache.set(key, faces);
    return faces;
  } catch {
    return [];
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* 已经读完 */ } }
  }
}

type Read = (offset: number, length: number) => Buffer;

function tryParseFace(read: Read, base: number, index: number): FontFace | null {
  try { return parseFace(read, base, index); } catch { return null; }
}

function parseFace(read: Read, base: number, index: number): FontFace | null {
  const hdr = read(base, 12);
  const isCff = hdr.toString('latin1', 0, 4) === 'OTTO';
  const numTables = hdr.readUInt16BE(4);
  const dir = read(base + 12, numTables * 16);
  const tables = new Map<string, TableRef>();
  for (let i = 0; i < numTables; i++) {
    const o = i * 16;
    tables.set(dir.toString('latin1', o, o + 4), { offset: dir.readUInt32BE(o + 8), length: dir.readUInt32BE(o + 12) });
  }
  const table = (tag: string): Buffer | null => { const t = tables.get(tag); return t ? read(t.offset, t.length) : null; };

  const headT = table('head'); const hhea = table('hhea'); const hmtx = table('hmtx'); const cmap = table('cmap');
  if (!headT || !hhea || !hmtx || !cmap) return null;
  const upm = headT.readUInt16BE(18);
  const nHm = hhea.readUInt16BE(34);
  if (!upm || !nHm) return null;

  // 与 libass 的 set_font_metrics 同口径:先看 OS/2 的 win 值,没有再用 hhea
  let asc = hhea.readInt16BE(4); let desc = -hhea.readInt16BE(6);
  const os2 = table('OS/2');
  if (os2 && os2.length >= 78) {
    const wa = os2.readInt16BE(74); const wd = os2.readInt16BE(76);
    if (wa + wd !== 0) { asc = wa; desc = wd; }
  }
  if (asc + desc <= 0) return null;

  const glyphOf = parseCmap(cmap);
  if (!glyphOf) return null;
  const names = parseNames(table('name'));
  return {
    index, isCff,
    family: names.family, fullName: names.full, psName: names.ps,
    lineRatio: (asc + desc) / upm, ascent: asc / upm, descent: desc / upm,
    advance(cp: number): number | null {
      const g = glyphOf(cp);
      if (!g) return null;
      const k = Math.min(g, nHm - 1) * 4;       // 序号超过 numberOfHMetrics 的字形共用最后一个宽度
      return k + 2 <= hmtx.length ? hmtx.readUInt16BE(k) / upm : null;
    },
  };
}

/** cmap → 「码位 → 字形序号」;只认 format 12(全 Unicode)和 format 4(基本平面),够覆盖市面上的正文字体。 */
function parseCmap(t: Buffer): ((cp: number) => number) | null {
  const n = t.readUInt16BE(2);
  let best: { off: number; fmt: number } | null = null;
  for (let i = 0; i < n; i++) {
    const pid = t.readUInt16BE(4 + i * 8); const eid = t.readUInt16BE(6 + i * 8); const off = t.readUInt32BE(8 + i * 8);
    if (off + 2 > t.length) continue;
    const fmt = t.readUInt16BE(off);
    const unicode = pid === 0 || (pid === 3 && (eid === 1 || eid === 10));
    if (!unicode || (fmt !== 12 && fmt !== 4)) continue;
    if (!best || (fmt === 12 && best.fmt !== 12)) best = { off, fmt };
  }
  if (!best) return null;
  const o = best.off;
  if (best.fmt === 12) {
    const groups = t.readUInt32BE(o + 12); const g0 = o + 16;
    return (cp) => {
      let lo = 0; let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1; const p = g0 + mid * 12;
        if (cp < t.readUInt32BE(p)) hi = mid - 1;
        else if (cp > t.readUInt32BE(p + 4)) lo = mid + 1;
        else return t.readUInt32BE(p + 8) + (cp - t.readUInt32BE(p));
      }
      return 0;
    };
  }
  const segX2 = t.readUInt16BE(o + 6);
  const endO = o + 14; const startO = endO + segX2 + 2; const deltaO = startO + segX2; const rangeO = deltaO + segX2;
  return (cp) => {
    if (cp > 0xffff) return 0;
    for (let i = 0; i < segX2; i += 2) {
      if (cp > t.readUInt16BE(endO + i)) continue;
      const start = t.readUInt16BE(startO + i);
      if (cp < start) return 0;
      const delta = t.readUInt16BE(deltaO + i); const range = t.readUInt16BE(rangeO + i);
      if (!range) return (cp + delta) & 0xffff;
      const p = rangeO + i + range + (cp - start) * 2;
      if (p + 2 > t.length) return 0;
      const g = t.readUInt16BE(p);
      return g ? (g + delta) & 0xffff : 0;
    }
    return 0;
  };
}

/** name 表:取英文名(Windows 平台 0x409 优先,其次任意 Windows 名,最后 Mac 平台)。 */
function parseNames(t: Buffer | null): { family: string; full: string; ps: string } {
  const out = { family: '', full: '', ps: '' };
  if (!t || t.length < 6) return out;
  const count = t.readUInt16BE(2); const strO = t.readUInt16BE(4);
  const rank: Record<string, number> = {};
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    if (r + 12 > t.length) break;
    const pid = t.readUInt16BE(r); const lang = t.readUInt16BE(r + 4); const id = t.readUInt16BE(r + 6);
    const key = id === 1 ? 'family' : id === 4 ? 'full' : id === 6 ? 'ps' : '';
    if (!key || (pid !== 3 && pid !== 1)) continue;
    const score = pid === 3 ? (lang === 0x409 ? 3 : 2) : 1;
    if (score <= (rank[key] || 0)) continue;
    const s = strO + t.readUInt16BE(r + 10); const raw = t.subarray(s, s + t.readUInt16BE(r + 8));
    const text = pid === 3 ? Buffer.from(raw).swap16().toString('utf16le') : raw.toString('latin1');
    if (!text) continue;
    rank[key] = score; out[key as 'family'] = text;
  }
  return out;
}

const REGION: Record<string, RegExp> = { ja: /\bJP\b|CJKjp/i, ko: /\bKR\b|CJKkr/i, zh: /\b(SC|CN)\b|CJKsc/i };

/**
 * 从字体文件里挑一款:集合(.ttc)按语种挑对应地区的字形 —— 同一个汉字,日文版和简体版的写法不一样
 * (「直」「骨」「角」),Noto CJK 合集的第 0 款是日文版,不挑就等于用日文字形排中文。
 * 分不出语种按简体;一款都对不上用第一款。等宽款(Mono)不参与。
 */
export function pickFontFace(file: string | null | undefined, lang?: string | null): FontFace | null {
  const faces = readFontFaces(file).filter((f) => !/\bMono\b/i.test(f.family));
  if (faces.length <= 1) return faces[0] ?? readFontFaces(file)[0] ?? null;
  const want = REGION[lang || 'zh'] || REGION.zh;
  const match = (re: RegExp) => faces.find((f) => re.test(f.family) || re.test(f.psName));
  return match(want) || match(REGION.zh) || faces[0];
}

/** 写进 ASS / force_style 的 FontName。读不出名字时退回文件名(原来的做法)。 */
export function assFontName(face: FontFace | null, file?: string | null): string {
  const byFace = face ? (face.isCff ? face.psName || face.fullName : face.fullName || face.psName) || face.family : '';
  const name = byFace || (file || '').split(/[\\/]/).pop()?.replace(/\.(otf|ttf|ttc|otc)$/i, '') || 'sans-serif';
  return name.replace(/[,:'\\{}\r\n]/g, ' ').trim();   // 这几个字符在 ASS 样式行 / 滤镜串里是分隔符
}
