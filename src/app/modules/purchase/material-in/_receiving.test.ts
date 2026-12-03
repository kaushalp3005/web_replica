// node src/app/modules/purchase/material-in/_receiving.test.ts
import assert from "node:assert/strict";
import { lastBoxLabel, nextSort, sectionSort } from "./_receiving.ts";

// No sort picked: Completed lists the latest received first, the others by PO date.
assert.equal(sectionSort("completed", undefined), "last_received_at:desc");
assert.equal(sectionSort("completed", ""), "last_received_at:desc");
assert.equal(sectionSort("site", undefined), "po_date:desc");
assert.equal(sectionSort("pending", undefined), "po_date:desc");

// A picked sort applies to every section, PO date newest first included.
for (const s of ["site", "pending", "completed"] as const) {
  assert.equal(sectionSort(s, "po_date:desc"), "po_date:desc");
  assert.equal(sectionSort(s, "po_date:asc"), "po_date:asc");
  assert.equal(sectionSort(s, "vendor_supplier_name:asc"), "vendor_supplier_name:asc");
}

// Clicking a header: flips the order it already has in that section, else starts
// it: the date newest first, anything else A to Z.
assert.equal(nextSort("site", undefined, "po_date"), "po_date:asc");
assert.equal(nextSort("completed", undefined, "po_date"), "po_date:desc");
assert.equal(nextSort("completed", "po_date:desc", "po_date"), "po_date:asc");
assert.equal(nextSort("pending", "po_number:asc", "po_number"), "po_number:desc");
assert.equal(nextSort("pending", "po_number:asc", "vendor_supplier_name"), "vendor_supplier_name:asc");

// When the last box came in, in India time.
assert.equal(lastBoxLabel("2026-11-25T09:30:00Z"), "Last box 25 Nov");
assert.equal(lastBoxLabel("2026-11-25T20:00:00Z"), "Last box 26 Nov");                // 01:30 IST next day
assert.equal(lastBoxLabel(null), null);
assert.equal(lastBoxLabel(undefined), null);
assert.equal(lastBoxLabel("not a date"), null);

console.log("receiving: ok");
