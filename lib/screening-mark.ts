import { createHash } from 'node:crypto';
import sharp from 'sharp';

// A short public label, never an access credential. No project names, member names or storage keys.
export function screeningMark(project: string, draft: string) {
  const digits = (value: string, width: number) =>
    (createHash('sha256').update(value).digest().readUInt32BE(0) % 10 ** width)
      .toString()
      .padStart(width, '0');
  return 'WC-' + digits('project/' + project, 8) + '/' + digits('invite/' + draft, 4);
}

// Draw our fixed glyphs instead of relying on system fonts or interpolating text into filters.
// Each digit is a 5 x 7 bitmap with the most significant bit on the left.
const glyphs: Record<string, number[]> = {
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 2, 4, 8, 31],
  '3': [30, 1, 1, 14, 1, 1, 30],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 16, 30, 1, 1, 30],
  '6': [14, 16, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 1, 14],
  W: [17, 17, 17, 21, 21, 21, 10],
  C: [15, 16, 16, 16, 16, 16, 15],
  Z: [31, 1, 2, 4, 8, 16, 31],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '/': [1, 1, 2, 4, 8, 16, 16],
  ':': [0, 4, 4, 0, 4, 4, 0],
  ' ': [],
};
function line(text: string, x: number, y: number) {
  let path = '';
  for (const [i, letter] of Array.from(text).entries()) {
    glyphs[letter].forEach((row, j) => {
      for (let bit = 0; bit < 5; bit++)
        if (row & (16 >> bit)) path += 'M' + (x + i * 6 + bit) + ' ' + (y + j) + 'h1v1h-1z';
    });
  }
  return path;
}
export async function screeningMarkPng(code: string, expires: string) {
  if (
    !/^WC-[0-9]{8}\/[0-9]{4}$/.test(code) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(expires) ||
    !Number.isFinite(Date.parse(expires))
  )
    throw new Error('Invalid screening watermark');
  const utc = expires.slice(0, 16).replace('T', ' ') + 'Z';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="172" height="36" viewBox="0 0 108 23">' +
    '<rect width="108" height="23" rx="3" fill="#10141b" fill-opacity="0.72"/>' +
    '<path fill="#ffda83" d="' +
    line(code, 3, 3) +
    '"/><path fill="white" d="' +
    line(utc, 3, 13) +
    '"/></svg>';
  return sharp(Buffer.from(svg)).png().toBuffer();
}
