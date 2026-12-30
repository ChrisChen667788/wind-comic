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

type ModelCharge = {channel: 'api'|'studio';basis: 'reported'|'estimated'|'reused'; credits:number};
type LedgerRow = {channel:string|null;basis:string|null;credits:string|number|null};

/** Join a single receipt per job, not per shot. Count placements separately so reuse never multiplies a charge. */
export async function modelCostReview(db:DbExecutor,owner:string,modelId:string,shots:number, referencesVerified = true){
  const rows=await db.query<LedgerRow>(
   `SELECT e.channel,e.basis,e.credits
      FROM stage_model_jobs j
      LEFT JOIN stage_model_credit_events e ON e.job_id=j.id AND e.user_id=j.user_id
     WHERE j.user_id=? AND j.model_id=?
     ORDER BY j.created_at,j.id`,[owner,modelId]);
  const charges=rows.map(({channel,basis,credits}):ModelCharge|null=>{
    if((channel!=='api'&&channel!=='studio')||(basis!=='reported'&&basis!=='estimated'&&basis!=='reused')||
       credits==null||!Number.isFinite(Number(credits))||Number(credits)<0)return null;
    return {channel,basis,credits:Number(credits)};
  });
  const summarize=(channel:'api'|'studio')=>{
    const relevant=charges.filter((v):v is ModelCharge=>v?.channel===channel);
    const paid=relevant.filter(c=>c.basis==='reported');
    const estimates=relevant.filter(c=>c.basis==='estimated');
    const reported=paid.length?paid.reduce((n,c)=>n+c.credits,0):null;
    return {reported,estimated:estimates.length?estimates.reduce((n,c)=>n+c.credits,0):null,
      reused:relevant.filter(c=>c.basis==='reused').length,
      perShot:referencesVerified && shots>0 && reported!==null ? reported/shots : null};
  };
  const recorded=charges.filter(Boolean).length;
  return {jobs:rows.length,recorded,usage:{first:charges[0]??null,shots,api:summarize('api'),studio:summarize('studio')}};
}
