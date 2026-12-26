import { createInterface } from 'node:readline';
import { probeMediaLink } from '../lib/media-probe';

async function main() {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let line = 0;
  for await (const raw of input) {
    line++;
    if (!raw.trim()) continue;
    const status = await probeMediaLink(raw.trim());
    console.log(JSON.stringify({ line, status }));
    if (status !== 'ok') process.exitCode = 1;
  }
}
main().catch(() => { console.error('媒体检查未完成'); process.exitCode = 2; });
