// Pure rules for process orders made against a projection (SO Creation).
//
// A projection with kg left to order is shown beside the SOs as a row the plan
// builder can take, keyed by the projection id made negative so it never meets
// an SO row's id. Link SO later hands the order's kg to real SOs; previewLink
// shows what each ticked SO would take, with the arithmetic of the server's
// split_link (server_replica app/modules/production/services/projection_orders.py),
// which is what decides when the link is saved.

import type { FulfillmentRow } from "./fulfillment.ts";

/** Below one 0.001 step, as the server's _STEP. */
const STEP = 0.0005;

/** A builder row made from a projection: fulfillment_id is -projection_id.
 *  sku_uom_kg is the article master's uom (all_sku.uom, kg in one pc; null =
 *  none), which gives the card its pcs. pack_size_kg is set when its BOM loads
 *  (null = the BOM has none) and is used only when there is no uom. */
export type ProjectionRow = FulfillmentRow & {
  projection_id: number;
  sku_uom_kg?: number | null;
  pack_size_kg?: number | null;
};

/** What toProjectionRow reads of a listed projection. */
export interface ProjectionSource {
  projection_id: number;
  customer_name: string;
  article_name: string;
  remaining_kg: number;
  /** all_sku.uom of the article: kg in one pc (null = none in the master). */
  sku_uom_kg?: number | null;
}

/** A ticked SO row (projectionOrders' SoCandidate fits); amounts may come as text. */
export interface LinkTick {
  so_fulfillment_id: number;
  pending_qty_kg: number | string | null;
  /** null = the row has no pcs limit. */
  pending_qty_units: number | string | null;
}

export interface LinkPart {
  so_fulfillment_id: number;
  qty_kg: number;
  qty_units: number;
}

export interface LinkPreview {
  /** What each ticked SO takes, in the order ticked. */
  parts: LinkPart[];
  /** Kg still on the projection after the link. */
  unlinkedKgAfter: number;
  /** Ticked SOs that would take nothing (none pending, or the kg ran out first). */
  emptyIds: number[];
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN;
  return Number.isFinite(n) ? n : 0;
}

export function projectionRowId(projectionId: number): number {
  return -projectionId;
}

export function isProjectionRow(row: FulfillmentRow | null | undefined): row is ProjectionRow {
  return !!row && typeof row.projection_id === "number" && row.fulfillment_id < 0;
}

/** The builder row for a projection. It has no entity: a projection has
 *  none, so it can be ticked whatever the page's filter says, and Create asks
 *  CFPL or CDPL for its process order (resolvePlanEntities). */
export function toProjectionRow(p: ProjectionSource): ProjectionRow {
  return {
    fulfillment_id: projectionRowId(p.projection_id),
    so_number: `Projection ${p.projection_id}`,
    fg_sku_name: p.article_name,
    customer_name: p.customer_name,
    entity: "",
    pending_qty_kg: p.remaining_kg,
    pending_qty_units: null,
    delivery_deadline: null,
    projection_id: p.projection_id,
    sku_uom_kg: p.sku_uom_kg ?? null,
  };
}

/** Ticking (or unticking) a projection on SO Creation. A ticked projection's
 *  BOM is loaded straight away, not only when its card is expanded: its pcs
 *  are kg ÷ the article master's uom, and when the master has none, kg ÷ the
 *  BOM's pack size, so Create refuses such a card until its BOM has loaded
 *  (planBuilderLines.pcsNotReady). */
export function toggleProjection(
  pb: {
    selectRow: (row: ProjectionRow) => void;
    ensureStepsLoaded: (id: number) => unknown;
    deselect: (id: number) => void;
  },
  p: ProjectionSource,
  checked: boolean,
): void {
  const id = projectionRowId(p.projection_id);
  if (!checked) { pb.deselect(id); return; }
  pb.selectRow(toProjectionRow(p));
  void pb.ensureStepsLoaded(id);
}

export type Entity = "cfpl" | "cdpl";

function asEntity(v: unknown): Entity | null {
  const e = typeof v === "string" ? v.trim().toLowerCase() : "";
  return e === "cfpl" || e === "cdpl" ? e : null;
}

/** Which company the process orders of a Create go in. SO cards: their rows'
 *  entity, all one (else refused), or the page's filter when the rows carry
 *  none (else refused, as before). Projection cards: the company picked for
 *  each at Create (`picks`, keyed by card id); `ask` lists the projection
 *  cards with no valid pick yet, so the page asks. A process order must be
 *  in CFPL or CDPL from the start: its job cards, WIP and stock are booked
 *  under it, and Link SO then offers that company's SOs. */
export function resolvePlanEntities(
  rows: FulfillmentRow[],
  filterEntity: string,
  picks: ReadonlyMap<number, string> | undefined,
): { error: string } | { soEntity: string; ask: ProjectionRow[] } {
  const soRows = rows.filter((r) => !isProjectionRow(r));
  const soEntities = new Set(soRows.map((r) => (r.entity || "").toLowerCase()).filter(Boolean));
  if (soEntities.size > 1) {
    return { error: "Selected articles span CFPL and CDPL — create a separate process order per entity." };
  }
  const soEntity = soEntities.size === 1 ? [...soEntities][0] : (filterEntity || "").toLowerCase();
  if (soRows.length > 0 && !soEntity) {
    return { error: "Pick an entity (CFPL or CDPL) before creating a process order." };
  }
  const ask = rows.filter((r): r is ProjectionRow =>
    isProjectionRow(r) && asEntity(picks?.get(r.fulfillment_id)) === null);
  return { soEntity, ask };
}

/** The entity one process order goes in: a projection card's pick, else the
 *  SO cards' entity (resolvePlanEntities' soEntity). */
export function groupEntity(
  first: FulfillmentRow,
  soEntity: string,
  picks: ReadonlyMap<number, string> | undefined,
): string {
  if (isProjectionRow(first)) return asEntity(picks?.get(first.fulfillment_id)) ?? "";
  return soEntity;
}

/** Pcs for `kg` at `packSizeKg` kg in one pc (the article master's uom or the
 *  BOM's pack size), or null when that is missing or 0. */
export function defaultPcs(kg: number, packSizeKg: number | null | undefined): number | null {
  const pack = num(packSizeKg);
  return pack > 0 ? Math.round(num(kg) / pack) : null;
}

/** split_link: kg fills each ticked SO up to its pending kg in turn; pcs go
 *  with the kg in proportion, capped at the SO's pending pcs (none = no cap),
 *  and the part that takes the last of the kg takes the pcs left. */
export function previewLink(
  unlinkedKg: number | string | null,
  unlinkedUnits: number | string | null,
  ticked: LinkTick[],
): LinkPreview {
  const totalKg = r3(Math.max(0, num(unlinkedKg)));
  const totalU = r3(Math.max(0, num(unlinkedUnits)));
  let leftKg = totalKg, leftU = totalU;
  const parts: LinkPart[] = [];
  const emptyIds: number[] = [];
  for (const t of ticked) {
    if (leftKg < STEP) { emptyIds.push(t.so_fulfillment_id); continue; }
    const k = r3(Math.min(leftKg, Math.max(0, num(t.pending_qty_kg))));
    if (k < STEP) { emptyIds.push(t.so_fulfillment_id); continue; }
    const last = r3(leftKg - k) < STEP;
    let u = last ? leftU : r3((totalU * k) / totalKg);
    u = Math.min(u, leftU);
    if (t.pending_qty_units != null) u = Math.min(u, Math.max(0, r3(num(t.pending_qty_units))));
    u = r3(Math.max(0, u));
    parts.push({ so_fulfillment_id: t.so_fulfillment_id, qty_kg: k, qty_units: u });
    leftKg = r3(leftKg - k);
    leftU = r3(leftU - u);
  }
  return { parts, unlinkedKgAfter: leftKg, emptyIds };
}
