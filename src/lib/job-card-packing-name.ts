// Packing stage: name the material by the article being packed, not the SFG.
//
// A packing (FG) card in a chain runs on the SFG its process stage made — the
// card stores it as input_code ("SFG-PUMPKINSEE", or a bulk name) and the BOM may
// carry it as an SFG line. On the floor that material IS the article being
// packed, so wherever the packing card would show the SFG's name — the Stage
// Chain row, "Carried in from previous stage", the SFG stock picker, the boxes
// scanned in on Boxes printing — it shows the card's own article instead
// (decided 30 Nov 2026). Process (SFG/WIP-making) cards keep their SFG names.
//
// Display only: what is stored, matched and looked up (scan rows, the Accounting
// scanned column's article match, the SFG inventory lookup) keeps the SFG name.

export type PackingCard = {
  fg_sku_name: string | null;
  output_kind: string | null;
  input_code?: string | null;
  bom_lines?: readonly { material_sku_name: string | null | undefined; item_type: string | null | undefined }[];
};

const fold = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** A card that makes finished goods (not an SFG/WIP producer). */
export function isPackingStage(output_kind: string | null | undefined): boolean {
  const k = (output_kind ?? "").trim().toUpperCase();
  return k !== "SFG" && k !== "WIP";
}

/** The SFG names this card runs on: its chain input and its SFG/WIP BOM lines. */
export function sfgNamesOf(card: PackingCard): Set<string> {
  const names = new Set<string>();
  if (fold(card.input_code)) names.add(fold(card.input_code));
  for (const l of card.bom_lines ?? []) {
    const t = (l.item_type ?? "").trim().toUpperCase();
    if ((t === "SFG" || t === "WIP") && fold(l.material_sku_name)) names.add(fold(l.material_sku_name));
  }
  return names;
}

/**
 * Returns a function that maps a material name as stored to the name shown on
 * this card: one of its SFG names becomes the article on a packing card; any
 * other name (RM, PM, another article) is returned as it is. On a process card,
 * or a card with no article, everything is returned as it is.
 */
export function packingDisplayName(card: PackingCard): (name: string | null | undefined) => string | null {
  const article = (card.fg_sku_name ?? "").trim();
  if (!article || !isPackingStage(card.output_kind)) return (n) => n ?? null;
  const sfg = sfgNamesOf(card);
  return (n) => (n != null && sfg.has(fold(n)) ? article : n ?? null);
}
