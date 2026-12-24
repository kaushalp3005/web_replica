// Which selected article cards should reload their BOM when the operator hits
// Sync on the SO Creation page. A card loads its BOM once (when first opened)
// and keeps it, so a BOM saved or changed afterwards never shows on that card.
// Only cards that already show a BOM need reloading: one still fetching is
// getting the current BOM now, and one never opened loads it fresh when opened.

type CardBomState = { stepsLoaded?: boolean; stepsLoading?: boolean };

export function cardsToReloadBom(
  selectedIds: Set<number>,
  cardCfg: Map<number, CardBomState>,
): number[] {
  const ids: number[] = [];
  for (const id of selectedIds) {
    const c = cardCfg.get(id);
    if (c?.stepsLoaded && !c.stepsLoading) ids.push(id);
  }
  return ids;
}
