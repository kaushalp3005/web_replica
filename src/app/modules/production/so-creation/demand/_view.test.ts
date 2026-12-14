// node "src/app/modules/production/so-creation/demand/_view.test.ts"
import { filterMaterials, fgMatches, fmtKg, fmtScore, materialMatches, materialTotals } from "./_view.ts";
import type { DemandFg, DemandMaterial } from "@/lib/demand";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

check("nothing is a dash", fmtKg(0), "—");
check("null is a dash", fmtKg(null), "—");
check("kg in Indian grouping", fmtKg(123456.78), "1,23,456.8 kg");
check("a whole number keeps no decimal", fmtKg(40), "40 kg");
check("a perfect match reads exact", fmtScore(1), "exact");
check("a score shows two places", fmtScore(0.9123), "0.91");

const fg: DemandFg = {
  id: 0, name: "Cashew Roasted Salted 200g", company: "CFPL", status: "ok", pending_kg: 100, no_kg_lines: 0,
  so_lines: [{ so_line_id: 1, so_no: "CF-SO/26-27/7", order_date: "2026-12-01", customer: "Acme Retail",
    pending_qty: 500, units: "Units", kg: 100, internal: false }],
  fg_stock: { used_kg: 0, items: [] },
  sfg: { name: "Cashew RS Bulk", status: "mapped", used_kg: 0, items: [] },
  to_make_kg: 100, bom: null,
  rm: [{ material: "Cashew W320", key: "cashew w 320", qty_per_unit: 1, loss_pct: 0, uom: "kg", need_kg: 100 }],
  issues: [],
};
check("an FG matches its SO number", fgMatches(fg, "cf-so/26-27/7"), true);
check("an FG matches its customer", fgMatches(fg, "acme"), true);
check("an FG matches its SFG", fgMatches(fg, "rs bulk"), true);
check("an FG does not match other text", fgMatches(fg, "almond"), false);
check("an empty search matches", fgMatches(fg, ""), true);

const mat: DemandMaterial = {
  key: "cashew w 320", name: "Cashew W320", needed_kg: 100, in_stock_kg: 30, on_order_kg: 0, to_order_kg: 70,
  stock: [{ name: "KAJU W320 LOOSE", type: "RM", kg: 30, score: 0.9 }],
  orders: [{ transaction_no: "TR-1", po_number: "CF/PO/2026-27/00100", po_date: "2026-12-02", vendor: "Nut Traders",
    sku_name: "Cashew W320", open_kg: 0, score: 1 }],
  fgs: [{ fg_id: 0, name: fg.name, company: "CFPL", need_kg: 100, direct: false }],
};
const byId = new Map([[0, fg]]);
check("a material matches its name", materialMatches(mat, byId, "w320"), true);
check("a material matches a Stock Take name it took", materialMatches(mat, byId, "kaju"), true);
check("a material matches its PO number", materialMatches(mat, byId, "00100"), true);
check("a material matches an SO of an FG needing it", materialMatches(mat, byId, "acme"), true);
check("a material does not match other text", materialMatches(mat, byId, "raisin"), false);
check("a material matches the name of an FG needing it", materialMatches(mat, byId, "roasted salted"), true);
// The FG also needs pumpkin seed: searching it must not bring up every other RM of that FG.
const mixFg: DemandFg = { ...fg, rm: [...fg.rm,
  { material: "Pumpkin Seed 12%", key: "pumpkin seed 12", qty_per_unit: 0.1, loss_pct: 0, uom: "kg", need_kg: 10 }] };
check("a material does not match through another RM of its FG",
  materialMatches(mat, new Map([[0, mixFg]]), "pumpkin"), false);
check("the FG itself still matches its RM", fgMatches(mixFg, "pumpkin"), true);
// "almond": the almond RM rows, not every RM of an FG whose name says almond.
const almondFg: DemandFg = { ...fg, id: 1, name: "Almond Cashew Mix 200g", so_lines: [] };
const inMix = [{ fg_id: 1, name: almondFg.name, company: "CFPL", need_kg: 50, direct: false }];
const almond: DemandMaterial = { ...mat, key: "almond 27 30", name: "Almond 27/30", stock: [], orders: [], fgs: inMix };
const cashewInMix: DemandMaterial = { ...mat, fgs: inMix };
const byId2 = new Map([[0, fg], [1, almondFg]]);
const names = (rows: DemandMaterial[]) => rows.map((m) => m.name);
check("RM names that match hide RMs found only through an FG name",
  names(filterMaterials([almond, cashewInMix], byId2, "almond")), ["Almond 27/30"]);
check("with no RM name matching, an FG name finds its RMs",
  names(filterMaterials([almond, cashewInMix], byId2, "cashew mix")), ["Almond 27/30", "Cashew W320"]);
check("an SO number finds the RMs of its FGs",
  names(filterMaterials([mat, almond], byId2, "cf-so/26-27/7")), ["Cashew W320"]);
check("an empty search keeps every row", filterMaterials([mat, almond], byId2, "").length, 2);

const short = { ...mat, key: "b", needed_kg: 80, in_stock_kg: 0, on_order_kg: 30, to_order_kg: 50 };
const spare = { ...mat, key: "c", needed_kg: 20, in_stock_kg: 50, on_order_kg: 0, to_order_kg: 0 };
check("totals add each column of the rows shown", materialTotals([short, spare]),
  { rows: 2, toOrderRows: 1, needed_kg: 100, in_stock_kg: 50, on_order_kg: 30, to_order_kg: 50 });
check("totals of no rows are zero", materialTotals([]),
  { rows: 0, toOrderRows: 0, needed_kg: 0, in_stock_kg: 0, on_order_kg: 0, to_order_kg: 0 });
check("totals do not drift on decimals", materialTotals([{ ...short, to_order_kg: 0.1 }, { ...short, to_order_kg: 0.2 }]).to_order_kg, 0.3);

if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log("demand view: all checks passed");
