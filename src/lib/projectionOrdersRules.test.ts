// Exercises lib/projectionOrdersRules. No test runner is configured in this
// project, so this runs directly on Node's native TypeScript stripping:
//
//     node src/lib/projectionOrdersRules.test.ts
//
// previewLink's numbers are the backend's split_link cases
// (server_replica tests/services/test_projection_orders.py), so the dialog's
// preview and what Link SO saves agree.

import {
  defaultPcs, groupEntity, isProjectionRow, previewLink, projectionRowId, resolvePlanEntities,
  toggleProjection, toProjectionRow,
} from "./projectionOrdersRules.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const so = (id: number, kg: number | string | null, pcs: number | string | null) =>
  ({ so_fulfillment_id: id, pending_qty_kg: kg, pending_qty_units: pcs });

// ── The row id ───────────────────────────────────────────────────────────────

check("a projection row id is the projection id, negative", projectionRowId(41000001), -41000001);
check("and back", -projectionRowId(41000001), 41000001);

const P = { projection_id: 41000001, customer_name: "HW Wellness", article_name: "Almond Classic 500g",
            quantity_kg: 440, ordered_kg: 140, remaining_kg: 300 };
const row = toProjectionRow(P);
check("toProjectionRow fields", {
  fulfillment_id: row.fulfillment_id, so_number: row.so_number, fg_sku_name: row.fg_sku_name,
  customer_name: row.customer_name, entity: row.entity, pending_qty_kg: row.pending_qty_kg,
  pending_qty_units: row.pending_qty_units, delivery_deadline: row.delivery_deadline,
  projection_id: row.projection_id,
}, {
  fulfillment_id: -41000001, so_number: "Projection 41000001", fg_sku_name: "Almond Classic 500g",
  customer_name: "HW Wellness", entity: "", pending_qty_kg: 300, pending_qty_units: null,
  delivery_deadline: null, projection_id: 41000001,
});
check("a projection row is one", isProjectionRow(row), true);
check("the article master's uom goes on the row", toProjectionRow({ ...P, sku_uom_kg: 0.5 }).sku_uom_kg, 0.5);
check("no uom in the master: none on the row", toProjectionRow({ ...P, sku_uom_kg: null }).sku_uom_kg, null);
check("an SO row is not", isProjectionRow({ fulfillment_id: 77, so_number: "SO-1" }), false);
check("nothing is not", isProjectionRow(null), false);

// ── Ticking a projection on SO Creation ─────────────────────────────────────
// Its BOM loads at once: the BOM's pack size gives the card's default pcs, and a
// card that is never expanded would otherwise be sent with pcs = kg.
{
  const calls: unknown[] = [];
  const pb = {
    selectRow: (r: { fulfillment_id: number }) => { calls.push(["select", r.fulfillment_id]); },
    ensureStepsLoaded: (id: number) => { calls.push(["bom", id]); return Promise.resolve(); },
    deselect: (id: number) => { calls.push(["deselect", id]); },
  };
  toggleProjection(pb, P, true);
  check("ticking selects the card, then loads its BOM", calls, [["select", -41000001], ["bom", -41000001]]);
  calls.length = 0;
  toggleProjection(pb, P, false);
  check("unticking drops the card only", calls, [["deselect", -41000001]]);
}

// ── Which company each process order goes in ───────────────────────────────
// A projection has no entity: it can be ticked whatever the filter says, and
// Create asks CFPL or CDPL for each projection card. SO cards keep theirs.
{
  const soCfpl = { fulfillment_id: 77, so_number: "SO-1", fg_sku_name: "Almond Classic 500g", entity: "cfpl" };
  const soCdpl = { ...soCfpl, fulfillment_id: 78, entity: "CDPL" };
  const soNone = { ...soCfpl, fulfillment_id: 79, entity: "" };
  const pr = toProjectionRow(P);
  check("a projection alone, filter on All: asked, nothing refused",
        resolvePlanEntities([pr], "", undefined), { soEntity: "", ask: [pr] });
  check("a projection with a pick isn't asked again",
        resolvePlanEntities([pr], "", new Map([[-41000001, "cdpl"]])), { soEntity: "", ask: [] });
  check("a pick that isn't CFPL or CDPL still asks",
        resolvePlanEntities([pr], "", new Map([[-41000001, "x"]])), { soEntity: "", ask: [pr] });
  check("the filter doesn't choose for a projection",
        resolvePlanEntities([pr], "cfpl", undefined), { soEntity: "cfpl", ask: [pr] });
  check("SO cards keep their entity beside a projection",
        resolvePlanEntities([soCfpl, pr], "", undefined), { soEntity: "cfpl", ask: [pr] });
  check("SO cards of both companies are still refused",
        resolvePlanEntities([soCfpl, soCdpl, pr], "", undefined),
        { error: "Selected articles span CFPL and CDPL — create a separate process order per entity." });
  check("an SO card with no entity on All is still refused",
        resolvePlanEntities([soNone], "", undefined),
        { error: "Pick an entity (CFPL or CDPL) before creating a process order." });
  const picks = new Map([[-41000001, "cdpl"]]);
  check("a projection's order goes in the company picked for it", groupEntity(pr, "cfpl", picks), "cdpl");
  check("an SO card's order goes in the SO cards' company", groupEntity(soCfpl, "cfpl", picks), "cfpl");
}

// ── Default pcs ──────────────────────────────────────────────────────────────

check("pcs = kg / pack size, rounded", defaultPcs(300, 0.5), 600);
check("pcs round to the nearest", defaultPcs(10, 0.3), 33);
check("no pack size, no default", defaultPcs(300, null), null);
check("a zero pack size, no default", defaultPcs(300, 0), null);

// ── Link preview: split_link's cases ─────────────────────────────────────────

check("two SOs: kg fills each in turn, pcs follow the kg",
      previewLink(100, 1000, [so(1, 60, 600), so(2, 80, null)]).parts,
      [{ so_fulfillment_id: 1, qty_kg: 60, qty_units: 600 }, { so_fulfillment_id: 2, qty_kg: 40, qty_units: 400 }]);
const partial = previewLink(100, 1000, [so(1, 30, 300)]);
check("a partial link leaves the rest unlinked", partial.parts,
      [{ so_fulfillment_id: 1, qty_kg: 30, qty_units: 300 }]);
check("and says how much", partial.unlinkedKgAfter, 70);
const skip = previewLink(100, 1000, [so(1, 0, 0), so(2, 50, 500)]);
check("an SO with nothing pending takes nothing", skip.parts,
      [{ so_fulfillment_id: 2, qty_kg: 50, qty_units: 500 }]);
check("and is named as taking nothing", skip.emptyIds, [1]);
check("pcs are capped at the SO's pending pcs", previewLink(10, 100, [so(1, 10, 40)]).parts,
      [{ so_fulfillment_id: 1, qty_kg: 10, qty_units: 40 }]);
const last = previewLink(100, 999, [so(1, 33.333, null), so(2, 33.333, null), so(3, 50, null)]);
check("the last part takes the kg left", last.parts.map((p) => p.qty_kg), [33.333, 33.333, 33.334]);
check("and the pcs left", Math.round(last.parts.reduce((s, p) => s + p.qty_units, 0) * 1000) / 1000, 999);
check("nothing unlinked links nothing", previewLink(0, 0, [so(1, 50, 500)]).parts, []);
const over = previewLink(100, 1000, [so(1, 100, 1000), so(2, 50, 500)]);
check("an SO ticked after the kg ran out takes nothing", over.emptyIds, [2]);
check("and nothing is left", over.unlinkedKgAfter, 0);
check("kg sent as text is read", previewLink("100", "1000", [so(1, "60.000", "600")]).parts,
      [{ so_fulfillment_id: 1, qty_kg: 60, qty_units: 600 }]);

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("projectionOrdersRules: all checks passed");
