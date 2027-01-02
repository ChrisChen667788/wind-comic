import { isDeepStrictEqual } from 'node:util';
export const phases = ['cold', 'hit'] as const;
export const rounds = 5;
export type Attempt = {
  phase: (typeof phases)[number];
  round: number;
  try: 1 | 2;
  micros: number;
  completed: number;
  error: null | 'worker' | 'render' | 'cache' | 'not-ready';
  providerCalls: 0;
  providerCents: 0;
};
export type Protocol = {
  version: 1;
  station: number;
  script: string;
  machine: string;
  node: string;
  sharp: string;
  rounds: 5;
  projects: 5;
  shots: 15;
};
export type Measurements = { protocol: Protocol; attempts: Attempt[] };

const digest = /^[0-9a-f]{64}$/;
function valid(run: Measurements) {
  const p = run?.protocol;
  if (
    !p ||
    p.version !== 1 ||
    p.rounds !== rounds ||
    p.projects !== 5 ||
    p.shots !== 15 ||
    !Number.isSafeInteger(p.station) ||
    p.station < 1 ||
    p.station > 9999 ||
    ![p.node, p.sharp].every((x) => typeof x === 'string' && /^\d+\.\d+\.\d+$/.test(x)) ||
    ![p.machine, p.script].every((x) => typeof x === 'string' && digest.test(x)) ||
    !Array.isArray(run.attempts) ||
    run.attempts.length > rounds * 4
  )
    throw Error('protocol');
  let i = 0;
  for (let r = 1; r <= rounds; r++) {
    let ready = false;
    for (const phase of phases) {
      for (const attempt of [1, 2]) {
        const row = run.attempts[i++];
        if (
          !row ||
          row.round !== r ||
          row.try !== attempt ||
          row.phase !== phase ||
          row.providerCalls !== 0 ||
          row.providerCents !== 0 ||
          !Number.isSafeInteger(row.micros) ||
          row.micros < 0 ||
          row.micros > 120_000_000 ||
          !Number.isInteger(row.completed) ||
          row.completed < 0 ||
          row.completed > 5
        )
          throw Error('sample');
        if (phase === 'hit' && !ready) {
          if (row.error !== 'not-ready' || row.completed !== 0 || row.micros !== 0) throw Error('cache');
          break;
        }
        if (!row.micros) throw Error('clock');
        if (row.error === null) {
          if (row.completed !== 5) throw Error('incomplete');
          if (phase === 'cold') ready = true;
          break;
        }
        if (
          row.completed >= 5 ||
          !(phase === 'cold' ? ['render', 'worker'] : ['cache']).includes(row.error)
        )
          throw Error('error');
        if (row.error === 'worker') break;
      }
    }
  }
  if (i !== run.attempts.length) throw Error('extra');
}
function stats(run: Measurements, phase: (typeof phases)[number]) {
  const rows = run.attempts.filter((x) => x.phase === phase);
  const elapsed = rows.reduce((sum, x) => sum + x.micros, 0);
  const latency: number[] = [];
  for (let n = 1; n <= rounds; n++) {
    const group = rows.filter((x) => x.round === n);
    if (group.some((x) => x.error === null)) latency.push(group.reduce((sum, x) => sum + x.micros, 0) / 1000);
  }
  latency.sort((a, b) => a - b);
  const count = latency.length;
  const delivered = count * run.protocol.projects;
  return {
    phase,
    delivered,
    successes: count,
    failedRounds: rounds - count,
    failedAttempts: rows.filter((x) => x.error && x.error !== 'not-ready').length,
    unavailable: rows.filter((x) => x.error === 'not-ready').length,
    retries: rows.filter((x) => x.try === 2).length,
    totalMs: elapsed / 1000,
    medianMs: count ? (latency[Math.floor(count / 2)] + latency[Math.floor((count - 1) / 2)]) / 2 : null,
    projectsPerSecond: elapsed ? (delivered * 1e6) / elapsed : null,
    providerCalls: rows.reduce((sum, x) => sum + x.providerCalls, 0),
    providerCents: rows.reduce((sum, x) => sum + x.providerCents, 0),
  };
}
export function mediaSummary(run: Measurements, previous?: Measurements) {
  valid(run);
  if (previous !== undefined) {
    valid(previous);
    if (!isDeepStrictEqual(run.protocol, previous.protocol)) throw Error('mismatch');
  }
  return phases.map((phase) => {
    const a = stats(run, phase),
      b = previous && stats(previous, phase);
    const delta = (x: number | null, y: number | null) => (x === null || y === null ? null : x - y);
    return {
      ...a,
      change: b
        ? {
            failedRounds: a.failedRounds - b.failedRounds,
            retries: a.retries - b.retries,
            medianMs: delta(a.medianMs, b.medianMs),
            projectsPerSecond: delta(a.projectsPerSecond, b.projectsPerSecond),
          }
        : null,
    };
  });
}
export function mediaPage(run: Measurements, previous?: Measurements) {
  const summary = mediaSummary(run, previous);
  const number = (x: number | null) => (x === null ? '无样本' : x.toFixed(2));
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
 <title>五类工程复测</title>
 <style>*{box-sizing:border-box}body{background:#10191c;color:#effafa;font:16px/1.6 system-ui;margin:4vh auto;padding:0 16px;max-width:900px}h1{font-size:clamp(25px,4vw,38px)}article{background:#1d2b2f;border-radius:16px;padding:16px;min-width:0}h2{font-size:19px;margin:0 0 8px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,312px),1fr));gap:16px}strong{color:#9aefdc;font-size:28px}p,dt{color:#bfced0}dl{margin-bottom:0}dl>div{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px;padding:.32em 0;border-top:1px solid #42595e}dd{margin:0;font-variant-numeric:tabular-nums}</style>
 <h1>五类示范工程复测</h1><p>设备 ${run.protocol.station} · 每轮 5 个工程，15 张 WebP 分镜。固定 5 轮。没有调用付费引擎。</p>
 <section>${summary
   .map(
     (
       x,
     ) => `<article><h2>${x.phase === 'cold' ? '冷启动 · 独立进程' : '缓存命中 · 复用分镜'}</h2><strong>${number(x.projectsPerSecond)}</strong> 个工程 / 秒
 <dl>${[
   ['每轮耗时中位数', number(x.medianMs) + ' ms'],
   ['累计耗时', number(x.totalMs) + ' ms'],
   ['完整交付', x.delivered + ' / 25'],
   ['失败批次', x.failedRounds],
   ['失败尝试', x.failedAttempts],
   ['重试', x.retries],
   ['未就绪', x.unavailable],
   ['引擎费用', x.providerCents + ' 分'],
   ...(x.change
     ? [
         ['较基线耗时变化', number(x.change.medianMs) + ' ms'],
         ['每秒工程数变化', number(x.change.projectsPerSecond)],
         ['失败批次变化', x.change.failedRounds],
         ['重试变化', x.change.retries],
       ]
     : []),
 ]
   .map(([name, v]) => '<div><dt>' + name + '</dt><dd>' + v + '</dd></div>')
   .join('')}</dl></article>`,
   )
   .join('')}</section>
 <p>只有完整批次计入吞吐量。失败与重试用时计入总时长。中位数包含成功批次此前的重试开销。样本量不足，不报告高分位。引擎费用不含设备、人工和电费。</p></html>`;
}
