import { requireUser } from '@/lib/auth-guard';
import { isEngine, migrationEngines } from '@/lib/video-migration';
import { migrationImpact, setVideoMigration } from '@/lib/repos/video-migration-repo';
import { getVideoProvider } from '@/lib/video-providers/registry';
import { videoChainPrimary } from '@/lib/plugin-chain-router';

const result = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function configured() {
  if (process.env.MOCK_ENGINES === '1') return [];
  await import('@/lib/video-providers/builtins');
  const primary = await videoChainPrimary();
  return Object.keys(migrationEngines).filter((id) => {
    if (id === 'seedance-ark' && !primary) return false;
    try {
      return !!getVideoProvider(id)?.available();
    } catch {
      return false;
    }
  });
}

export async function GET(request: Request) {
  const g = requireUser(request);
  if (!g.ok) return result({}, g.status);
  const from = new URL(request.url).searchParams.get('from');
  if (!isEngine(from)) return result({}, 400);
  if (process.env.MOCK_ENGINES === '1') return result({}, 403);
  return result({
    projects: await migrationImpact(g.userId, from),
    targets: (await configured()).filter((id) => id !== from),
  });
}

export async function PATCH(request: Request) {
  const g = requireUser(request);
  if (!g.ok) return result({}, g.status);
  if (process.env.MOCK_ENGINES === '1') return result({}, 403);
  const data = await request.json().catch(() => null);
  if (
    data?.confirmed !== true ||
    !isEngine(data.from) ||
    typeof data.project !== 'string' ||
    typeof data.revision !== 'string' ||
    (data.to !== null && (!isEngine(data.to) || data.to === data.from))
  )
    return result({}, 400);
  if (data.to !== null && !(await configured()).includes(data.to)) return result({}, 409);
  const done = await setVideoMigration(g.userId, data.project, data.revision, data.from, data.to);
  return done ? result({ ok: true }) : result({}, 409);
}
