import { requireProjectAccess } from '@/lib/auth-guard';
import { getDbDriver } from '@/lib/db-driver';
import { pickScriptAsset } from '@/lib/script-asset';
import { draftSequence } from '@/lib/partial-rough-cut';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(request, id, 'view');
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
  if (!g.ok) return reply({}, g.status);
  const db = getDbDriver();
  const scripts = await db.query<{ name: string; data: string }>(
    "SELECT name,data FROM project_assets WHERE project_id=? AND type='script' ORDER BY created_at DESC,id DESC",
    [id],
  );
  const script = pickScriptAsset(scripts).row;
  const raw =
    script?.data ??
    (await db.get<{ script_data: string }>('SELECT script_data FROM projects WHERE id=?', [id]))?.script_data;
  let shots;
  try {
    shots = JSON.parse(raw || '{}')?.shots;
  } catch {
    return reply({ slots: [] });
  }
  if (!Array.isArray(shots) || !shots.length) return reply({ slots: [] });
  const clips = await db.query<Parameters<typeof draftSequence>[1][number]>(
    "SELECT id,version,shot_number,data,media_urls,persistent_url,stale,created_at,updated_at FROM project_assets WHERE project_id=? AND type='video'",
    [id],
  );
  return reply({ slots: draftSequence(shots, clips) });
}
