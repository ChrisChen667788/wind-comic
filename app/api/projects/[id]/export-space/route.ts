import path from 'node:path';
import fs from 'node:fs';
import { requireProjectAccess } from '@/lib/auth-guard';
import { getDbDriver } from '@/lib/db-driver';
import { resolveVerifiedServeFilePath } from '@/lib/serve-file-sign';
import { availableForExport, exportEstimate } from '@/lib/export-write';
import { isValidResolution, resolutionPixels } from '@/lib/video-transcode';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectAccess(request, id, 'export');
  if (!access.ok) return Response.json({ error: 'not_allowed' }, { headers, status: access.status });
  const res = new URL(request.url).searchParams.get('resolution');
  if (!isValidResolution(res)) return Response.json({ error: 'resolution' }, { headers, status: 400 });
  try {
    const final = await getDbDriver().get<{ persistent_url: string | null; media_urls: string }>(
      "SELECT persistent_url, media_urls FROM project_assets WHERE project_id = ? AND type IN ('final_video','timeline') ORDER BY updated_at DESC LIMIT 1",
      [id],
    );
    const source = final?.persistent_url || JSON.parse(final?.media_urls || '[]')?.[0];
    const file =
      typeof source === 'string' && source.startsWith('/api/serve-file')
        ? resolveVerifiedServeFilePath(source)
        : null;
    if (!file || !fs.existsSync(file))
      return Response.json({ error: 'no_local_source' }, { headers, status: 409 });
    const budget = await exportEstimate(file, resolutionPixels(res));
    const dir = path.join(process.cwd(), 'data', 'exports');
    const free = await availableForExport(fs.existsSync(dir) ? dir : path.dirname(dir));
    // Capacity of other projects is not part of the response.
    return Response.json(
      {
        budget,
        room: free >= budget.needed,
        withCopies: free >= budget.needed + budget.upload + budget.proxy,
      },
      { headers },
    );
  } catch {
    return Response.json({ error: 'estimate_unavailable' }, { headers, status: 503 });
  }
}
