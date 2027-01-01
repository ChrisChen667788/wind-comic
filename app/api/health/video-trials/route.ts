import { requireUser } from '@/lib/auth-guard';
import { trialReceipts } from '@/lib/repos/video-trials-repo';

export async function GET(request: Request) {
  const g = requireUser(request);
  if (!g.ok) return Response.json({}, { status: g.status });
  const receipts = process.env.MOCK_ENGINES === '1' ? [] : await trialReceipts(g.userId);
  return Response.json({ receipts }, { headers: { 'Cache-Control': 'private, no-store' } });
}
