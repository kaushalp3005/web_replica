// node src/app/modules/purchase/material-in/_receiving.test.ts
import assert from "node:assert/strict";
import { lastBoxLabel, sectionSort } from "./_receiving.ts";

// Completed lists the latest received first, unless a column sort was picked.
assert.equal(sectionSort("completed", undefined), "last_received_at:desc");
assert.equal(sectionSort("completed", "po_date:desc"), "last_received_at:desc");     // the page's default
assert.equal(sectionSort("completed", "vendor_supplier_name:asc"), "vendor_supplier_name:asc");
assert.equal(sectionSort("completed", "po_date:asc"), "po_date:asc");

// Site and Pending keep the toolbar's sort (PO date, newest first, by default).
assert.equal(sectionSort("site", "po_date:desc"), "po_date:desc");
assert.equal(sectionSort("pending", undefined), "po_date:desc");
assert.equal(sectionSort("pending", "po_number:asc"), "po_number:asc");

// When the last box came in, in India time.
assert.equal(lastBoxLabel("2026-11-25T09:30:00Z"), "Last box 25 Nov");
assert.equal(lastBoxLabel("2026-11-25T20:00:00Z"), "Last box 26 Nov");                // 01:30 IST next day
assert.equal(lastBoxLabel(null), null);
assert.equal(lastBoxLabel(undefined), null);
assert.equal(lastBoxLabel("not a date"), null);

console.log("receiving: ok");
