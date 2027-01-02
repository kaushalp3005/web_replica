// Exercises lib/job-card-accounting-export: the rows of the job card list's
// Excel export, worked out with the Accounting tab's own code.
//
//     node src/lib/job-card-accounting-export.test.ts

import { ACCOUNTING_EXPORT_HEADERS, accountingExportRows, accountingSheetCells } from "./job-card-accounting-export.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
const r2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);

check("the columns: FG article first, then the Accounting Summary's", ACCOUNTING_EXPORT_HEADERS, [
  "FG Article", "Job Card", "Material", "RM Taken", "FG Output", "Process Loss", "Balance Material",
  "Off-grade Total", "Additives", "Process Loss %", "Off-grade %", "Total Loss %", "Is Balanced",
  "Balance Difference", "Balance Difference %",
]);

const card = { job_card_id: 5001, job_card_number: "JC-5001", fg_sku_name: "Sunflower Seeds Roasted 200g" };
const sunflower = { bom_line_id: 11, material_sku_name: "Sunflower Seeds Roasted", item_type: "RM", uom: "kg" };
const pouch = { bom_line_id: 12, material_sku_name: "Pouch 200g", item_type: "PM", uom: "pcs" };

// The screenshot's job card: 1111 kg taken, 1100 kg FG, 10.36 kg loss, 0.64 kg off-grade.
const detail = {
  bom_lines: [sunflower, pouch],
  consumption_lines: [
    { bom_line_id: 11, material_sku_name: "Sunflower Seeds Roasted", actual_consumed_qty: 1111, batch_id: 1 },
    { bom_line_id: 12, material_sku_name: "Pouch 200g", actual_consumed_qty: 5520, batch_id: 1 },
  ],
  balance_materials: [],
  byproducts: [{ category: "tukda", qty_kg: 0.64, material_name: "Sunflower Seeds Roasted", bom_line_id: 11, batch_id: 1 }],
  additives: [],
  accounting: { allowed_balance_tolerance_pct: 0.0001 },
};
const batch1 = { batch_id: 1, input_qty_kg: 1111, fg_actual_kg: 1100, process_loss_kg: 10.36, is_balanced: true, balance_difference_qty: 0 };

const rows = accountingExportRows(card, detail, [batch1]);
check("one row per material with figures", rows.map((r) => r.material),
      ["Sunflower Seeds Roasted (RM)", "Pouch 200g (PM)"]);
const first = rows[0];
check("FG article and job card on every row", rows.map((r) => [r.fgArticle, r.jobCard]),
      [["Sunflower Seeds Roasted 200g", "JC-5001"], ["Sunflower Seeds Roasted 200g", "JC-5001"]]);
check("the material's own figures", [first.rmTaken, first.balanceMaterial, first.offgradeTotal],
      [{ value: 1111, uom: "kg" }, { value: 0, uom: "kg" }, { value: 0.64, uom: "kg" }]);
check("the job card's figures, as the screenshot",
      [first.fgOutputKg, first.processLossKg, r2(first.processLossPct), r2(first.offgradePct), r2(first.totalLossPct),
       first.isBalanced, first.balanceDiffKg, first.balanceDiffPct],
      [1100, 10.36, 0.94, 0.06, 1, "✓ Balanced", 0, 0]);
check("a PM row reads in its own unit", rows[1].rmTaken, { value: 5520, uom: "pcs" });
check("the job card's figures are on its first row only (the screen spans them)",
      [rows[1].fgOutputKg, rows[1].processLossKg, rows[1].isBalanced, rows[1].balanceDiffKg], [null, null, null, null]);

// Two batches: each material's figures add up; the job card's are the roll-up.
const detail2 = {
  ...detail,
  consumption_lines: [
    { bom_line_id: 11, material_sku_name: "Sunflower Seeds Roasted", actual_consumed_qty: 600, batch_id: 1 },
    { bom_line_id: 11, material_sku_name: "Sunflower Seeds Roasted", actual_consumed_qty: 400, batch_id: 2 },
  ],
  byproducts: [],
  balance_materials: [{ bom_line_id: 11, material_name: "Sunflower Seeds Roasted", balance_type: "returned", qty_kg: 5, batch_id: 2 }],
};
const rows2 = accountingExportRows(card, detail2, [
  { batch_id: 1, input_qty_kg: 600, fg_actual_kg: 590, process_loss_kg: 10 },
  { batch_id: 2, input_qty_kg: 400, fg_actual_kg: 390, process_loss_kg: 5 },
]);
check("two batches add up per material", [rows2[0].rmTaken, rows2[0].balanceMaterial],
      [{ value: 1000, uom: "kg" }, { value: 5, uom: "kg" }]);
check("two batches roll up for the job card", [rows2[0].fgOutputKg, rows2[0].processLossKg, rows2[0].balanceDiffKg],
      [980, 15, 0]);

// Additives get rows of their own, in the Additives column.
const rows3 = accountingExportRows(card, { ...detail, additives: [{ sku_name: "Salt", qty_kg: 2.5, batch_id: 1 }] }, [batch1]);
check("an additive row", rows3.map((r) => [r.material, r.additivesKg, r.rmTaken]).at(-1), ["Salt (Additive)", 2.5, null]);
check("a job card figure left off a later row is an empty cell",
      (() => {
        const fg = accountingSheetCells(rows3).slice(1).map((r) => r[ACCOUNTING_EXPORT_HEADERS.indexOf("FG Output")].v);
        return [fg[0], fg.length > 1 && fg.slice(1).every((v) => v === "")];
      })(), [1100, true]);

// A job card with batches but no material figure still gives its figures.
const rows4 = accountingExportRows(card, { ...detail, consumption_lines: [], byproducts: [] }, [batch1]);
check("no material figure: one row with the job card's figures", rows4.map((r) => [r.material, r.fgOutputKg]),
      [["—", 1100]]);

check("a job card with no batch gives no row", accountingExportRows(card, detail, []).length, 0);
check("no job card number: its id", accountingExportRows({ ...card, job_card_number: null }, detail, [batch1])[0].jobCard,
      "5001");
check("a mismatch says so",
      accountingExportRows(card, detail, [{ ...batch1, process_loss_kg: 20, is_balanced: false, balance_difference_qty: -9.64 }])[0].isBalanced,
      "⚠ Mismatch");

// The sheet's cells: numbers with the unit in the format, percentages as fractions.
const cells = accountingSheetCells(rows);
const at = (row: number, header: string) => cells[row][ACCOUNTING_EXPORT_HEADERS.indexOf(header as never)];
check("header row is the column names", cells[0].map((c) => c.v), [...ACCOUNTING_EXPORT_HEADERS]);
check("RM Taken is a number in kg", [at(1, "RM Taken").v, at(1, "RM Taken").t, at(1, "RM Taken").z],
      [1111, "n", '#,##0.00 "kg"']);
check("Process Loss % is a fraction shown as a percentage",
      [Math.round(Number(at(1, "Process Loss %").v) * 1e4) / 1e4, at(1, "Process Loss %").z], [0.0094, "0.00%"]);
check("Is Balanced is text", [at(1, "Is Balanced").v, at(1, "Is Balanced").t], ["✓ Balanced", "s"]);
const pcsCells = accountingSheetCells([{ ...rows[0], rmTaken: { value: 240, uom: "pcs" } }]);
check("a PM quantity keeps its own unit", pcsCells[1][ACCOUNTING_EXPORT_HEADERS.indexOf("RM Taken")].z, '#,##0.00 "pcs"');
check("a quote in a unit can't break the format",
      accountingSheetCells([{ ...rows[0], rmTaken: { value: 1, uom: 'in"' } }])[1][3].z, '#,##0.00 "in"');

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("job-card-accounting-export: all checks passed");
