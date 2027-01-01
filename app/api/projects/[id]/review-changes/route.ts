import { createHash } from 'node:crypto';
import { requireProjectAccess } from '@/lib/auth-guard';
import { changeRoles, changeStates } from '@/lib/review-changes';
import { listReviewChanges, ChangeLimit } from '@/lib/repos/review-changes';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (message: string, status: number) => Response.json({ message }, { headers, status });

function cell(value: unknown) {
  const s = String(value ?? '');
  const guarded = /^\s*[=+@-]/u.test(s.normalize('NFKC')) ? "'" + s : s;
  return '"' + guarded.replace(/"/g, '""') + '"';
}
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'export');
  if (!access.ok) return fail(access.message, access.status);
  const q = new URL(req.url).searchParams;
  const shot = q.get('shot') || '',
    stage = q.get('stage') || '',
    role = q.get('role') || '',
    extra = q.get('comments') || '0';
  if (
    (shot && !/^[1-9]\d{0,8}$/.test(shot)) ||
    (stage && !Object.hasOwn(changeStates, stage)) ||
    (role && !Object.hasOwn(changeRoles, role)) ||
    !['0', '1'].includes(extra) ||
    (stage === 'discussion' && extra !== '1')
  )
    return fail('请核对镜号、状态和岗位。', 400);
  try {
    const all = await listReviewChanges(id, extra === '1');
    const selected = all.filter(
      (r) =>
        (!shot || r.shot === Number(shot)) && (!role || r.role === role) && (!stage || r.stage === stage),
    );
    const summary = [
      shot ? '第 ' + shot + ' 镜' : '全部镜头',
      changeStates[stage as keyof typeof changeStates] || '全部状态',
      changeRoles[role as keyof typeof changeRoles] || '全部岗位',
      extra === '1' ? '含普通评论' : '仅逐帧批注',
    ].join(' · ');
    const revision = createHash('sha256')
      .update(JSON.stringify([id, summary, all.length, selected]))
      .digest('hex');
    const current = await requireProjectAccess(req, id, 'export');
    if (!current.ok) return fail(current.message, current.status);
    if (!q.has('csv'))
      return Response.json(
        { summary, total: all.length, matched: selected.length, preview: selected.slice(0, 60), revision },
        { headers },
      );
    if (q.get('csv') !== revision) return fail('清单有变化，请刷新并核对后再导出。', 409);
    if (!selected.length) return fail('没有符合条件的项目。', 409);
    const csv = [
      [
        '镜头',
        '时码',
        '源帧',
        '版本',
        '来源',
        '状态',
        '责任岗位',
        '修改要求',
        '退回原因',
        '筛选条件',
        '命中',
        '总数',
      ],
      ...selected.map((r) => [
        r.shot,
        r.time,
        r.frame,
        r.version,
        r.source,
        changeStates[r.stage],
        changeRoles[r.role],
        r.request,
        r.reason,
        summary,
        selected.length,
        all.length,
      ]),
    ]
      .map((line) => line.map(cell).join(','))
      .join('\r\n');
    return new Response('\ufeff' + csv + '\r\n', {
      headers: {
        ...headers,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="review-changes.csv"',
      },
    });
  } catch (e) {
    if (e instanceof ChangeLimit)
      return fail('清单超过 5000 条，请先关闭已完成的批注或取消包含普通评论。', 413);
    return fail('无法读取完整清单，请核对批注后重试。', 422);
  }
}
