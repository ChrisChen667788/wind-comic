/**
 * /api/stage-models/generate/[id] · v13.36
 * GET    问一次生成进度;做完了就在这次请求里下载、入库。查询不花钱
 * DELETE 清掉一个失败的任务(没入成库的原文件随之不再保留)
 * 只能动自己的任务,别人的当不存在。
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-guard';
import { advanceJob } from '@/lib/stage-model-jobs';
import { dismissJob, getJob } from '@/lib/repos/stage-model-job-repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const notFound = () => NextResponse.json({ error: '没有这个生成任务' }, { status: 404 });

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  const { id } = await params;
  const row = await getJob(id, g.userId);
  if (!row) return notFound();
  return NextResponse.json({ job: await advanceJob(row) });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  return (await dismissJob((await params).id, g.userId)) ? NextResponse.json({ ok: true }) : notFound();
}
