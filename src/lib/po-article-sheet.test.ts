// node src/lib/po-article-sheet.test.ts
// Material In's Direct (all columns) export: its second sheet, "Article Totals" —
// one row per article from GET /api/v1/po/article-totals, then a total row.
import * as XLSXNS from "xlsx-js-style";
import { ARTICLE_SHEET_NAME, appendArticleTotalsSheet, type PoArticleTotal } from "./po-article-sheet.ts";

// xlsx-js-style is CommonJS: node may put its API on the default export.
const XLSX = ((XLSXNS as unknown as { default?: typeof XLSXNS }).default ?? XLSXNS) as typeof XLSXNS;

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const ARTICLES: PoArticleTotal[] = [
  { article: "Almonds", uom: "Kgs", po_count: 2, ordered_weight: 20, received_weight: 19, pending_weight: 6,
    ordered_count: 10, received_count: null, received_boxes: 2 },
  { article: "Figs Dried", uom: null, po_count: 1, ordered_weight: 8.1234, received_weight: 0, pending_weight: 8.1234,
    ordered_count: null, received_count: null, received_boxes: 0 },
  { article: "Pumpkin Seed", uom: "Kgs", po_count: 2, ordered_weight: 80, received_weight: 50, pending_weight: 30,
    ordered_count: 80, received_count: 20, received_boxes: 2 },
];

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["PO sheet"]]), "Purchase Orders");
appendArticleTotalsSheet(wb, ARTICLES, 4); // 4 POs: one has two of these articles
// Through the file format, as the download is.
const back = XLSX.read(XLSX.write(wb, { bookType: "xlsx", type: "array" }), { type: "array" });

check("sheets: the POs, then the article totals", back.SheetNames, ["Purchase Orders", "Article Totals"]);
check("sheet name constant", ARTICLE_SHEET_NAME, "Article Totals");
const rows = XLSX.utils.sheet_to_json(back.Sheets["Article Totals"], { header: 1, defval: "" }) as unknown[][];
check("header", rows[0], ["Article", "UOM", "POs", "PO Wt (kg)", "Recv Wt (kg)", "Still to receive (kg)",
  "PO Cnt", "Recv Cnt", "Boxes"]);
check("an article row, blanks where nothing is known", rows[1], ["Almonds", "Kgs", 2, 20, 19, 6, 10, "", 2]);
check("weights to 3 decimals", rows[2], ["Figs Dried", "", 1, 8.123, 0, 8.123, "", "", 0]);
check("articles keep the server's order", rows.slice(1, 4).map((r) => r[0]), ["Almonds", "Figs Dried", "Pumpkin Seed"]);
check("a blank row, then the totals", [rows[4].every((v) => v === ""), rows[5]],
  [true, ["Total (3 articles)", "", 4, 108.123, 69, 44.123, 90, 20, 4]]);
const ws = back.Sheets["Article Totals"] as Record<string, unknown>;
check("the filter covers the articles, not the total", ws["!autofilter"] ?? null, { ref: "A1:I4" });

// No articles (the filters chose POs without lines): the sheet says so.
const wb2 = XLSX.utils.book_new();
appendArticleTotalsSheet(wb2, [], 0);
const empty = XLSX.utils.sheet_to_json(wb2.Sheets["Article Totals"], { header: 1, defval: "" }) as unknown[][];
check("no articles: one line saying so, no total", [empty.length, empty[1][0]], [2, "No article lines on these POs."]);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("po-article-sheet: all checks passed");
