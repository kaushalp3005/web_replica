// Exercises lib/projections-rules. No test runner is configured in this project,
// so this runs directly on Node's native TypeScript stripping:
//
//     node src/lib/projections-rules.test.ts

import {
  checkProjectionForm, formFromProjection, formatInr, formatKg, readQuantityKg, readValueInr,
  BLANK_PROJECTION_FORM, MAX_CUSTOMER_NAME, type ProjectionFormInput,
} from "./projections-rules.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const ALMOND = { sku_id: 501, particulars: "Almond Classic 500g", item_type: "fg" };
const FORM: ProjectionFormInput = {
  customerName: "  HW   Wellness  ", article: ALMOND, articleText: "Almond Classic 500g",
  quantityKg: " 440 ", valueInr: "3,52,000",
};

// ── numbers as typed ──
check("kg is rounded to the gram", readQuantityKg(" 12.3456 "), 12.346);
check("kg may carry commas", readQuantityKg("1,250.5"), 1250.5);
check("0 kg is not a quantity", readQuantityKg("0"), null);
check("a tiny kg that rounds to 0 is not a quantity", readQuantityKg("0.0004"), null);
check("negative kg is not a quantity", readQuantityKg("-2"), null);
check("text is not a quantity", readQuantityKg("abc"), null);
check("blank is not a quantity", readQuantityKg("  "), null);
check("rupees are rounded to the paisa", readValueInr("1500.555"), 1500.56);
check("rupees may carry commas and the sign", readValueInr(" ₹ 3,52,000 "), 352000);
check("0 rupees is a value", readValueInr("0"), 0);
check("negative rupees is not a value", readValueInr("-1"), null);
check("blank is not a value", readValueInr(""), null);
check("Infinity is not a value", readValueInr("Infinity"), null);

// ── the form ──
check("a full form gives the body, the customer's spaces folded", checkProjectionForm(FORM), {
  ok: true,
  body: { customer_name: "HW Wellness", sku_id: 501, quantity_kg: 440, value_inr: 352000 },
});
check("the customer is asked for first", checkProjectionForm({ ...BLANK_PROJECTION_FORM }), {
  ok: false, field: "customerName", message: "Enter the customer name.",
});
check("a long customer name is refused", checkProjectionForm({ ...FORM, customerName: "x".repeat(MAX_CUSTOMER_NAME + 1) }), {
  ok: false, field: "customerName", message: `Customer name can be at most ${MAX_CUSTOMER_NAME} characters.`,
});
check("typed article text is not a pick", checkProjectionForm({ ...FORM, article: null, articleText: "Almond" }), {
  ok: false, field: "article", message: "Pick the article from the list.",
});
check("a blank quantity is asked for", checkProjectionForm({ ...FORM, quantityKg: " " }), {
  ok: false, field: "quantityKg", message: "Enter the quantity in kg.",
});
check("a zero quantity is refused", checkProjectionForm({ ...FORM, quantityKg: "0" }), {
  ok: false, field: "quantityKg", message: "Quantity must be a number more than 0 kg.",
});
check("a blank value is asked for", checkProjectionForm({ ...FORM, valueInr: "" }), {
  ok: false, field: "valueInr", message: "Enter the value in INR.",
});
check("a negative value is refused", checkProjectionForm({ ...FORM, valueInr: "-5" }), {
  ok: false, field: "valueInr", message: "Value must be a number, 0 or more.",
});

// ── editing a saved projection ──
check("a saved projection fills the form", formFromProjection({
  projection_id: 41000001, customer_name: "HW Wellness", sku_id: 501,
  article_name: "Almond Classic 500g", item_type: "fg", quantity_kg: 440.5, value_inr: 352000,
}), {
  customerName: "HW Wellness", article: ALMOND, articleText: "Almond Classic 500g",
  quantityKg: "440.5", valueInr: "352000",
});
check("a projection without a sku id opens with no pick", formFromProjection({
  projection_id: 41000002, customer_name: "Del Monte", sku_id: null,
  article_name: "Old Name", item_type: null, quantity_kg: 1, value_inr: 0,
}).article, null);

// ── shown amounts ──
check("rupees are shown the Indian way", formatInr(352000), "₹3,52,000.00");
check("paise are kept", formatInr(1500.5), "₹1,500.50");
check("kg are shown with up to 3 decimals", formatKg(1234.5), "1,234.5");
check("whole kg have no decimals", formatKg(440), "440");

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("projections-rules: all checks passed");
