// Pure helpers for the Demand page: search, labels and number formats.

import type { DemandFg, DemandMaterial, FgStatus, SfgStatus } from "@/lib/demand";

/** kg for a table cell: "—" for nothing, else Indian grouping, one decimal at most. */
export function fmtKg(v: number | null | undefined): string {
  if (v === null || v === undefined || Math.abs(v) < 0.0005) return "—";
  return `${v.toLocaleString("en-IN", { maximumFractionDigits: 1 })} kg`;
}

/** A cosine score as the page shows it beside a match. */
export function fmtScore(s: number): string {
  return s >= 1 ? "exact" : s.toFixed(2);
}

export const NOT_COSTED: ReadonlySet<FgStatus> = new Set<FgStatus>(["no_kg", "no_bom", "no_rm_lines"]);

export const STATUS_LABEL: Record<FgStatus, string> = {
  ok: "Costed through BOM",
  covered: "Covered by stock",
  rm_direct: "RM sold as is",
  no_kg: "No kg on the SO lines",
  no_bom: "No BOM found",
  no_rm_lines: "BOM has no RM lines",
};

export const SFG_LABEL: Record<SfgStatus, string> = {
  mapped: "",
  no_sfg: "No SFG for this FG",
  not_in_map: "Not in the SFG map",
  map_unavailable: "SFG map not available",
  rm_direct: "",
};

const has = (q: string, ...texts: (string | null | undefined)[]) =>
  texts.some((t) => (t ?? "").toLowerCase().includes(q));

/** Does the FG itself match: its name, SFG, SO numbers or customers (not its RM)? */
function fgOwnMatches(f: DemandFg, q: string): boolean {
  return has(q, f.name, f.company, f.sfg.name)
    || f.so_lines.some((l) => has(q, l.so_no, l.customer));
}

/** Does an FG match the search: its name, SFG, SO numbers, customers or RM? */
export function fgMatches(f: DemandFg, q: string): boolean {
  if (!q) return true;
  return fgOwnMatches(f, q) || f.rm.some((r) => has(q, r.material));
}

/** Does a material match the search: its name, its matches, its POs, or an FG/SO needing it?
 *  An FG counts by its own name, SFG, SO or customer only, never by its other RM, or
 *  searching one RM would list every RM used beside it. */
export function materialMatches(m: DemandMaterial, fgById: Map<number, DemandFg>, q: string): boolean {
  if (!q) return true;
  return materialOwnMatches(m, q) || m.fgs.some((x) => {
    const f = fgById.get(x.fg_id);
    return f ? fgOwnMatches(f, q) : has(q, x.name);
  });
}

/** Does the RM itself match: its name, the Stock Take items it took, or its POs? */
function materialOwnMatches(m: DemandMaterial, q: string): boolean {
  return has(q, m.name) || m.stock.some((s) => has(q, s.name))
    || m.orders.some((o) => has(q, o.po_number, o.sku_name, o.vendor));
}

/** The By material rows for a search: the RMs the text names (by name, Stock Take
 *  item or PO) when there are any; otherwise the RMs of the FGs / SOs it names. */
export function filterMaterials(rows: DemandMaterial[], fgById: Map<number, DemandFg>, q: string): DemandMaterial[] {
  if (!q) return rows;
  const own = rows.filter((m) => materialOwnMatches(m, q));
  return own.length ? own : rows.filter((m) => materialMatches(m, fgById, q));
}

export interface MaterialTotals {
  rows: number;
  toOrderRows: number;
  needed_kg: number;
  in_stock_kg: number;
  on_order_kg: number;
  to_order_kg: number;
}

/** The By material table's total row: each kg column added over the rows shown.
 *  To order adds the rows' own figures, so one RM's spare stock never lowers another's. */
export function materialTotals(rows: DemandMaterial[]): MaterialTotals {
  const sum = (pick: (m: DemandMaterial) => number) =>
    Math.round(rows.reduce((t, m) => t + pick(m), 0) * 1000) / 1000;
  return {
    rows: rows.length,
    toOrderRows: rows.filter((m) => m.to_order_kg > 0).length,
    needed_kg: sum((m) => m.needed_kg),
    in_stock_kg: sum((m) => m.in_stock_kg),
    on_order_kg: sum((m) => m.on_order_kg),
    to_order_kg: sum((m) => m.to_order_kg),
  };
}
