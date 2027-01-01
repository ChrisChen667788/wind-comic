import { getDbDriver } from '../db-driver';
import { readVideoCost } from '../video-cost-evidence';
import { isTrialProvider, type TrialReceipt } from '../video-trials';

type Row = {
  provider: string;
  submitted_at: string;
  updated_at: string;
  status: string;
  receipt_digest: string;
  shot_number: number;
  cost_evidence: string | null;
};

// Deliberately omit project and account identifiers, free text, provider task IDs and URLs.
export async function trialReceipts(owner: string): Promise<TrialReceipt[]> {
  const records = await getDbDriver().query<Row>(
    `SELECT r.provider,r.submitted_at,r.updated_at,r.status,r.receipt_digest,r.shot_number,r.cost_evidence
   FROM project_video_submissions r JOIN projects p ON p.id=r.project_id
   WHERE p.user_id=? AND r.receipt_digest IS NOT NULL
     AND (r.status='finished' OR (r.status='rejected' AND r.accepted_at IS NOT NULL))
   ORDER BY r.submitted_at DESC,r.id LIMIT 200`,
    [owner],
  );
  const seen = new Set<string>();
  const result: TrialReceipt[] = [];
  for (const row of records) {
    if (!isTrialProvider(row.provider) || !/^[a-f0-9]{64}$/.test(row.receipt_digest)) continue;
    const key = row.provider + '/' + row.receipt_digest;
    if (seen.has(key)) continue;
    const start = Date.parse(row.submitted_at);
    const elapsedMs = Date.parse(row.updated_at) - start;
    const shot = Number(row.shot_number);
    if (!Number.isSafeInteger(elapsedMs) || elapsedMs <= 0 || !Number.isSafeInteger(shot) || shot < 1)
      continue;
    seen.add(key);
    result.push({
      provider: row.provider,
      at: new Date(start).toISOString(),
      shot,
      elapsedMs,
      complete: row.status === 'finished',
      cost: readVideoCost(row.cost_evidence),
    });
  }
  return result;
}
