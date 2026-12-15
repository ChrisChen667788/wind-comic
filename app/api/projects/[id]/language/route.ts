/**
 * /api/projects/[id]/language —— 项目的剧本语言(issue #2)。
 *
 * GET  → { language, suggestion }
 *        language:项目记着的语种码,没记是 null。
 *        suggestion:没记时按主稿台词给的建议 { language, confident }(台词太少则 null)。
 *          用户确认才保存,不自动写入 —— 用户可以用中文写创意、手动选日文出片,按创意文字补会补错。
 * POST { language } → { ok, language }
 *        只改项目记着的语言:下次生成剧本、出文案时按它来;已有的剧本和成片不会被翻译,
 *        配音逐句看台词本身(对得上项目语言用项目语言,对不上按台词的文字)。要出别的语言的版本,用「出海多语版」。
 *
 * 鉴权与 /api/projects/[id]/format 相同:读要 view,改要 edit。
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireProjectAccess } from '@/lib/auth-guard';
import { getProjectLanguage, setProjectLanguage } from '@/lib/repos/project-repo';
import { listAssetsByType } from '@/lib/repos/asset-repo';
import { pickScriptAsset } from '@/lib/script-asset';
import { matchLanguage } from '@/lib/language-detect';
import { parseStoredLanguage, scriptLines, suggestLanguageFromLines } from '@/lib/project-language';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 主稿里的台词和旁白(建议语言只看这些:观众听到、看到的就是它们)。 */
async function mainScriptLines(projectId: string): Promise<string[]> {
  const rows = await listAssetsByType(projectId, 'script');
  try { return scriptLines(JSON.parse(pickScriptAsset(rows).row?.data || '{}')); } catch { return []; }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await requireProjectAccess(request, id, 'view');
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });

  const language = parseStoredLanguage(await getProjectLanguage(id));
  const suggestion = language ? null : suggestLanguageFromLines(await mainScriptLines(id));
  return NextResponse.json({ language, suggestion });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await requireProjectAccess(request, id, 'edit');
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });

  const body = await request.json().catch(() => ({} as Record<string, unknown>));
  const language = matchLanguage(typeof body?.language === 'string' ? body.language : null);
  if (!language) {
    return NextResponse.json({ message: '请选一种剧本语言(中 / 英 / 日 / 韩 / 西 / 法 / 俄 / 德 / 葡)' }, { status: 400 });
  }
  // 项目已经过了上面的权限检查,写不进去只可能是库里还没有这一列(PostgreSQL 部署升级后没跑迁移)
  const ok = await setProjectLanguage(id, language);
  if (!ok) {
    return NextResponse.json(
      { message: '没保存成:数据库里还没有剧本语言这一列。PostgreSQL 部署请先运行一次 npm run pg:migrate(可重复执行)' },
      { status: 503 },
    );
  }
  return NextResponse.json({ ok: true, language });
}
