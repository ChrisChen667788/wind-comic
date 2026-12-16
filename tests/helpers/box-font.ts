/**
 * 现造一个最小的 TrueType 字体:每个汉字 / 假名都是实心方块,ASCII 是半宽方块。
 *
 * 为什么不用真字体:CI 的 Linux 机器上没有中文字体,真渲染的测试在那里只能跳过 —— 跳过等于没测。
 * 用方块还有一个好处:字落在哪里、有没有被切,数像素就知道,不受字形笔画粗细影响。
 * 行高比例(1.448)取的是思源 / Noto CJK 的真实值。
 */
import fs from 'fs';

const UPM = 1000;
const be16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n & 0xffff); return b; };
const be32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u16s = (...n: number[]) => Buffer.concat(n.map(be16));

/** 一条轮廓、四个点、全部在曲线上;坐标一律用 16 位增量。 */
function box(x0: number, y0: number, x1: number, y1: number): Buffer {
  const g = Buffer.concat([u16s(1, x0, y0, x1, y1), u16s(3), u16s(0), Buffer.from([1, 1, 1, 1]),
    u16s(x0, 0, x1 - x0, 0), u16s(y0, y1 - y0, 0, y0 - y1)]);
  return g.length % 4 ? Buffer.concat([g, Buffer.alloc(4 - (g.length % 4))]) : g;
}

export interface BoxFace {
  family: string; ps: string; full?: string;
  /** 行高 / 字身高 */
  ratio?: number;
  /** hhea 表里写另一个行高比例(不少字体两张表不一致;libass 认 OS/2 的 win 值,即 ratio) */
  hheaRatio?: number;
  /** 只写 format 4 的 cmap(老字体的写法),且只收 ASCII 和「一」到「丐」 */
  cmap4?: boolean;
}

/** 汉字方块左右各留 5% 空白;一个汉字方块的面积(以字身高的平方为 1)。 */
export const BOX_AREA = 0.9 * 0.9;

const GROUPS: Array<[number, number, number]> = [   // [起, 止, 字形]:1 = 方块,2 = 半宽块,3 = 空白
  [0x20, 0x20, 3], [0x21, 0x7e, 2], [0xa0, 0x24f, 2], [0x400, 0x4ff, 2], [0x2010, 0x203a, 2],
  [0x3001, 0x30ff, 1], [0x4e00, 0x9fff, 1], [0xff01, 0xff60, 1],
];

/** format 12 的字形序号在一组内递增,我们要「整段同一个字形」,所以逐字写成单字组。 */
function cmapFormat12(): Buffer {
  const singles: Buffer[] = [];
  for (const [a, b, g] of GROUPS) for (let c = a; c <= b; c++) singles.push(Buffer.concat([be32(c), be32(c), be32(g)]));
  return Buffer.concat([u16s(0, 1, 3, 10), be32(12), u16s(12, 0), be32(16 + singles.length * 12), be32(0), be32(singles.length), ...singles]);
}

/** 四段:空格走 delta,ASCII 和汉字走 glyphIdArray,末段是规定的 0xFFFF。 */
function cmapFormat4(): Buffer {
  const ascii = Array(0x7e - 0x21 + 1).fill(2); const han = Array(0x4e10 - 0x4e00 + 1).fill(1);
  const body = u16s(8, 8, 2, 0, /* end */ 0x20, 0x7e, 0x4e10, 0xffff, 0, /* start */ 0x20, 0x21, 0x4e00, 0xffff,
    /* delta */ 3 - 0x20, 0, 0, 1, /* range:从自己所在位置到数组的字节数 */ 0, 6, 4 + ascii.length * 2, 0, ...ascii, ...han);
  return Buffer.concat([u16s(0, 1, 3, 1), be32(12), u16s(4, body.length + 6, 0), body]);
}

function tablesOf(f: BoxFace): Record<string, Buffer> {
  const desc = 288; const asc = Math.round((f.ratio ?? 1.448) * UPM) - desc;
  const glyphs = [Buffer.alloc(0), box(50, -70, 950, 830), box(40, 0, 460, 700), Buffer.alloc(0)];
  const adv = [1000, 1000, 500, 300];
  let off = 0;
  const loca = Buffer.concat([be32(0), ...glyphs.map((g) => be32((off += g.length)))]);
  const names: Array<[number, string]> = [[1, f.family], [2, 'Regular'], [4, f.full ?? f.family], [6, f.ps]];
  const strs = names.map(([, s]) => Buffer.from(s, 'utf16le').swap16());
  let so = 0;
  const name = Buffer.concat([u16s(0, names.length, 6 + names.length * 12),
    ...names.map(([id], i) => { const r = u16s(3, 1, 0x409, id, strs[i].length, so); so += strs[i].length; return r; }), ...strs]);
  const cmap = f.cmap4 ? cmapFormat4() : cmapFormat12();
  const os2 = Buffer.alloc(96);
  os2.writeUInt16BE(4, 0); os2.writeInt16BE(1000, 2); os2.writeUInt16BE(400, 4); os2.writeUInt16BE(5, 6);
  os2.writeUInt16BE(0x20, 64); os2.writeUInt16BE(0xffff, 66); os2.writeInt16BE(880, 68); os2.writeInt16BE(-120, 70);
  os2.writeUInt16BE(asc, 74); os2.writeUInt16BE(desc, 76);
  const head = Buffer.concat([be32(0x10000), be32(0x10000), be32(0), be32(0x5f0f3cf5), u16s(0, UPM), Buffer.alloc(16), u16s(0, -70, 1000, 830), u16s(0, 8, 2, 1, 0)]);
  const hhea = Buffer.concat([be32(0x10000), u16s(f.hheaRatio ? Math.round(f.hheaRatio * UPM) - desc : asc, -desc, 0, 1000, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length)]);
  const maxp = Buffer.concat([be32(0x10000), u16s(glyphs.length, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)]);
  const post = Buffer.concat([be32(0x30000), be32(0), u16s(-100, 50), Buffer.alloc(20)]);
  return { 'OS/2': os2, cmap, glyf: Buffer.concat(glyphs), head, hhea, hmtx: Buffer.concat(adv.map((a) => u16s(a, 0))), loca, maxp, name, post };
}

/** 一款 → .ttf;多款 → .ttc(字体集合)。 */
export function writeBoxFont(file: string, faces: BoxFace[]): string {
  const ttc = faces.length > 1;
  const all = faces.map(tablesOf);
  const headLen = ttc ? 12 + faces.length * 4 : 0;
  const dirLen = (t: Record<string, Buffer>) => 12 + Object.keys(t).length * 16;
  const dirs: Buffer[] = []; const blobs: Buffer[] = []; const offs: number[] = [];
  let dirPos = headLen;
  let pos = headLen + all.reduce((a, t) => a + dirLen(t), 0);
  for (const t of all) {
    offs.push(dirPos); dirPos += dirLen(t);
    const tags = Object.keys(t).sort();
    const recs = tags.map((tag) => {
      const p = Buffer.concat([t[tag], Buffer.alloc((4 - (t[tag].length % 4)) % 4)]);
      let sum = 0; for (let i = 0; i < p.length; i += 4) sum = (sum + p.readUInt32BE(i)) >>> 0;
      const r = Buffer.concat([Buffer.from(tag.padEnd(4), 'latin1'), be32(sum), be32(pos), be32(t[tag].length)]);
      blobs.push(p); pos += p.length; return r;
    });
    dirs.push(Buffer.concat([be32(0x10000), u16s(tags.length, 128, 3, tags.length * 16 - 128), ...recs]));
  }
  const header = ttc ? Buffer.concat([Buffer.from('ttcf'), be32(0x10000), be32(faces.length), ...offs.map(be32)]) : Buffer.alloc(0);
  fs.writeFileSync(file, Buffer.concat([header, ...dirs, ...blobs]));
  return file;
}
