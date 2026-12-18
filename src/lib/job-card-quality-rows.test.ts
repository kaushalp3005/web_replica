// node src/lib/job-card-quality-rows.test.ts
// Manage Quality rows (job card ⋮ menu): which rows, which fields, and the
// PATCH body an edit sends (only what changed).
import { QUALITY_ROW_KINDS, draftOf, patchBody, rowId } from "./job-card-quality-rows.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
const kind = (k: string) => QUALITY_ROW_KINDS.find((q) => q.key === k)!;

check("kinds and paths", QUALITY_ROW_KINDS.map((k) => [k.key, k.path, k.idKey, k.detailKey]), [
  ["metal", "metal-detection", "detection_id", "annexure_a_b_metal_detection"],
  ["weight", "weight-checks", "check_id", "annexure_b_weight_checks"],
  ["environment", "environment", "env_id", "annexure_c_environment"],
  ["loss", "loss-reconciliation", "recon_id", "annexure_d_loss_reconciliation"],
]);

const metal = kind("metal");
const mRow = { detection_id: 7, fe_pass: true, nfe_pass: null, ss_pass: false, failed_units: 0, remarks: null };
check("metal draft", draftOf(metal.fields, mRow),
  { fe_pass: "pass", nfe_pass: "", ss_pass: "fail", failed_units: "0", remarks: "" });
check("unchanged sends nothing", patchBody(metal.fields, mRow, draftOf(metal.fields, mRow)), { body: {}, error: null });
check("changed fields only", patchBody(metal.fields, mRow,
  { ...draftOf(metal.fields, mRow), nfe_pass: "pass", failed_units: "2", remarks: " seal ok " }),
  { body: { nfe_pass: true, failed_units: 2, remarks: "seal ok" }, error: null });
check("a cleared verdict is null", patchBody(metal.fields, mRow, { ...draftOf(metal.fields, mRow), fe_pass: "" }),
  { body: { fe_pass: null }, error: null });
check("failed units must be a whole number", patchBody(metal.fields, mRow, { ...draftOf(metal.fields, mRow), failed_units: "1.5" }).error,
  "Failed units must be a whole number, 0 or more.");
check("failed units can't be blanked", patchBody(metal.fields, mRow, { ...draftOf(metal.fields, mRow), failed_units: "" }).error,
  "Failed units must be a whole number, 0 or more.");

const weight = kind("weight");
const wRow = { check_id: "9", sample_number: 3, net_weight: "250.5", gross_weight: 262, leak_test_pass: true, remarks: "x" };
check("numbers compare by value", patchBody(weight.fields, wRow, { ...draftOf(weight.fields, wRow), net_weight: "250.50" }),
  { body: {}, error: null });
check("a new weight", patchBody(weight.fields, wRow, { ...draftOf(weight.fields, wRow), gross_weight: "263" }),
  { body: { gross_weight: 263 }, error: null });
check("a bad weight", patchBody(weight.fields, wRow, { ...draftOf(weight.fields, wRow), net_weight: "abc" }).error,
  "Net weight must be a number.");
check("a blanked weight is null", patchBody(weight.fields, wRow, { ...draftOf(weight.fields, wRow), net_weight: "" }),
  { body: { net_weight: null }, error: null });
check("summary", weight.summary(wRow), "Sample 3 · net 250.5 · gross 262 · leak pass");
check("row id as text", rowId(weight, wRow), "9");
check("no id", rowId(weight, {}), null);

const env = kind("environment");
check("environment text", patchBody(env.fields, { env_id: 1, value: "18-22", unit: "C" }, { value: "19-23", unit: "C", remarks: "" }),
  { body: { value: "19-23" }, error: null });
check("environment summary", env.summary({ parameter_name: "temperature", value: "18-22", unit: "C" }), "temperature: 18-22 C");

// The header edit reuses patchBody; a required number can't be blanked.
const planned = [{ key: "planned_qty_kg", label: "Planned kg", kind: "number" as const, required: true }];
check("required number blanked", patchBody(planned, { planned_qty_kg: "500" }, { planned_qty_kg: " " }).error, "Planned kg is needed.");
check("required number changed", patchBody(planned, { planned_qty_kg: "500" }, { planned_qty_kg: "450" }), { body: { planned_qty_kg: 450 }, error: null });

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("job-card-quality-rows: all checks passed");
