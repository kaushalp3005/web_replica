// node --no-warnings src/lib/stock-take-sync.test.ts
import assert from "node:assert/strict";
import { stockTakeNote, type StockTakePosting } from "./stock-take-sync.ts";

const add = (p: Partial<StockTakePosting>): StockTakePosting => ({
  operation: "ADDITION", item_name: "CASHEW W320", place: "W202 · Store", units: 1, qty_kg: 9.5,
  txn_code: "2612070101", ...p,
});

// One Save's two replies (PUT and POST /boxes): additions summed per place.
assert.deepEqual(
  stockTakeNote([
    { postings: [add({ units: 30, qty_kg: 600.4 })] },
    { postings: [add({ item_name: "ALMONDS", units: 10, qty_kg: 212 })] },
  ]),
  { text: "Stock Take: +40 boxes, 812.4 kg at W202 · Store.", failed: false },
);
assert.deepEqual(stockTakeNote([{ postings: [add({})] }]),
  { text: "Stock Take: +1 box, 9.5 kg at W202 · Store.", failed: false });

// Indian digit grouping, at most 3 decimals.
assert.deepEqual(stockTakeNote([{ postings: [add({ units: 5000, qty_kg: 123456.789 })] }]),
  { text: "Stock Take: +5,000 boxes, 1,23,456.789 kg at W202 · Store.", failed: false });

// A correction: what was taken out, then what went in, per place.
assert.deepEqual(
  stockTakeNote([{ postings: [
    add({ operation: "SUBTRACTION", units: 2, qty_kg: 19 }),
    add({ place: "Savla D-514 · Savla Bond", units: 2, qty_kg: 19 }),
  ] }]),
  { text: "Stock Take: −2 boxes, 19 kg at W202 · Store; +2 boxes, 19 kg at Savla D-514 · Savla Bond.", failed: false },
);

// Nothing posted, not set up yet, or an older backend: no note.
assert.equal(stockTakeNote([{ postings: [] }, null, undefined]), null);
assert.equal(stockTakeNote([{ skipped: "not_set_up" }]), null);
assert.equal(stockTakeNote([]), null);

// Not updated: say why and that the next Save retries. The boxes are saved either way.
assert.deepEqual(stockTakeNote([{ error: "ledger is down" }, { postings: [] }]),
  { text: "Stock Take was not updated: ledger is down. Save again to retry.", failed: true });
assert.deepEqual(stockTakeNote([{ skipped: "no_warehouse" }]),
  { text: "Stock Take was not updated: choose the warehouse first, then Save again.", failed: true });
assert.deepEqual(stockTakeNote([{ skipped: "unknown_warehouse", warehouse: "Nowhere" }]),
  { text: "Stock Take was not updated: it has no location for warehouse \"Nowhere\".", failed: true });

// One reply posted, the other failed: both are said.
assert.deepEqual(stockTakeNote([{ postings: [add({})] }, { error: "timeout" }]),
  { text: "Stock Take: +1 box, 9.5 kg at W202 · Store. Stock Take was not updated: timeout. Save again to retry.",
    failed: true });

console.log("stock-take-sync: all assertions passed");
