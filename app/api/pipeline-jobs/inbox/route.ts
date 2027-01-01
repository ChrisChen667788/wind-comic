import { requireUser } from '@/lib/auth-guard';
import { validInboxChange } from '@/lib/job-inbox';
import { listInbox, saveInbox } from '@/lib/repos/job-inbox-repo';

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(request: Request) {
  const auth = requireUser(request);
  if (!auth.ok) return reply({}, auth.status);
  const offset = Number(new URL(request.url).searchParams.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return reply({}, 400);
  return reply(await listInbox(auth.userId, offset));
}

export async function PATCH(request: Request) {
  const auth = requireUser(request);
  if (!auth.ok) return reply({}, auth.status);
  const body = await request.json().catch(() => null);
  if (!validInboxChange(body)) return reply({}, 400);
  return (await saveInbox(auth.userId, body)) ? reply({ ok: true }) : reply({}, 409);
}
