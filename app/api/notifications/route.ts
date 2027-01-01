/**
 * v3.0 P0.1 — Notifications API.
 *
 * GET /api/notifications?unread=1&limit=N
 *   → { notifications: NotificationRow[], unreadCount: number }
 *
 * POST /api/notifications  body: { action: 'markRead', id?: string }  (省略 id 仅标记原有协作通知)
 * POST /api/notifications  body: { action: 'markAllRead' }  (含当前可见的任务提醒)
 *   → { updated: N }
 *
 * 鉴权: 都要登录, 按 recipient_user_id 严格隔离.
 */

import { getDbDriver } from '@/lib/db-driver';
import { NextRequest, NextResponse } from 'next/server';
import { jobNotices, readJobNotice, setJobNotice, validNoticeKind } from '@/lib/repos/job-notice-repo';
import { requireUser } from '@/lib/auth-guard';
// v4.2.5: 读 + 写全走 async repo (DbDriver 双驱动), 不再依赖同步 lib/notifications
import {
  listNotifications,
  countUnread as countUnreadAsync,
  markRead,
  markAllRead,
} from '@/lib/repos/notification-repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  // v12.234:此前是 `resolveUserId()` + `if (!userId) 401` —— 而 resolveUserId 虽声明 string|null,
  // 函数体却永远返回 '__no_auth__'(truthy),那句 401 是**永不触发的死检查**。
  // 类型签名说了谎,读代码的人(包括我自己)就以为这里有守卫。改用真守卫。
  // (哨兵在此只会查到空通知列表,不泄露;但死检查会让人误以为已鉴权。)
  const _g = await requireUser(request);
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });
  const userId = _g.userId;

  // v10.5.4 懒 digest:拉通知时顺手检查 —— ≥7 天且本周有创作活动才发周报(fire-and-forget)
  void import('@/lib/weekly-digest').then(({ maybeSendWeeklyDigest }) => maybeSendWeeklyDigest(userId)).catch(() => {});

  const unreadOnly = request.nextUrl.searchParams.get('unread') === '1';
  const limitStr = request.nextUrl.searchParams.get('limit');
  const limit = Math.max(1, Math.min(200, Number.parseInt(limitStr || '30', 10) || 30));

  const notifications = await listNotifications(userId, { unreadOnly, limit });
  const unreadCount = await countUnreadAsync(userId);

  const jobs = await jobNotices(userId, unreadOnly, limit);
  const merged = [...notifications, ...jobs.rows].sort((a,b) =>
    b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)).slice(0, limit);
  return NextResponse.json({
    notifications: merged, unreadCount: unreadCount + jobs.unread, jobNotices: jobs.enabled,
  }, {headers:{'Cache-Control':'private, no-store'}});
}

export async function POST(request: NextRequest) {
  // v12.234:此前是 `resolveUserId()` + `if (!userId) 401` —— 而 resolveUserId 虽声明 string|null,
  // 函数体却永远返回 '__no_auth__'(truthy),那句 401 是**永不触发的死检查**。
  // 类型签名说了谎,读代码的人(包括我自己)就以为这里有守卫。改用真守卫。
  // (哨兵在此只会查到空通知列表,不泄露;但死检查会让人误以为已鉴权。)
  const _g = await requireUser(request);
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });
  const userId = _g.userId;

  const invalid = () => NextResponse.json({ error: 'Invalid notification request' }, { status: 400 });
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    // An empty body was the original inbox-only bulk action. A failed parse
    // must never be treated as an instruction to clear unread items.
    const data = text === '' ? {} : JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return invalid();
    body = data;
  } catch {
    return invalid();
  }

  const action = body.action === undefined ? 'markRead' : body.action;
  if (action === 'jobNotice') {
    if (!validNoticeKind(body.kind) || typeof body.enabled !== 'boolean') {
      return NextResponse.json({ error: 'Invalid preference' }, { status: 400 });
    }
    await setJobNotice(userId, body.kind, body.enabled);
    return NextResponse.json({ ok: true });
  }
  if (action === 'markAllRead') {
    if (Object.keys(body).some((key) => key !== 'action')) return invalid();
    try {
      const updated = await getDbDriver().transaction(async (tx) => {
        const inbox = await markAllRead(userId, tx);
        return inbox + await readJobNotice(userId, undefined, tx);
      });
      return NextResponse.json({ updated });
    } catch {
      return NextResponse.json({ error: 'Could not mark notifications read' }, { status: 503 });
    }
  }
  if (action !== 'markRead') return invalid();
  const id = body.id;
  if (id === undefined) {
    if (Object.keys(body).some((key) => key !== 'action')) return invalid();
    return NextResponse.json({ updated: await markAllRead(userId) });
  }
  if (typeof id !== 'string' || !id.trim()) return invalid();
  if (id.startsWith('job:')) return NextResponse.json({ updated: await readJobNotice(userId,id) });
  const ok = await markRead(id, userId);
  return NextResponse.json({ updated: ok ? 1 : 0 });
}
