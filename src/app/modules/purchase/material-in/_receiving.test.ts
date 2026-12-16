// node src/app/modules/purchase/material-in/_receiving.test.ts
import assert from "node:assert/strict";
import { dateColumn, inwardDayLabel, lastBoxLabel, nextSort, receivingPill, sectionSort } from "./_receiving.ts";

// No sort picked: Completed lists the latest received first, the others by PO date.
assert.equal(sectionSort("completed", undefined), "last_received_at:desc");
assert.equal(sectionSort("completed", ""), "last_received_at:desc");
assert.equal(sectionSort("site", undefined), "po_date:desc");
assert.equal(sectionSort("pending", undefined), "po_date:desc");

// Each section's date column: Completed shows the inward date (first box), the
// others the PO date.
assert.equal(dateColumn("completed"), "first_received_at");
assert.equal(dateColumn("site"), "po_date");
assert.equal(dateColumn("pending"), "po_date");

// A picked sort applies to every section; a date sort to each one's date column.
for (const s of ["site", "pending", "completed"] as const) {
  const d = dateColumn(s);
  assert.equal(sectionSort(s, "po_date:desc"), `${d}:desc`);
  assert.equal(sectionSort(s, "first_received_at:asc"), `${d}:asc`);
  assert.equal(sectionSort(s, "vendor_supplier_name:asc"), "vendor_supplier_name:asc");
}

// Clicking a header: flips the order it already has in that section, else starts
// it: the date newest first, anything else A to Z.
assert.equal(nextSort("site", undefined, "po_date"), "po_date:asc");
assert.equal(nextSort("completed", undefined, "first_received_at"), "first_received_at:desc");
assert.equal(nextSort("completed", "first_received_at:desc", "first_received_at"), "first_received_at:asc");
assert.equal(nextSort("completed", "po_date:desc", "first_received_at"), "first_received_at:asc");
assert.equal(nextSort("site", "first_received_at:desc", "po_date"), "po_date:asc");
assert.equal(nextSort("pending", "po_number:asc", "po_number"), "po_number:desc");
assert.equal(nextSort("pending", "po_number:asc", "vendor_supplier_name"), "vendor_supplier_name:asc");

// When the last box came in, in India time.
assert.equal(lastBoxLabel("2026-11-25T09:30:00Z"), "Last box 25 Nov");
assert.equal(lastBoxLabel("2026-11-25T20:00:00Z"), "Last box 26 Nov");                // 01:30 IST next day
assert.equal(lastBoxLabel(null), null);
assert.equal(lastBoxLabel(undefined), null);
assert.equal(lastBoxLabel("not a date"), null);

// The inward date (the first box), in India time; null before any box.
assert.equal(inwardDayLabel("2026-11-27T04:45:00Z"), "27 Nov 2026");
assert.equal(inwardDayLabel("2026-11-30T20:00:00Z"), "01 Dec 2026");             // 01:30 IST next day
assert.equal(inwardDayLabel(null), null);
assert.equal(inwardDayLabel("not a date"), null);

// The receiving-status pill: one per status the backend sets. An IMS entry copied
// with no PO (status 'NO PO', scratch/ims_boxes_to_erp.py --no-po) shows "No PO".
assert.equal(receivingPill("fully received")?.text, "Fully received");
assert.equal(receivingPill("extra received")?.text, "Extra received");
assert.equal(receivingPill("partially received")?.text, "Partially received");
assert.equal(receivingPill("NO PO")?.text, "No PO");
assert.equal(receivingPill("no po")?.text, "No PO");
assert.equal(receivingPill("pending"), null);
assert.equal(receivingPill(null), null);
assert.equal(receivingPill(undefined), null);

console.log("receiving: ok");
