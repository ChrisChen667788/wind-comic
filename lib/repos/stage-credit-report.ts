import type { DbExecutor } from '../db-driver';

type Totals = { reported: number; estimated: number; reused: number };
export type StageCreditReport = { api: Totals; studio: Totals };
type Bucket = { channel: string; basis: string; credits: number | string; uses: number | string };

/** One settlement per job. Group at the database so no task identifiers are sent to the browser. */
export async function stageCreditSummary(db: DbExecutor, start: string, end: string, owner: string | null) {
  const rows = await db.query<Bucket>(
    `SELECT channel, basis, SUM(credits) AS credits, COUNT(*) AS uses
       FROM stage_model_credit_events
      WHERE created_at >= ? AND created_at <= ?${owner ? ' AND user_id = ?' : ''}
      GROUP BY channel, basis`,
    owner ? [start,end,owner] : [start,end],
  );
  if (!rows.length) return undefined;
  const result: StageCreditReport = {
    api: {reported:0,estimated:0,reused:0},
    studio: {reported:0,estimated:0,reused:0},
  };
  for (const {channel,basis,credits,uses} of rows) {
    if (channel !== 'api' && channel !== 'studio') continue;
    if (basis === 'reused') result[channel].reused = Number(uses);
    if (basis === 'estimated' || basis === 'reported') result[channel][basis] = Number(credits);
  }
  return result;
}
