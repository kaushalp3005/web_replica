// How the plan builder (planBuilder.tsx) turns selected cards into process
// orders: which cards share one order, and what each order line links to.
//
// Cards of one article in one warehouse share a process order. A card made
// from a projection (projectionOrdersRules) always gets its own: it keeps its
// own chain until it is linked to an SO, so it never shares a plan with an SO
// line or with another projection.

import type { FulfillmentRow } from "./fulfillment.ts";
import { isProjectionRow } from "./projectionOrdersRules.ts";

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
