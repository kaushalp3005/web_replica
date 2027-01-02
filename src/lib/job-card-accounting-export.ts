// The rows of the job card list's Excel export: each job card's Accounting
// Summary (the Accounting tab's TOTAL) with its FG article in front.
//
// One row per material with a figure (taken, returned or off-grade, summed over
// the job card's batches, in the material's own unit), then one per additive.
// The job card's own figures (FG output, loss, the percentages, the balance)
// sit on its first row only, as the screen spans them down the side, so a sum
// of a column in Excel counts each job card once. A job card with no batch has
// nothing to account for and gives no row.
//
// Worked out with lib/job-card-accounting, the code the Accounting tab runs.

import {
  additiveTotals, computeArticles, computeBatchSummary, materialTotals, rollUpSummaries,
  type AccountingBatch, type AccountingDetail,
} from "./job-card-accounting.ts";
import { toleranceFraction } from "./job-card-balance.ts";

export const ACCOUNTING_EXPORT_HEADERS = [
  "FG Article", "Job Card", "Material", "RM Taken", "FG Output", "Process Loss", "Balance Material",
  "Off-grade Total", "Additives", "Process Loss %", "Off-grade %", "Total Loss %", "Is Balanced",
  "Balance Difference", "Balance Difference %",
] as const;

/** A quantity in its material's own unit (a pouch in pcs, an RM in kg). */
export type ExportQty = { value: number; uom: string };

export type AccountingExportRow = {
  fgArticle: string;
  jobCard: string;
  /** "Name (RM)", "Name (PM)", "Name (Additive)", or "—" when the job card
   *  has no material figure. */
  material: string;
  rmTaken: ExportQty | null;
  fgOutputKg: number | null;
  processLossKg: number | null;
  balanceMaterial: ExportQty | null;
  offgradeTotal: ExportQty | null;
  additivesKg: number | null;
  /** Percentages in %-units (0.94 = 0.94 %). */
  processLossPct: number | null;
  offgradePct: number | null;
  totalLossPct: number | null;
  isBalanced: string | null;
  balanceDiffKg: number | null;
  balanceDiffPct: number | null;
};

/** What the export reads of a job card list row. */
export type ExportCard = { job_card_id: number; job_card_number?: string | null; fg_sku_name?: string | null };

const r3 = (n: number) => Math.round(n * 1000) / 1000 || 0;
const r4 = (n: number | null) => (n == null ? null : Math.round(n * 10000) / 10000 || 0);

export function accountingExportRows(
  card: ExportCard,
  detail: AccountingDetail,
  batches: readonly AccountingBatch[],
): AccountingExportRow[] {
  if (batches.length === 0) return [];
  const articles = computeArticles(detail);
  const perBatch = batches.map((batch) => ({ batch, summary: computeBatchSummary(batch, detail, articles) }));
  const tolFrac = toleranceFraction(detail.accounting?.allowed_balance_tolerance_pct);
  const total = rollUpSummaries(perBatch, tolFrac, tolFrac * 100);

  const blank = {
    fgArticle: card.fg_sku_name ?? "",
    jobCard: card.job_card_number || String(card.job_card_id),
    rmTaken: null, fgOutputKg: null, processLossKg: null, balanceMaterial: null, offgradeTotal: null,
    additivesKg: null, processLossPct: null, offgradePct: null, totalLossPct: null, isBalanced: null,
    balanceDiffKg: null, balanceDiffPct: null,
  };
  const rows: AccountingExportRow[] = [];
  for (const m of materialTotals(detail, batches, articles)) {
    if (!(m.consumed > 0 || m.balance > 0 || m.offgrade > 0)) continue;
    rows.push({
      ...blank,
      material: `${m.name} (${m.itemType})`,
      rmTaken: { value: r3(m.consumed), uom: m.uom },
      balanceMaterial: { value: r3(m.balance), uom: m.uom },
      offgradeTotal: { value: r3(m.offgrade), uom: m.uom },
    });
  }
  for (const a of additiveTotals(detail, batches)) {
    rows.push({ ...blank, material: `${a.name} (Additive)`, additivesKg: r3(a.qtyKg) });
  }
  if (rows.length === 0) rows.push({ ...blank, material: "—" });

  rows[0] = {
    ...rows[0],
    fgOutputKg: r3(total.fgOutKg),
    processLossKg: r3(total.lossKg),
    processLossPct: r4(total.processLossPct),
    offgradePct: r4(total.offgradePct),
    totalLossPct: r4(total.totalLossPct),
    isBalanced: total.isBalanced == null ? "—" : total.isBalanced ? "✓ Balanced" : "⚠ Mismatch",
    balanceDiffKg: total.balanceDiff == null ? null : r3(total.balanceDiff),
    balanceDiffPct: r4(total.balanceDiffPct),
  };
  return rows;
}

// ── The worksheet ───────────────────────────────────────────────────────────
// Styled like the project's other browser exports (debtors-collection/_export.ts):
// dark header with gold text, striped rows, a filter on every column. Every
// cell gets its own style object (the writer adds the number format to it).
// Quantities are numbers with the unit in the number format, percentages are
// fractions shown as 0.00 %, so the columns sum and sort in Excel.

type Style = Record<string, unknown>;
const HEAD: Style = {
  fill: { fgColor: { rgb: "1A1A25" } },
  font: { bold: true, color: { rgb: "C8AA6E" }, sz: 11 },
  alignment: { horizontal: "center", vertical: "center", wrapText: true },
  border: { bottom: { style: "thin", color: { rgb: "3A3A4A" } } },
};
const BODY: Style = { font: { sz: 10 }, alignment: { vertical: "top" } };
const ZEBRA: Style = { ...BODY, fill: { fgColor: { rgb: "F2F2F2" } } };

type Kind = "text" | "qty" | "kg" | "pct";
const KINDS: readonly Kind[] = ["text", "text", "text", "qty", "kg", "kg", "qty", "qty", "kg", "pct", "pct", "pct", "text", "kg", "pct"];

const unitFormat = (uom: string) => `#,##0.00 "${uom.replace(/"/g, "")}"`;

function cell(value: string | number | ExportQty | null, kind: Kind, base: Style) {
  const s = { ...base };
  if (value == null || value === "") return { v: "", t: "s", s };
  if (kind === "qty" && typeof value === "object") return { v: value.value, t: "n", z: unitFormat(value.uom || "kg"), s };
  if (kind === "kg" && typeof value === "number") return { v: value, t: "n", z: unitFormat("kg"), s };
  if (kind === "pct" && typeof value === "number") return { v: value / 100, t: "n", z: "0.00%", s };
  return { v: String(value), t: "s", s };
}

/** The sheet's cells, header first, in ACCOUNTING_EXPORT_HEADERS order. */
export function accountingSheetCells(rows: readonly AccountingExportRow[]): Record<string, unknown>[][] {
  const data = [ACCOUNTING_EXPORT_HEADERS.map((h) => ({ v: h, t: "s", s: { ...HEAD } }) as Record<string, unknown>)];
  rows.forEach((r, i) => {
    const base = i % 2 === 1 ? ZEBRA : BODY;
    const values = [
      r.fgArticle, r.jobCard, r.material, r.rmTaken, r.fgOutputKg, r.processLossKg, r.balanceMaterial,
      r.offgradeTotal, r.additivesKg, r.processLossPct, r.offgradePct, r.totalLossPct, r.isBalanced,
      r.balanceDiffKg, r.balanceDiffPct,
    ];
    data.push(values.map((v, c) => cell(v, KINDS[c], base)));
  });
  return data;
}

/** The parts of xlsx-js-style's `utils` the sheet needs (passed in, so this
 *  module stays loadable without the library). */
export type SheetUtils = {
  aoa_to_sheet(data: unknown[][]): unknown;
  encode_range(range: { s: { r: number; c: number }; e: { r: number; c: number } }): string;
};

/** The "Accounting Summary" worksheet: cells, column widths, a filter on the header. */
export function accountingWorksheet(utils: SheetUtils, rows: readonly AccountingExportRow[]): Record<string, unknown> {
  const data = accountingSheetCells(rows);
  const ws = utils.aoa_to_sheet(data) as Record<string, unknown>;
  ws["!cols"] = ACCOUNTING_EXPORT_HEADERS.map((h, i) => {
    const longest = Math.max(h.length, ...data.slice(1).map((r) => String(r[i]?.v ?? "").length));
    return { wch: Math.min(Math.max(longest + 4, 10), i < 3 ? 48 : 18) };
  });
  ws["!autofilter"] = {
    ref: utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: ACCOUNTING_EXPORT_HEADERS.length - 1 } }),
  };
  return ws;
}
