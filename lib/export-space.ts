const MiB = 1024 * 1024;
export const safetyBytes = 128 * MiB;
export type ExportBudget = {
  upload: number;
  proxy: number;
  temporary: number;
  output: number;
  needed: number;
  durationKnown: boolean;
};
export function estimateExport(
  inputBytes: number,
  duration: number | undefined,
  pixels: number,
): ExportBudget {
  if (!Number.isSafeInteger(inputBytes) || inputBytes < 0 || !Number.isFinite(pixels) || pixels <= 0)
    throw Error('无效的媒体规格');
  const durationKnown = typeof duration === 'number' && Number.isFinite(duration) && duration > 0;
  const seconds = durationKnown ? duration! : 0;
  const bytesPerSecond = pixels > 1920 * 1080 ? 6000000 : pixels > 1280 * 720 ? 1800000 : 1000000;
  const output = Math.ceil(
    Math.max(
      8 * MiB,
      seconds * bytesPerSecond,
      durationKnown ? 0 : inputBytes * (pixels > 1920 * 1080 ? 4 : 2),
    ),
  );
  const proxy = durationKnown ? Math.ceil(seconds * 250000) : Math.ceil(inputBytes / 4);
  const temporary = Math.ceil(output * 0.2) + 8 * MiB;
  const needed = output + temporary + safetyBytes;
  if (!Number.isSafeInteger(needed)) throw Error('媒体规格超出预算范围');
  return { upload: inputBytes, proxy, temporary, output, needed, durationKnown };
}
export function diskSize(n: number) {
  if (!n) return '0 B';
  if (n < MiB) return '< 1 MiB';
  return n < 1024 * MiB ? Math.ceil(n / MiB) + ' MiB' : (n / (1024 * MiB)).toFixed(2) + ' GiB';
}
