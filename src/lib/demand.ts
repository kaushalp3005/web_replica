// Demand page data: GET /api/v1/so/demand.
//
// For the SO lines still pending (ordered − invoiced, as on Pending Orders):
// per FG, its FG stock and canonical-SFG stock come off first, the rest goes
// through the active BOM to RM; per RM, needed vs Stock Take Fresh Stock and
// open POs gives what is left to order. Every name match carries its cosine
// score so a wrong one is visible. A tracking read: nothing is raised from it.

import { apiFetch, readApiErrorMessage } from "./auth";

export type SoType = "all" | "customer" | "internal";

export interface StockMatch { name: string; type: string | null; kg: number; score: number }

export interface OpenOrder {
  transaction_no: string;
  po_number: string | null;
  po_date: string | null;
  vendor: string | null;
  sku_name: string;
  open_kg: number;
  score: number;
}

export interface MaterialFg { fg_id: number; name: string; company: string; need_kg: number; direct: boolean }

export interface DemandMaterial {
  key: string;
  name: string;
  needed_kg: number;
  in_stock_kg: number;
  on_order_kg: number;
  to_order_kg: number;
  stock: StockMatch[];
  orders: OpenOrder[];
  fgs: MaterialFg[];
}

export interface DemandSoLine {
  so_line_id: number;
  so_no: string;
  order_date: string | null;
  customer: string | null;
  pending_qty: number;
  units: string | null;
  kg: number | null;
  internal: boolean;
}

export type FgStatus = "ok" | "covered" | "rm_direct" | "no_kg" | "no_bom" | "no_rm_lines";
export type SfgStatus = "mapped" | "no_sfg" | "not_in_map" | "map_unavailable" | "rm_direct";

export interface DemandFg {
  id: number;
  name: string;
  company: string;
  status: FgStatus;
  pending_kg: number;
  no_kg_lines: number;
  so_lines: DemandSoLine[];
  fg_stock: { used_kg: number; items: StockMatch[] };
  sfg: { name: string | null; status: SfgStatus; used_kg: number; items: StockMatch[] };
  to_make_kg: number;
  bom: {
    bom_id: number;
    fg_sku_name: string;
    entity: string | null;
    version: number;
    score: number;
    basis: "kg" | "units";
    fg_uom: number | null;
  } | null;
  rm: { material: string; key: string; qty_per_unit: number; loss_pct: number; uom: string | null; need_kg: number }[];
  issues: string[];
}

export interface DemandResponse {
  as_of: string;
  company: string;
  so_type: SoType;
  threshold: number;
  notes: string[];
  summary: {
    fg_articles: number;
    so_lines: number;
    pending_kg: number;
    fg_stock_used_kg: number;
    sfg_stock_used_kg: number;
    to_make_kg: number;
    not_costed: number;
    not_costed_kg: number;
    materials: number;
    materials_to_order: number;
    /** kg over every RM row; to_order_kg adds the rows' own figures. */
    needed_kg: number;
    in_stock_kg: number;
    on_order_kg: number;
    to_order_kg: number;
    sfg_map: boolean;
  };
  materials: DemandMaterial[];
  fgs: DemandFg[];
}

export async function fetchDemand(company: string, soType: SoType, signal?: AbortSignal): Promise<DemandResponse> {
  const q = new URLSearchParams({ company, so_type: soType });
  const res = await apiFetch(`/api/v1/so/demand?${q}`, { signal });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Demand HTTP ${res.status}`));
  return (await res.json()) as DemandResponse;
}

/** The page as Excel (GET /api/v1/so/demand/export): RM to order with a total
 *  row, RM by FG, and the FG articles left out of the total. Fetched through
 *  apiFetch because the endpoint needs the bearer token. Returns the RM rows. */
export async function downloadDemand(company: string, soType: SoType): Promise<number> {
  const q = new URLSearchParams({ company, so_type: soType });
  const res = await apiFetch(`/api/v1/so/demand/export?${q}`);
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Demand export HTTP ${res.status}`));
  const rows = Number(res.headers.get("X-Total-Rows") ?? 0);
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? "RM to order.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked on the next tick: revoking synchronously can cancel the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return rows;
}
