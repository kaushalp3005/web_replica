// Exercises lib/planBuilderLines: how the plan builder groups cards into
// process orders and what each line links to, for projection cards.
//
//     node src/lib/planBuilderProjection.test.ts

import {
  defaultCardPcs, lineLinks, linePcs, pcsNotReady, pcsNotReadyMessage, planGroupKey, updateIfPresent,
} from "./planBuilderLines.ts";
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

// ── Pcs on a projection card ──────────────────────────────────────────────
// A projection has no pcs of its own: they are kg ÷ its BOM's pack size, kept
// on the card's row once the BOM loads (pack_size_kg: absent = not loaded,
// null = the BOM has none). Worked out from the kg at order time, so a Reset,
// a cleared cell or a new kg can't leave the order going with pcs = kg.
const loaded = (pid: number, pack: number | null) => ({ ...proj(pid), pack_size_kg: pack });
const soWithPcs = { ...soRow(77), pending_qty_kg: 100, pending_qty_units: 200 };

check("a projection's pcs are kg ÷ pack size", defaultCardPcs(loaded(41000001, 0.5), 300), 600);
check("a projection whose BOM hasn't loaded has no pcs yet", defaultCardPcs(proj(41000001), 300), null);

// The article master's uom (all_sku.uom, kg in one pc) comes with the
// projection list, so the pcs are there before the BOM loads; the BOM's pack
// size is used only when the master has no uom for the article.
const withUom = (pid: number, uom: number | null) => toProjectionRow(
  { projection_id: pid, customer_name: "HW Wellness", article_name: "Almond Classic 500g", remaining_kg: 300,
    sku_uom_kg: uom }, "cfpl");
check("a projection's pcs are kg ÷ its all_sku uom", defaultCardPcs(withUom(41000001, 0.5), 300), 600);
check("the uom wins over the BOM's pack size",
      defaultCardPcs({ ...withUom(41000001, 0.5), pack_size_kg: 0.25 }, 300), 600);
check("no uom in the master: the BOM's pack size", defaultCardPcs({ ...withUom(41000001, null), pack_size_kg: 0.25 }, 300), 1200);
check("no pcs typed: kg ÷ uom, and a new kg moves them", linePcs(withUom(41000001, 0.5), undefined, 150), 300);
check("a projection with a uom can go before its BOM loads", pcsNotReady([withUom(41000001, 0.5)], () => undefined).length, 0);
check("no uom and no BOM yet: it waits", pcsNotReady([withUom(41000001, null)], () => undefined).length, 1);
check("a projection whose BOM has no pack size has no pcs", defaultCardPcs(loaded(41000001, null), 300), null);
check("an SO row's pcs are its pending pcs", defaultCardPcs(soWithPcs, 50), 200);

check("typed pcs go as typed", linePcs(loaded(41000001, 0.5), 450, 300), 450);
check("no pcs typed: the projection's kg ÷ pack size", linePcs(loaded(41000001, 0.5), undefined, 300), 600);
check("a new kg changes the projection's pcs with it", linePcs(loaded(41000001, 0.5), undefined, 150), 300);
check("an SO row's pending pcs, as before", linePcs(soWithPcs, undefined, 100), 200);
check("no pcs anywhere: kg as a whole number, as before", linePcs(loaded(41000001, null), undefined, 12.4), 12);
check("never below 1 pc", linePcs(loaded(41000001, null), undefined, 0.2), 1);

const typedNone = () => undefined;
check("a projection with no pack size loaded and no pcs typed can't go yet",
      pcsNotReady([proj(41000001), soWithPcs, loaded(41000002, 0.5)], typedNone).map((r) => r.projection_id),
      [41000001]);
check("typed pcs make it ready", pcsNotReady([proj(41000001)], () => 600).length, 0);
check("a loaded BOM without a pack size is ready (pcs = kg)", pcsNotReady([loaded(41000001, null)], typedNone).length, 0);
check("the refusal names the projection and the way out",
      pcsNotReadyMessage([proj(41000001)]),
      "Projection 41000001: its article has no UOM in the article master and its BOM hasn't " +
      "loaded, so its pcs can't be worked out. Wait for the BOM, press Refresh on its card, or type the pcs.");
check("more than one is counted", pcsNotReadyMessage([proj(41000001), proj(41000002)]).endsWith(" (+1 more)"), true);

// ── A BOM load that finishes after its card was unticked ─────────────────
const before = new Map([[7, { n: 1 }]]);
check("a card that's gone stays gone", updateIfPresent(before, 8, () => ({ n: 9 })) === before, true);
const after = updateIfPresent(before, 7, (p) => ({ n: p.n + 1 }));
check("a card still there is updated", after.get(7), { n: 2 });
check("the old map is left alone", before.get(7), { n: 1 });

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("planBuilderProjection: all checks passed");
