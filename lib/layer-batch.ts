import { factLine, type FactSheet } from './product-facts';
import { screens, type Aspect } from './subtitle-mask';
import type { BrandSelection } from './brand-kits';
export const layerRoles = ['price', 'caption'] as const;
export type LayerRole = (typeof layerRoles)[number];
export type LayerChoice = { kind: LayerRole; from: string; to: string };
export type LayerSheet = FactSheet & { kitId: string; kitRevision: number };
export type EditScope = { formats: Aspect[]; changes: LayerChoice[] };
export function proposeLayers(kit: BrandSelection, sheet: LayerSheet, plan: EditScope) {
  if (
    !sheet.editable ||
    sheet.kitId !== kit.id ||
    sheet.kitRevision !== kit.revision ||
    !plan.formats.length ||
    new Set(plan.formats).size !== plan.formats.length ||
    plan.formats.some((a) => !Object.hasOwn(screens, a)) ||
    !plan.changes.length ||
    new Set(plan.changes.map((v) => v.kind)).size !== plan.changes.length
  )
    return null;
  const layers: { kind: LayerRole; before: string; after: string; approvedAt: string }[] = [];
  let scope: string | undefined;
  for (const { kind, from, to } of plan.changes) {
    if (!layerRoles.includes(kind) || from === to || !to) return null;
    const option = (id: string) =>
      sheet.rows.find(
        (v) =>
          v.id === id &&
          v.kind === kind &&
          v.kitRevision === kit.revision &&
          v.status === 'approved' &&
          v.approvedAt,
      );
    const next = option(to),
      old = option(from);
    if (
      !next ||
      (scope !== undefined && scope !== next.scope) ||
      (from && (!old || old.scope !== next.scope || old.text === next.text))
    )
      return null;
    scope = next.scope;
    layers.push({
      kind,
      before: old ? factLine(old) : '',
      after: factLine(next),
      approvedAt: next.approvedAt!,
    });
  }
  return plan.formats.flatMap((aspect) =>
    layers.map((l) => ({ ...l, aspect, file: aspect.replace(':', 'x') + '-' + l.kind + '.png' })),
  );
}
