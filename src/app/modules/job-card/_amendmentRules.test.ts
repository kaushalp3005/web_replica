// node src/app/modules/job-card/_amendmentRules.test.ts
// The Amendments tab's role and payload rules, kept in step with
// backend router_amendments.py / amendments_v2.py (2026-12-17).
import {
  mayApprove,
  mayPropose,
  missingPayloadKeys,
  withReasonInPayload,
  cardActionRequestBody,
  roleCodes,
  meIsAdmin,
  cardMenuActions,
} from "./_amendmentRules.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
const roles = (...r: string[]) => new Set(r);

// Approving a stop / force unlock is the production head's alone.
for (const t of ["force_unlock", "stop_process"]) {
  check(`${t}: production head approves`, mayApprove(t, "pending_review", roles("production_head"), false), true);
  check(`${t}: admin alone does not`, mayApprove(t, "pending_review", roles("admin"), true), false);
  check(`${t}: production manager does not`, mayApprove(t, "pending_review", roles("production_manager"), false), false);
  check(`${t}: floor manager does not`, mayApprove(t, "pending_review", roles("floor_manager"), false), false);
  check(`${t}: floor manager proposes`, mayPropose(t, roles("floor_manager"), false), true);
  check(`${t}: admin proposes`, mayPropose(t, roles("admin"), true), true);
  check(`${t}: team leader does not propose`, mayPropose(t, roles("team_leader"), false), false);
}
// Other types keep the admin bypass.
check("plan_delete: admin approves", mayApprove("plan_delete", "pending_review", roles("admin"), true), true);
check("permanent_bom_add final: admin approves", mayApprove("permanent_bom_add", "pending_final", roles("admin"), true), true);
check("permanent_bom_add final: planner does not", mayApprove("permanent_bom_add", "pending_final", roles("planner"), false), false);
check("approved rows take no approval", mayApprove("plan_delete", "approved", roles("admin"), true), false);

// Payload keys are the server's.
check("force_unlock needs reason", missingPayloadKeys("force_unlock", {}), ["reason"]);
check("stop_process needs reason", missingPayloadKeys("stop_process", { reason_code: "x" }), ["reason"]);
check("one_off_material_add keys", missingPayloadKeys("one_off_material_add", { material_sku_name: "A" }), ["qty_kg", "uom"]);
check("permanent_bom_remove keys", missingPayloadKeys("permanent_bom_remove", { bom_line_id: 3 }), []);
check("unknown type needs nothing", missingPayloadKeys("whatever", {}), []);

// The reason typed in the form fills the payload for the two card actions.
check("reason copied into a force_unlock payload",
  withReasonInPayload("force_unlock", {}, "  machine jammed, card stuck  "), { reason: "machine jammed, card stuck" });
check("a payload reason is kept",
  withReasonInPayload("stop_process", { reason: "own" }, "typed"), { reason: "own" });
check("other types are untouched",
  withReasonInPayload("plan_delete", { plan_id: 4 }, "typed"), { plan_id: 4 });

// The overflow-menu shortcut.
check("request body", cardActionRequestBody("force_unlock", 42, " stuck since noon "), {
  request_type: "force_unlock", job_card_id: 42, payload: { reason: "stuck since noon" }, reason: "stuck since noon",
});

// Reading /me.
check("role codes from role_name, strings and envelopes",
  [...roleCodes({ role_name: "qc", roles: ["floor_manager", { code: "planner" }, { role_name: "production_head" }, null] })].sort(),
  ["floor_manager", "planner", "production_head", "qc"]);
check("no /me, no roles", [...roleCodes(null)], []);
check("is_admin flag", meIsAdmin({ is_admin: true }), true);
check("admin role string", meIsAdmin({ roles: ["admin"] }), true);
check("admin envelope", meIsAdmin({ roles: [{ is_admin: true }] }), true);
check("not admin", meIsAdmin({ role_name: "floor_manager", roles: ["floor_manager"] }), false);

// The card menu: the head acts, a floor manager asks, others see neither.
const head = { roles: roles("production_head"), isAdmin: false, isHead: true };
const fm = { roles: roles("floor_manager"), isAdmin: false, isHead: false };
const tl = { roles: roles("team_leader"), isAdmin: false, isHead: false };
const adm = { roles: roles("admin"), isAdmin: true, isHead: false };
check("locked card, head", cardMenuActions({ isLocked: true, status: "locked" }, head), ["force_unlock"]);
check("locked card, floor manager", cardMenuActions({ isLocked: true, status: "locked" }, fm), ["request_force_unlock"]);
check("locked card, admin asks", cardMenuActions({ isLocked: true, status: "locked" }, adm), ["request_force_unlock"]);
check("locked card, team leader", cardMenuActions({ isLocked: true, status: "locked" }, tl), []);
check("running card, head", cardMenuActions({ isLocked: false, status: "in_progress" }, head), ["stop"]);
check("material received, floor manager", cardMenuActions({ isLocked: false, status: "material_received" }, fm), ["request_stop"]);
check("assigned card, nothing to stop", cardMenuActions({ isLocked: false, status: "assigned" }, head), []);
check("completed card", cardMenuActions({ isLocked: false, status: "completed" }, fm), []);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("_amendmentRules: all checks passed");
