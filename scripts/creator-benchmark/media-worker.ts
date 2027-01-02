import sharp from 'sharp';
import { trialPackage } from '../../lib/trial-handoff';
import { trials, type Trial } from '../../lib/trial-scenes';
import { phases, type Attempt } from './media-stats';
async function measure() {
  const cache = new Map<string, Uint8Array>();
  const result: Attempt[] = [];
  const keys = Object.keys(trials) as Trial[];
  const round = Number(process.argv[2]);
  sharp.cache(false);
  for (const phase of phases) {
    if (phase === 'hit' && result.at(-1)?.error) {
      result.push({
        phase,
        round,
        try: 1,
        micros: 0,
        completed: 0,
        error: 'not-ready',
        providerCalls: 0,
        providerCents: 0,
      });
      break;
    }
    for (const attempt of [1, 2] as const) {
      const start = phase === 'cold' && attempt === 1 ? 0 : performance.now();
      let completed = 0,
        hits = 0;
      if (phase === 'cold') cache.clear();
      try {
        for (const id of keys) {
          await trialPackage(id, async ({ svg }) => {
            if (phase === 'hit') {
              const bytes = cache.get(svg);
              if (!bytes) throw Error();
              hits++;
              return bytes;
            }
            const bytes = await sharp(Buffer.from(svg)).webp({ quality: 94 }).toBuffer();
            cache.set(svg, bytes);
            return bytes;
          });
          completed++;
        }
        if (completed !== 5 || cache.size !== 15 || hits !== (phase === 'hit' ? 15 : 0)) throw Error();
      } catch {
        completed = Math.min(4, completed);
      }
      const micros = Math.max(1, Math.round((performance.now() - start) * 1000));
      result.push({
        phase,
        round,
        try: attempt,
        micros,
        completed,
        error: completed === 5 ? null : phase === 'hit' ? 'cache' : 'render',
        providerCalls: 0,
        providerCents: 0,
      });
      if (completed === 5) break;
    }
  }
  process.stdout.write(JSON.stringify(result));
}
measure().catch(() => {
  process.exitCode = 2;
});
