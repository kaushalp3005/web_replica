// node src/app/modules/job-card/_useLockState.test.ts
// Force unlock and Stop are the production head's alone (2026-12-17): admins,
// floor / plant / inventory managers ask for them on the Amendments tab.
import { isProductionHead, userMayForceUnlock } from "./_useLockState.ts";
import type { MeResponse } from "@/lib/auth";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const me = (m: Partial<MeResponse>) => m as MeResponse;

check("nobody signed in", userMayForceUnlock(null), false);
check("the production head (role_name)", userMayForceUnlock(me({ role_name: "production_head" })), true);
check("the production head as a second role (string)",
  userMayForceUnlock(me({ role_name: "floor_manager", roles: ["floor_manager", "production_head"] })), true);
check("the production head as a role envelope",
  userMayForceUnlock(me({ role_name: "qc", roles: [{ code: "production_head" }] })), true);
check("an admin without the role does not", userMayForceUnlock(me({ is_admin: true, role_name: "admin", roles: ["admin"] })), false);
for (const r of ["floor_manager", "plant_manager", "inventory_manager", "team_leader"]) {
  check(`${r} does not`, userMayForceUnlock(me({ role_name: r, roles: [r] })), false);
}
check("an admin who also holds the role does", userMayForceUnlock(me({ is_admin: true, roles: ["admin", "production_head"] })), true);
check("isProductionHead is the same gate", isProductionHead(me({ roles: [{ role_name: "production_head" }] })), true);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("_useLockState: all checks passed");
