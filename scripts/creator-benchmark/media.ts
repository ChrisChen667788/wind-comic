import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { cpus, release, totalmem } from 'node:os';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import {
  mediaPage,
  mediaSummary,
  rounds,
  type Protocol,
  type Attempt,
  type Measurements,
} from './media-stats';
const req = createRequire(import.meta.url);
function conditions(station: number): Protocol {
  const script = createHash('sha256');
  for (const file of [
    'scripts/creator-benchmark/media.ts',
    'scripts/creator-benchmark/media-worker.ts',
    'scripts/creator-benchmark/media-stats.ts',
    'lib/trial-art.ts',
    'lib/trial-scenes.ts',
    'lib/trial-handoff.ts',
    'lib/handoff-check.ts',
    'lib/handoff-format.ts',
  ]) {
    script.update(file).update('\0').update(readFileSync(file)).update('\0');
  }
  const cpu = cpus();
  const machine = createHash('sha256')
    .update(
      JSON.stringify([process.platform, release(), process.arch, cpu.length, cpu[0]?.model, totalmem()]),
    )
    .digest('hex');
  return {
    version: 1,
    station,
    machine,
    script: script.digest('hex'),
    rounds,
    projects: 5,
    shots: 15,
    node: process.versions.node,
    sharp: req('sharp').versions.sharp,
  };
}
function main() {
  const { values: v } = parseArgs({
    options: {
      station: { type: 'string' },
      out: { type: 'string' },
      html: { type: 'string' },
      against: { type: 'string' },
    },
  });
  if (
    !v.station ||
    !/^[1-9]\d{0,3}$/.test(v.station) ||
    !v.out?.endsWith('.json') ||
    existsSync(v.out) ||
    (v.html !== undefined && (!v.html.endsWith('.html') || existsSync(v.html)))
  )
    throw Error();
  const protocol = conditions(Number(v.station));
  let prior: Measurements | undefined;
  if (v.against !== undefined) {
    if (!statSync(v.against).isFile() || statSync(v.against).size > 131072) throw Error();
    const old = JSON.parse(readFileSync(v.against, 'utf8'));
    if (!isDeepStrictEqual(old?.protocol, protocol)) throw Error();
    mediaSummary(old);
    prior = old;
  }
  const attempts: Attempt[] = [];
  for (let round = 1; round <= rounds; round++) {
    const start = performance.now();
    try {
      const raw = execFileSync(
        process.execPath,
        ['--import', req.resolve('tsx'), 'scripts/creator-benchmark/media-worker.ts', String(round)],
        {
          env: {
            PATH: process.env.PATH,
            LANG: 'C',
            TZ: 'UTC',
            VIPS_CONCURRENCY: '1',
            UV_THREADPOOL_SIZE: '1',
          },
          encoding: 'utf8',
          timeout: 60000,
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 16384,
        },
      );
      attempts.push(...JSON.parse(raw));
    } catch {
      attempts.push({
        phase: 'cold',
        round,
        try: 1,
        micros: Math.max(1, Math.round((performance.now() - start) * 1000)),
        completed: 0,
        error: 'worker',
        providerCalls: 0,
        providerCents: 0,
      });
      attempts.push({
        phase: 'hit',
        round,
        try: 1,
        micros: 0,
        completed: 0,
        error: 'not-ready',
        providerCalls: 0,
        providerCents: 0,
      });
    }
  }
  const run = { protocol, attempts };
  const summary = mediaSummary(run, prior);
  writeFileSync(v.out, JSON.stringify({ ...run, summary }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (v.html) writeFileSync(v.html, mediaPage(run, prior), { flag: 'wx', mode: 0o600 });
  for (const row of summary) console.log(row.phase, row.delivered, row.failedAttempts, row.retries);
  if (attempts.some((v) => v.error)) process.exitCode = 1;
}
try {
  main();
} catch {
  console.error('复测未完成。请检查工作目录、设备编号、输入的基线与输出文件。');
  process.exitCode = 2;
}
