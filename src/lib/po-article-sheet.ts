// Material In's Direct (all columns) export, second sheet "Article Totals": one
// row per article over the exported POs (GET /api/v1/po/article-totals, the
// server's po_query.article_totals_sql), then a total row. No "@/" imports, so
// a node test loads this file directly; lib/po.ts uses it in buildPoXlsx.

import * as XLSXNS from "xlsx-js-style";

// xlsx-js-style is CommonJS: under node its API may sit on the default export.
const XLSX = ((XLSXNS as unknown as { default?: typeof XLSXNS }).default ?? XLSXNS) as typeof XLSXNS;

/** One article over the POs (schemas/po_api.py PoArticleTotal). */
export interface PoArticleTotal {
  article: string;
  uom?: string | null;
  po_count: number;
  ordered_weight?: number | null;   // PO Wt
  received_weight: number;          // Recv Wt: the boxes in
  pending_weight: number;           // each line's PO Wt less its boxes, never below 0
  ordered_count?: number | null;    // PO Cnt
  received_count?: number | null;   // Recv Cnt: box counts typed in; null when none was
  received_boxes: number;
}

export interface PoArticleTotalsResponse {
  total_pos: number;
  articles: PoArticleTotal[];
}

export const ARTICLE_SHEET_NAME = "Article Totals";

type XlsxStyle = Record<string, unknown>;

/** The export's look (the Electron client's): dark-navy / gold header, zebra rows. */
export const PO_XLSX_STYLES: { header: XlsxStyle; cell: XlsxStyle; altRow: XlsxStyle; total: XlsxStyle } = (() => {
  const cell: XlsxStyle = { alignment: { horizontal: "center", vertical: "center" }, font: { sz: 10 } };
  return {
    header: {
      fill: { fgColor: { rgb: "1A1A25" } },
      font: { bold: true, color: { rgb: "C8AA6E" }, sz: 11 },
      alignment: { horizontal: "center", vertical: "center" },
      border: { bottom: { style: "thin", color: { rgb: "3A3A4A" } } },
    },
    cell,
    altRow: { ...cell, fill: { fgColor: { rgb: "F2F2F2" } } },
    total: { ...cell, font: { sz: 10, bold: true }, border: { top: { style: "thin", color: { rgb: "3A3A4A" } } } },
  };
})();

const HEADER = ["Article", "UOM", "POs", "PO Wt (kg)", "Recv Wt (kg)", "Still to receive (kg)", "PO Cnt", "Recv Cnt", "Boxes"];

const kg = (v: number | null | undefined) => (v == null ? "" : Math.round(v * 1000) / 1000);
const cnt = (v: number | null | undefined) => (v == null ? "" : v);

/** Adds the "Article Totals" sheet to `wb`. `totalPos` is the number of POs the
 *  articles come from (a PO with two articles counts once in the total). */
export function appendArticleTotalsSheet(wb: XLSXNS.WorkBook, articles: PoArticleTotal[], totalPos: number): void {
  const S = PO_XLSX_STYLES;
  // An explicit type: a styled cell without one is written as text, so Excel
  // would not add its numbers up.
  const cells = (values: (string | number)[], s: XlsxStyle) =>
    values.map((v) => ({ v, t: typeof v === "number" ? "n" : "s", s }));
  const rows: { v: string | number; t: string; s: XlsxStyle }[][] = [cells(HEADER, S.header)];
  articles.forEach((a, i) => {
    rows.push(cells([a.article, a.uom ?? "", a.po_count, kg(a.ordered_weight), kg(a.received_weight),
      kg(a.pending_weight), cnt(a.ordered_count), cnt(a.received_count), a.received_boxes], i % 2 ? S.altRow : S.cell));
  });
  if (articles.length === 0) {
    rows.push(cells(["No article lines on these POs."], S.cell));
  } else {
    const sum = (pick: (a: PoArticleTotal) => number | null | undefined) =>
      articles.reduce((t, a) => t + (pick(a) ?? 0), 0);
    const anyCount = (pick: (a: PoArticleTotal) => number | null | undefined) => articles.some((a) => pick(a) != null);
    rows.push(cells(HEADER.map(() => ""), S.cell));
    rows.push(cells([
      `Total (${articles.length} article${articles.length === 1 ? "" : "s"})`, "", totalPos,
      kg(sum((a) => a.ordered_weight)), kg(sum((a) => a.received_weight)), kg(sum((a) => a.pending_weight)),
      anyCount((a) => a.ordered_count) ? kg(sum((a) => a.ordered_count)) : "",
      anyCount((a) => a.received_count) ? sum((a) => a.received_count) : "",
      sum((a) => a.received_boxes),
    ], S.total));
  }

  const ws = XLSX.utils.aoa_to_sheet(rows as unknown as unknown[][]);
  const wsAny = ws as Record<string, unknown>;
  wsAny["!cols"] = HEADER.map((h, c) => ({
    wch: Math.min(Math.max(h.length, ...rows.map((r) => String(r[c]?.v ?? "").length)) + 4, c === 0 ? 60 : 24),
  }));
  wsAny["!freeze"] = { xSplit: 0, ySplit: 1 };
  if (articles.length > 0) {
    // The filter (and a sort from it) covers the articles only, not the total row.
    wsAny["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: articles.length, c: HEADER.length - 1 } }) };
  }
  XLSX.utils.book_append_sheet(wb, ws, ARTICLE_SHEET_NAME);
}
