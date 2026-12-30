// Exercises lib/planBuilderLines: how the plan builder groups cards into
// process orders and what each line links to, for projection cards.
//
//     node src/lib/planBuilderProjection.test.ts

import { lineLinks, planGroupKey } from "./planBuilderLines.ts";
import { toProjectionRow } from "./projectionOrdersRules.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const proj = (pid: number) => toProjectionRow(
  { projection_id: pid, customer_name: "HW Wellness", article_name: "Almond Classic 500g", remaining_kg: 300 },
  "cfpl");
const soRow = (fid: number, sku = "Almond Classic 500g") =>
  ({ fulfillment_id: fid, so_number: "SO-1", fg_sku_name: sku, entity: "cfpl" });

check("two projections of one article make two process orders",
      planGroupKey(proj(41000001), "A-185") !== planGroupKey(proj(41000002), "A-185"), true);
check("a projection and an SO of one article make two process orders",
      planGroupKey(proj(41000001), "A-185") !== planGroupKey(soRow(77), "A-185"), true);
check("the projection key names the projection", planGroupKey(proj(41000001), "A-185"),
      "A-185\u0000projection:41000001");
check("SOs of one article still share a process order (spaces and case aside)",
      planGroupKey(soRow(77, " Almond Classic 500g "), "A-185"), planGroupKey(soRow(78, "almond classic 500G"), "A-185"));
check("the same article in two warehouses still splits",
      planGroupKey(soRow(77), "A-185") !== planGroupKey(soRow(77), "W-202"), true);

check("a projection line links no SO and names its projection", lineLinks(proj(41000001)),
      { linked_so_fulfillment_ids: [], projection_id: 41000001 });
check("an SO line links its own SO row", lineLinks(soRow(77)), { linked_so_fulfillment_ids: [77] });

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("planBuilderProjection: all checks passed");
