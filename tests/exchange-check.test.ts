import { it, expect } from 'vitest';
import { buildJianYingDraft, buildJianYingMeta } from '@/lib/jianying-export';
import { buildAAF, writeCfb, buildAafComposition, buildAafXml } from '@/lib/aaf-export';
import { readExchange, readJianying, readWindStream, compareExchange } from '@/lib/exchange-check';
const shots = [
  { name: 'Quiet', durationS: 1, sourceUrl: '/api/serve-file?key=private-demo' },
  { name: 'Rain', durationS: 1, sourceUrl: 'https://media.example.invalid/signed/path.mov?expires=8888' },
];
const content = buildJianYingDraft({
  name: 'private-draft',
  fps: 24,
  clips: shots.map((s, i) => ({ path: '/home/mock/hidden-' + i + '.mp4', durationSec: s.durationS })),
  voiceovers: [{ path: 'C:\\demo\\audio.wav', startSec: 0, durationSec: 1 }],
  subtitles: [{ text: 'private-line', durationSec: 1, startSec: 0 }],
});
const meta = buildJianYingMeta(String(content.name), String(content.id), Number(content.duration));
const aaf = buildAAF(shots, 24, 'Test', [
  { kind: 'vo', startS: 1, durationS: 1, name: 'Voice', sourceUrl: '/api/serve-file?key=private' },
]);
const draft = () => readJianying(JSON.stringify(content), JSON.stringify(meta));
it('compares the two real exporter outputs without embedding names, titles or URLs in the table', () => {
  const jy = draft(),
    audio = readExchange(aaf);
  const r = compareExchange(jy, audio);
  expect(r.clientImport).toEqual({ jianying: 'unverified', avid: 'unverified' });
  expect(r.rows).toHaveLength(7);
  expect(r.warnings).toEqual(['A1 第 1 段起点或时长不同', 'T1 数量不同，跳过该轨逐段比对']);
  expect(r.rows[1]).toMatchObject({
    origin: 'local',
    target: 'jy/V1/0002.mp4',
    startUs: 1000000,
    lengthUs: 1000000,
  });
  expect(jy.localNames.get('jy/A1/0001.wav')).toBe('audio.wav');
  expect(audio.rows.map((r) => r.origin)).toEqual(['asset', 'url', 'asset']);
  expect(JSON.stringify(r)).not.toMatch(
    /hidden|private|demo|audio\.wav|Quiet|Rain|signed|mock|home|expires|http|key=/,
  );
});
it('rejects mismatched meta, unknown material references and noncontiguous picture edits', () => {
  for (const side of [
    { ...meta, draft_id: 'no' },
    { ...meta, draft_name: 'different' },
    { ...meta, tm_duration: 10 },
  ]) {
    expect(() => readJianying(JSON.stringify(content), JSON.stringify(side))).toThrow();
  }
  const copy = JSON.parse(JSON.stringify(content));
  copy.tracks[0].segments[1].target_timerange.start = 0;
  expect(() => readJianying(JSON.stringify(copy), JSON.stringify(meta))).toThrow();
  expect(() =>
    readJianying(
      JSON.stringify({ ...content, materials: { videos: [], audios: [], texts: [] } }),
      JSON.stringify(meta),
    ),
  ).toThrow();
});
it('marks missing references and different edit rates, even if the slot order agrees', () => {
  const a = readExchange(buildAAF([{ name: 'No reference', durationS: 1 }], 30));
  expect(compareExchange(undefined, a).warnings).toEqual(['1 段缺少来源']);
  const both = compareExchange(draft(), a);
  expect(both.warnings).toContain('序列帧率不同');
  expect(both.warnings).toContain('V1 数量不同，跳过该轨逐段比对');
  expect(both.rows.at(-1)?.origin).toBe('missing');
});
it('writes enough FAT entries across the one-sector boundary and round trips long sequences', () => {
  const stream = (sectors: number) =>
    writeCfb([{ name: 'WindComicAAF', data: Buffer.alloc(sectors * 512, 65) }]);
  expect(stream(126).readUInt32LE(44)).toBe(1);
  expect(stream(127).readUInt32LE(44)).toBe(2);
  expect(readWindStream(stream(127))).toHaveLength(127 * 512);
  const many = Array.from({ length: 410 }, (_, i) => shots[i % 2]);
  const bytes = buildAAF(many);
  expect(readWindStream(bytes)).toBe(buildAafXml(buildAafComposition(many)));
  expect(readExchange(bytes).rows).toHaveLength(410);
  expect(() => stream(109 * 127)).toThrow(/按集拆分/);
});
it('rejects incomplete FAT, truncated bytes, unrecognized streams and XML declarations beyond the header', () => {
  const bad = Buffer.from(aaf);
  bad.writeUInt32LE(2, 512 + 2 * 4);
  expect(() => readExchange(bad)).toThrow();
  expect(() => readExchange(aaf.subarray(0, -512))).toThrow();
  const other = writeCfb([{ name: 'SomeOtherStream', data: Buffer.alloc(4096, 65) }]);
  expect(() => readExchange(other)).toThrow();
  const markup = writeCfb([
    { name: 'WindComicAAF', data: Buffer.from('<!DOCTYPE AAF><AAF/>'.padEnd(4096, ' ')) },
  ]);
  expect(() => readExchange(markup)).toThrow();
});
