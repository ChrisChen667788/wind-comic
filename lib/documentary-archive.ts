export type ArchiveEntry = {
  shot: number;
  start: number | null;
  end: number | null;
  source: string;
  review: string;
  display: string;
  check: boolean;
};
export type PublicDossier = {
  rows: ArchiveEntry[];
  attention: number;
  date: string;
};
export function timecode(ms: number | null) {
  if (ms === null) return '未定位';
  const part = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return (
    [part(ms / 3600000), part((ms / 60000) % 60), part((ms / 1000) % 60)].join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}
export const archiveNotice =
  '按主稿时长与保存的字幕时间排列，未设时长按 5 秒。剪辑后请与成片逐项对时。仅供复核，不能代替发布授权。';
export const interval = (row: ArchiveEntry) =>
  row.start === null ? '未定位' : timecode(row.start) + ' – ' + timecode(row.end);
