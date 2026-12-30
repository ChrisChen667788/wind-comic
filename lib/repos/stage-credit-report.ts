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

export type ModelCreditLine = {
  channel: 'api' | 'studio';
  basis: 'reported' | 'estimated' | 'reused';
  amount: number;
};

/** Only jobs with an explicit link to the model count. No record is different from a zero charge. */
export async function modelCreditLines(db: DbExecutor, owner: string, left: string, right: string) {
  const rows = await db.query<Bucket & { model_id: string }>(
    `SELECT j.model_id, e.channel, e.basis, SUM(e.credits) AS credits, COUNT(*) AS uses
       FROM stage_model_credit_events e
       JOIN stage_model_jobs j ON e.job_id = j.id AND e.user_id = j.user_id
      WHERE j.user_id = ? AND j.model_id IN (?, ?)
      GROUP BY j.model_id, e.channel, e.basis
      ORDER BY e.channel, e.basis`,
    [owner, left, right],
  );
  const result = new Map<string, ModelCreditLine[]>();
  for (const {model_id, channel, basis, credits, uses} of rows) {
    if (channel !== 'api' && channel !== 'studio') continue;
    if (basis !== 'reported' && basis !== 'estimated' && basis !== 'reused') continue;
    const amount = Number(basis === 'reused' ? uses : credits);
    if (!Number.isFinite(amount)) continue;
    const lines = result.get(model_id) ?? [];
    lines.push({channel, basis, amount});
    result.set(model_id, lines);
  }
  return result;
}
