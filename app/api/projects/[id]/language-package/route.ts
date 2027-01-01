import { createHash } from 'node:crypto';
import { getUserFromRequest } from '@/app/api/auth/lib';
import { getDbDriver } from '@/lib/db-driver';
import { reviewState } from '@/lib/repos/culture-review';
import { listAssetsByType } from '@/lib/repos/asset-repo';
import { ADDRESS_TERMS_TYPE } from '@/lib/asset-visibility';
import { parseTerms } from '@/lib/address-terms';
import { EditionError } from '@/lib/language-editions';
import type { Delivery } from '@/lib/language-package';
import { SUPPORTED_LANGUAGES } from '@/lib/language-detect';
const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req);
  if (!user) return reply({ message: '请先登录。' }, 401);
  try {
    const { id } = await params;
    const db = getDbDriver();
    const result = await db.transaction(async (tx) => {
      const { page } = await reviewState(tx, id, user.sub, db.dialect === 'postgres' ? ' FOR UPDATE' : '');
      if (!page.owner) throw new EditionError('仅制片人能下载多语交付包。', 403);
      const rows = await listAssetsByType(id, ADDRESS_TERMS_TYPE, tx);
      const editions: Delivery['editions'] = page.entries.map((entry) => {
        if (!Object.hasOwn(SUPPORTED_LANGUAGES, entry.lang) || entry.lang === 'zh')
          throw new EditionError('请核对语种。');
        const base = { lang: entry.lang, edition: entry.id };
        if (!entry.ready)
          return { ...base, review: entry.outdated ? 'outdated' : 'pending', terms: [], dialogue: [] };
        const selected = rows.filter((r) => r.name === entry.lang);
        let entries: unknown = [];
        if (selected.length)
          try {
            entries = JSON.parse(selected[0].data || 'null')?.entries;
          } catch {
            entries = null;
          }
        const terms = parseTerms(entries);
        if (!terms || selected.length > 1) throw new EditionError('请先核对 ' + entry.lang + ' 的称谓表。');
        return {
          ...base,
          review: 'approved',
          terms: terms.map(({ speaker, listener, address, scene }) => ({
            speaker,
            listener,
            address,
            scene,
          })),
          dialogue: entry.lines.filter((l) => l.field === 'dialogue').map((l) => l.target),
        };
      });
      const revision = createHash('sha256')
        .update(JSON.stringify([page.revision, editions]))
        .digest('hex');
      return { revision, editions };
    });
    return reply(result);
  } catch (e) {
    if (e instanceof EditionError) return reply({ message: e.message }, e.status);
    return reply({ message: '暂时无法核对交付清单。' }, 500);
  }
}
