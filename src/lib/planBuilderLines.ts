// How the plan builder (planBuilder.tsx) turns selected cards into process
// orders: which cards share one order, and what each order line links to.
//
// Cards of one article in one warehouse share a process order. A card made
// from a projection (projectionOrdersRules) always gets its own: it keeps its
// own chain until it is linked to an SO, so it never shares a plan with an SO
// line or with another projection.

import type { FulfillmentRow } from "./fulfillment.ts";
import { defaultPcs, isProjectionRow, type ProjectionRow } from "./projectionOrdersRules.ts";

/** The NUL keeps warehouse and article apart in the key (as planBuilder always did). */
export function planGroupKey(row: FulfillmentRow, warehouse: string): string {
  if (isProjectionRow(row)) return `${warehouse}\u0000projection:${row.projection_id}`;
  return `${warehouse}\u0000${(row.fg_sku_name ?? "").trim().toLowerCase()}`;
}

/** An SO line holds its own SO row; a projection line holds none yet and
 *  names its projection (the server takes the kg off it). */
export function lineLinks(row: FulfillmentRow): { linked_so_fulfillment_ids: number[]; projection_id?: number } {
  if (isProjectionRow(row)) return { linked_so_fulfillment_ids: [], projection_id: row.projection_id };
  return { linked_so_fulfillment_ids: [row.fulfillment_id] };
}

// ── Pcs ──────────────────────────────────────────────────────────────────
// A projection has no pcs of its own. Its card's pcs are its kg ÷ the article
// master's uom (all_sku.uom, kg in one pc, which comes with the projection
// list as sku_uom_kg). Only when the master has no uom for the article are
// they kg ÷ the BOM's pack size, which the row gets when the BOM loads
// (pack_size_kg: absent = not loaded yet or the load failed, null = the BOM
// has none). They are worked out from the kg whenever they are needed, so a
// Reset, a cleared cell or a new kg never leaves the order going with pcs = kg.

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/** The pcs a card shows and orders when none are typed, for `kg`: an SO row's
 *  pending pcs; a projection's kg ÷ its article's all_sku uom, else ÷ its
 *  BOM's pack size. null = none known. */
export function defaultCardPcs(row: FulfillmentRow, kg: number): number | null {
  if (isProjectionRow(row)) {
    return defaultPcs(kg, row.sku_uom_kg) ?? defaultPcs(kg, row.pack_size_kg as number | null | undefined);
  }
  const units = num(row.pending_qty_units);
  return units > 0 ? units : null;
}

/** planned_qty_units for a card's line (NOT NULL, > 0): the typed pcs, else
 *  the card's default pcs, else the kg as a whole number. */
export function linePcs(row: FulfillmentRow, typedPcs: number | null | undefined, kg: number): number {
  const pcs = typedPcs != null && typedPcs > 0 ? typedPcs : (defaultCardPcs(row, kg) ?? 0);
  return pcs > 0 ? Math.round(pcs) : Math.max(1, Math.round(kg));
}

/** Projection cards whose order can't be made yet: no pcs typed, no uom in
 *  the article master, and their BOM (so their pack size) hasn't loaded. */
export function pcsNotReady(
  rows: FulfillmentRow[],
  typedPcs: (id: number) => number | null | undefined,
): ProjectionRow[] {
  return rows.filter((r): r is ProjectionRow => {
    if (!isProjectionRow(r) || num(r.sku_uom_kg) > 0 || r.pack_size_kg !== undefined) return false;
    const typed = typedPcs(r.fulfillment_id);
    return !(typed != null && typed > 0);
  });
}

export function pcsNotReadyMessage(rows: ProjectionRow[]): string {
  const first = `Projection ${rows[0].projection_id}: its article has no UOM in the article master ` +
    "and its BOM hasn't loaded, so its pcs can't be worked out. Wait for the BOM, press Refresh " +
    "on its card, or type the pcs.";
  return rows.length > 1 ? `${first} (+${rows.length - 1} more)` : first;
}

/** `m` with entry `id` replaced by fn(entry), or `m` itself when `id` is gone:
 *  a BOM load that finishes after its card was unticked or reset changes nothing. */
export function updateIfPresent<K, V>(m: Map<K, V>, id: K, fn: (prev: V) => V): Map<K, V> {
  const prev = m.get(id);
  if (prev === undefined) return m;
  const next = new Map(m);
  next.set(id, fn(prev));
  return next;
}
