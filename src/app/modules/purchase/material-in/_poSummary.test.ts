// node src/app/modules/purchase/material-in/_poSummary.test.ts
import assert from "node:assert/strict";
import { dayLabel, dayTimeLabel, money, receivedCount, receivingSteps, weights } from "./_poSummary.ts";

// PO date: a plain day, never shifted by the browser's time zone.
assert.equal(dayLabel("2026-12-01"), "01 Dec 2026");
assert.equal(dayLabel("2026-11-24"), "24 Nov 2026");
assert.equal(dayLabel(null), "—");
assert.equal(dayLabel("soon"), "soon");

// Times in India time.
assert.equal(dayTimeLabel("2026-11-24T05:51:00Z"), "24 Nov 2026 11:21");
assert.equal(dayTimeLabel("2026-11-24T20:00:00Z"), "25 Nov 2026 01:30");
assert.equal(dayTimeLabel(null), "—");

// CF/PO/2026-27/02126: 14042 + 1263.78 + 1263.78 + 0.44 = 16570.
assert.deepEqual(
  money({ total_amount: 14042, sgst_amount: 1263.78, cgst_amount: 1263.78, round_off: 0.44, gross_total: 16570 }),
  { value: 14042, tax: 2527.56, charges: 0.44, total: 16570 },
);
assert.deepEqual(
  money({ total_amount: 100, igst_amount: 5, apmc_tax: 1, packing_charges: 2, freight_transport_local: 3, gross_total: 111 }),
  { value: 100, tax: 5, charges: 6, total: 111 },
);
// Nothing recorded is unknown, not zero; the total falls back to the PO value.
assert.deepEqual(money({ total_amount: 500 }), { value: 500, tax: null, charges: null, total: 500 });
assert.deepEqual(money({}), { value: null, tax: null, charges: null, total: null });

// Ordered from the PO's lines (Tally's quantity can be a decimal), received from the boxes.
assert.deepEqual(
  weights(
    [{ pack_count: 20.8 }, { pack_count: 10 }],
    [
      { received_boxes: 2, received_weight: 50, received_gross_weight: 51.7 },
      { received_boxes: 1, received_weight: 4, received_gross_weight: null },
    ],
  ),
  { quantity: 30.8, articles: 2, boxes: 3, net: 54, gross: 51.7 },
);
// Nothing in yet: no boxes, and no weights to show. An older backend sends no gross.
assert.deepEqual(
  weights([{ pack_count: null }], [{ received_boxes: 0, received_weight: 0 }]),
  { quantity: null, articles: 1, boxes: 0, net: null, gross: null },
);
assert.deepEqual(weights(undefined, undefined), { quantity: null, articles: null, boxes: null, net: null, gross: null });

// What the Stores team has filled in; transport needs the vehicle and the transporter.
assert.deepEqual(
  receivingSteps({ warehouse: "W202", inward_authority: "Stores A185", vehicle_number: "MH46BF3335", transporter_name: "ROAD" }),
  { done: ["Warehouse", "Inward Authority", "Transport"], due: ["GRN"] },
);
assert.deepEqual(
  receivingSteps({ vehicle_number: "MH46BF3335", grn_number: "GRN-9" }),
  { done: ["GRN"], due: ["Warehouse", "Inward Authority", "Transport"] },
);

console.log("poSummary: ok");

// Received count: a dash when no box has a Count typed in (it would only be the
// number of boxes); a line with no PO weight is matched on its boxes, so they show.
assert.equal(receivedCount({ received_count: 2, count_entered: false, ordered_weight: 20 }), null);
assert.equal(receivedCount({ received_count: 90000, count_entered: true, ordered_weight: 200 }), 90000);
assert.equal(receivedCount({ received_count: 0, count_entered: true, ordered_weight: 200 }), 0);
assert.equal(receivedCount({ received_count: 8, count_entered: false, ordered_weight: null }), 8);
assert.equal(receivedCount({ received_count: 2, ordered_weight: 20 }), 2);   // a backend from before count_entered
