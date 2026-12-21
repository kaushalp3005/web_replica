// Exercises lib/outward-rules. No test runner is configured in this project, so
// this runs directly on Node's native TypeScript stripping:
//
//     node src/lib/outward-rules.test.ts

import {
  checkDcForm, checkGross, checkOutwardForm, dcLines, dcTotals, formatKg, readKg,
  type DcBox, type OutwardFormInput,
} from "./outward-rules.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const FORM: OutwardFormInput = {
  invoiceNumber: " INV-101 ", vehicleNumber: " MH04AB1234 ", transporterName: " Fast Lines ",
  driverName: "", driverPhone: "  ", lrNumber: "LR-9", emptyCartonWeight: "0.5",
};

// ── weights as typed ──
check("a weight is rounded to the gram", readKg(" 12.3456 "), 12.346);
check("zero is a weight", readKg("0"), 0);
check("blank is not a weight", readKg("  "), null);
check("text is not a weight", readKg("abc"), null);
check("a negative is not a weight", readKg("-1"), null);

// ── the New outward form ──
check("a full form gives the body, trimmed, blanks as null", checkOutwardForm(FORM), {
  ok: true,
  body: {
    invoice_number: "INV-101", vehicle_number: "MH04AB1234", transporter_name: "Fast Lines",
    driver_name: null, driver_phone: null, lr_number: "LR-9", empty_carton_weight: 0.5,
  },
});
check("invoice number is required", checkOutwardForm({ ...FORM, invoiceNumber: " " }),
  { ok: false, message: "Enter the invoice number." });
check("vehicle number is required", checkOutwardForm({ ...FORM, vehicleNumber: "" }),
  { ok: false, message: "Enter the vehicle number." });
check("empty carton weight is required", checkOutwardForm({ ...FORM, emptyCartonWeight: "" }),
  { ok: false, message: "Enter the empty carton weight." });
check("empty carton weight must be a number", checkOutwardForm({ ...FORM, emptyCartonWeight: "x" }),
  { ok: false, message: "Empty carton weight must be a number, 0 or more." });
check("an empty carton weight of 0 is allowed",
  checkOutwardForm({ ...FORM, emptyCartonWeight: "0" }).ok, true);

// ── net = gross − empty carton ──
check("net is gross less the empty carton", checkGross("12.345", 0.5), { ok: true, gross: 12.345, net: 11.845 });
check("the sum has no float dust", checkGross("0.3", 0.1), { ok: true, gross: 0.3, net: 0.2 });
check("gross weight is required", checkGross(" ", 0.5), { ok: false, message: "Enter the gross weight." });
check("gross weight must be a number", checkGross("abc", 0.5), { ok: false, message: "Gross weight must be more than 0." });
check("a box as heavy as its empty carton is refused", checkGross("0.5", 0.5),
  { ok: false, message: "Gross weight must be more than the empty carton weight (0.500 kg)." });
check("a box lighter than its empty carton is refused", checkGross("0.4", 0.5).ok, false);

// ── display ──
check("three decimals", formatKg(11.8), "11.800");
check("none is a dash", formatKg(null), "—");

// ── Print DC: the customer and the site ──
const DC = { customerName: " Acme Retail ", customerAddress: " 12 Dock Road\nPune 411001 \n", fromSite: "W202" };
check("the challan details are trimmed, the address keeps its lines", checkDcForm(DC), {
  ok: true,
  body: { customer_name: "Acme Retail", customer_address: "12 Dock Road\nPune 411001", from_site: "W202" },
});
check("the customer name is required", checkDcForm({ ...DC, customerName: "  " }),
  { ok: false, message: "Enter the customer name." });
check("the customer address is required", checkDcForm({ ...DC, customerAddress: "\n " }),
  { ok: false, message: "Enter the customer address." });
check("the site the goods leave from is required", checkDcForm({ ...DC, fromSite: "" }),
  { ok: false, message: "Choose the site the goods are sent from." });
check("a customer name that is too long is refused", checkDcForm({ ...DC, customerName: "x".repeat(201) }).ok, false);
check("a customer address that is too long is refused", checkDcForm({ ...DC, customerAddress: "x".repeat(1001) }).ok, false);

// ── the challan's lines ──
const box = (over: Partial<DcBox>): DcBox => ({
  article: "Almond 500g", item_type: "fg", units: 20, gross_weight: 10.6, net_weight: 10.1,
  scanned_at: "2026-12-21T09:00:00+00:00", ...over,
});
// As the server sends them: latest scan first.
const BOXES: DcBox[] = [
  box({ scanned_at: "2026-12-21T09:03:00+00:00", gross_weight: 10.7, net_weight: 10.2 }),
  box({ scanned_at: "2026-12-21T09:02:00+00:00", article: "Cashew W320", item_type: "rm", units: null, gross_weight: 25.3, net_weight: 24.8 }),
  box({ scanned_at: "2026-12-21T09:01:00+00:00", article: " almond 500G " }),
  box({ scanned_at: "2026-12-21T09:00:00+00:00" }),
];
const LINES = dcLines(BOXES);
check("one line per article, in the order first scanned, boxes counted and weights added", LINES, [
  { article: "Almond 500g", category: "FG", boxes: 3, units: 60, gross_weight: 31.9, net_weight: 30.4 },
  { article: "Cashew W320", category: "RM", boxes: 1, units: null, gross_weight: 25.3, net_weight: 24.8 },
]);
check("the same article as FG and as SFG is two lines",
  dcLines([box({}), box({ item_type: "sfg" })]).map((l) => l.category), ["FG", "SFG"]);
check("added weights carry no float dust",
  dcLines([box({ gross_weight: 0.1, net_weight: 0.1 }), box({ gross_weight: 0.2, net_weight: 0.2 })])[0].net_weight, 0.3);
check("the challan totals", dcTotals(LINES), { boxes: 4, units: 60, gross_weight: 57.2, net_weight: 55.2 });
check("no units anywhere totals to none", dcTotals(dcLines([box({ units: null })])).units, null);
check("no boxes, no lines", dcLines([]), []);

if (failures) { console.error(`outward-rules: ${failures} check(s) failed`); process.exit(1); }
console.log("outward-rules: all checks passed");
