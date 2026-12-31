// Process orders made against a projection: /api/v1/production (server_replica
// app/modules/production/router_projection_orders.py).
//
// SO Creation lists the projections that still have kg to order, next to the
// SOs, and makes a process order against one the way it does against an SO
// (createPlan, with projection_id on the line). Until an SO is linked to that
// order its job cards print no sticker and its Packing card waits; Link SO
// hands the order's kg to SOs of the same article.
//
// Every failure throws ProjectionApiError with the server's code and message.

import { apiFetch } from "./auth";
import { failWith } from "./projections";
import type { BomProcessRoute } from "./fulfillment";

export { ProjectionApiError } from "./projections";

const BASE = "/api/v1/production";
const FORBIDDEN = "You don't have permission to make process orders. Ask an administrator.";

/** A live process order line (plan not cancelled) made against a projection. */
export interface ProjectionOrder {
  projection_id: number;
  plan_line_id: number;
  plan_id: number;
  plan_status: string;
  entity: string | null;
  warehouse: string | null;
  planned_qty_kg: number;
  planned_qty_units: number | null;
  linked_kg: number;
  linked_units: number;
  /** The SOs it has been linked to so far. */
  so_numbers: string[];
  /** Kg still waiting for an SO. */
  unlinked_kg: number;
  unlinked_units: number;
}

/** A projection with kg left to order, or with an order still waiting for an SO. */
export interface ProjectionWithOrders {
  projection_id: number;
  customer_name: string;
  article_name: string;
  quantity_kg: number;
  value_inr: number;
  created_at: string | null;
  ordered_kg: number;
  remaining_kg: number;
  /** The article's all_sku.uom: kg in one pc (null = none in the master). */
  sku_uom_kg: number | null;
  orders: ProjectionOrder[];
}

/** An SO row a projection order can be linked to: same entity and article, open. */
export interface SoCandidate {
  so_fulfillment_id: number;
  so_number: string | null;
  so_date: string | null;
  customer_name: string | null;
  delivery_deadline: string | null;
  pending_qty_kg: number;
  pending_qty_units: number | null;
}

export interface SoCandidates {
  plan_line_id: number;
  projection_id: number;
  projection_customer: string | null;
  entity: string | null;
  article: string | null;
  plan_status: string | null;
  unlinked_kg: number;
  unlinked_units: number;
  /** The projection's customer first, then the earliest delivery date. */
  rows: SoCandidate[];
}

export interface LinkSoResult {
  plan_line_id: number;
  projection_id: number;
  linked: { so_fulfillment_id: number; so_number: string | null; customer_name: string | null;
            qty_kg: number; qty_units: number }[];
  unlinked_kg: number;
  unlinked_units: number;
  /** The linked SOs' customers, now on the order and its job cards. */
  customer_name: string | null;
}

/** The article's active BOM, in the shape an SO row's detail carries. */
export interface ProjectionBom {
  projection_id: number;
  article_name: string;
  bom: {
    bom_id: number | null;
    bom_note: string | null;
    process_routes: BomProcessRoute[];
    lines: unknown[];
    floors: string[];
    pack_size_kg: number | null;
  };
}

export async function listProjectionOrders(signal?: AbortSignal): Promise<ProjectionWithOrders[]> {
  const res = await apiFetch(`${BASE}/projection-orders`, { signal });
  if (!res.ok) await failWith(res, "Couldn't load the projections.", FORBIDDEN);
  return ((await res.json()) as { projections?: ProjectionWithOrders[] }).projections ?? [];
}

export async function fetchProjectionBom(projectionId: number, signal?: AbortSignal): Promise<ProjectionBom> {
  const res = await apiFetch(`${BASE}/projection-orders/${projectionId}/bom`, { signal });
  if (!res.ok) await failWith(res, "Couldn't load the projection's BOM.", FORBIDDEN);
  return (await res.json()) as ProjectionBom;
}

export async function fetchSoCandidates(planLineId: number, signal?: AbortSignal): Promise<SoCandidates> {
  const res = await apiFetch(`${BASE}/plans-v2/lines/${planLineId}/so-candidates`, { signal });
  if (!res.ok) await failWith(res, "Couldn't load the SOs to link.", FORBIDDEN);
  return (await res.json()) as SoCandidates;
}

/** Hand the order's unlinked kg to the ticked SOs, in the order ticked. */
export async function linkSo(planLineId: number, soFulfillmentIds: number[]): Promise<LinkSoResult> {
  const res = await apiFetch(`${BASE}/plans-v2/lines/${planLineId}/link-so`, {
    method: "POST", body: JSON.stringify({ so_fulfillment_ids: soFulfillmentIds }),
  });
  if (!res.ok) await failWith(res, "Couldn't link the SOs.", FORBIDDEN);
  return (await res.json()) as LinkSoResult;
}
