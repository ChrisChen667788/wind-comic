import { getUserFromRequest } from '@/app/api/auth/lib';
import { findUserById } from '@/lib/repos/user-repo';

/** Shared settings require a current admin session and a still-active database grant. */
export async function operatorAccess(request: Request): Promise<401 | 403 | 200> {
  const actor = getUserFromRequest(request);
  if (!actor?.sub) return 401;
  if (actor.role !== 'admin') return 403;
  return (await findUserById(actor.sub))?.role === 'admin' ? 200 : 403;
}
