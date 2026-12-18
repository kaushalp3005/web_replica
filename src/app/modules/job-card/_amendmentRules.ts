// Role and payload rules for maker-checker amendments, mirroring the server
// (backend app/modules/production/router_amendments.py and
// services/amendments_v2.py). The server still enforces every transition; this
// only decides which buttons to show and catches a missing key before the
// round-trip. Plain TS with no runtime imports so node can run its test.

export const PRODUCTION_HEAD = "production_head";

export const MAKER_ROLES: Record<string, ReadonlySet<string>> = {
  one_off_material_add:      new Set(["team_leader"]),
  one_off_material_remove:   new Set(["team_leader"]),
  permanent_bom_add:         new Set(["floor_manager"]),
  permanent_bom_remove:      new Set(["floor_manager"]),
  permanent_bom_qty_change:  new Set(["floor_manager"]),
  plan_delete:               new Set(["planner"]),
  stop_process:              new Set(["floor_manager"]),
  force_unlock:              new Set(["floor_manager"]),
  uom_correction:            new Set(["planner"]),
  ncr_disposition:           new Set(["qc_inspector"]),
  unbalanced_close_override: new Set(["floor_manager"]),
  ega_override:              new Set(["team_leader"]),
};

export const CHECKER1_ROLES: Record<string, ReadonlySet<string>> = {
  one_off_material_add:      new Set(["floor_manager"]),
  one_off_material_remove:   new Set(["floor_manager"]),
  permanent_bom_add:         new Set(["planner"]),
  permanent_bom_remove:      new Set(["planner"]),
  permanent_bom_qty_change:  new Set(["planner"]),
  plan_delete:               new Set(["admin", "production_manager"]),
  // Approving one stops or unlocks the card there and then.
  stop_process:              new Set([PRODUCTION_HEAD]),
  force_unlock:              new Set([PRODUCTION_HEAD]),
  uom_correction:            new Set(["admin"]),
  ncr_disposition:           new Set(["floor_manager"]),
  unbalanced_close_override: new Set(["admin", "production_manager"]),
  ega_override:              new Set(["floor_manager"]),
};

export const CHECKER2_ROLES: Record<string, ReadonlySet<string>> = {
  permanent_bom_add:         new Set(["admin"]),
  permanent_bom_remove:      new Set(["admin"]),
  permanent_bom_qty_change:  new Set(["admin"]),
};

/** Request types only the named checker role may approve; being an admin is not enough. */
export const ROLE_ONLY_CHECKS: ReadonlySet<string> = new Set(["stop_process", "force_unlock"]);

/** Requests that act on one job card when approved, carrying {reason}. */
export const CARD_ACTION_TYPES: ReadonlySet<string> = new Set(["stop_process", "force_unlock"]);

/** Keys each request's payload must carry (amendments_v2._validate_payload). */
export const REQUIRED_KEYS_BY_TYPE: Record<string, readonly string[]> = {
  one_off_material_add:      ["material_sku_name", "qty_kg", "uom"],
  one_off_material_remove:   ["material_sku_name"],
  permanent_bom_add:         ["material_sku_name", "qty_per_unit", "uom", "item_type"],
  permanent_bom_remove:      ["bom_line_id"],
  permanent_bom_qty_change:  ["bom_line_id", "new_qty"],
  plan_delete:               ["plan_id"],
  stop_process:              ["reason"],
  force_unlock:              ["reason"],
  uom_correction:            ["sku_id", "new_uom_kg"],
  ncr_disposition:           ["output_id", "disposition"],
  unbalanced_close_override: ["balance_diff_kg"],
  ega_override:              ["material_sku_name", "ega_kg"],
};

function holdsAny(allowed: ReadonlySet<string> | undefined, myRoles: ReadonlySet<string>): boolean {
  if (!allowed) return false;
  for (const r of allowed) if (myRoles.has(r)) return true;
  return false;
}

export function mayPropose(requestType: string, myRoles: ReadonlySet<string>, isAdmin: boolean): boolean {
  return isAdmin || holdsAny(MAKER_ROLES[requestType], myRoles);
}

/** Whether this user may approve or reject a request at its current stage. */
export function mayApprove(
  requestType: string,
  status: string,
  myRoles: ReadonlySet<string>,
  isAdmin: boolean,
): boolean {
  const table = status === "pending_review" ? CHECKER1_ROLES
    : status === "pending_final" ? CHECKER2_ROLES
    : null;
  if (!table) return false;
  const adminCounts = isAdmin && !ROLE_ONLY_CHECKS.has(requestType);
  return adminCounts || holdsAny(table[requestType], myRoles);
}

export function missingPayloadKeys(requestType: string, payload: Record<string, unknown>): string[] {
  return (REQUIRED_KEYS_BY_TYPE[requestType] ?? []).filter((k) => !(k in payload));
}

/** Stop / force-unlock requests carry the form's reason in their payload too. */
export function withReasonInPayload(
  requestType: string,
  payload: Record<string, unknown>,
  reason: string,
): Record<string, unknown> {
  if (!CARD_ACTION_TYPES.has(requestType) || "reason" in payload) return payload;
  return { ...payload, reason: reason.trim() };
}

/** Body for POST /api/v1/production/amendments from the job card's menu. */
export function cardActionRequestBody(
  requestType: "force_unlock" | "stop_process",
  jobCardId: number,
  reason: string,
) {
  const r = reason.trim();
  return { request_type: requestType, job_card_id: jobCardId, payload: { reason: r }, reason: r };
}

// ── Reading /me (role_name, plain role strings, or role envelopes) ───────

type MeLike = {
  role_name?: unknown;
  is_admin?: unknown;
  roles?: unknown;
} | null | undefined;

export function roleCodes(me: MeLike): Set<string> {
  const codes = new Set<string>();
  if (!me) return codes;
  if (typeof me.role_name === "string" && me.role_name) codes.add(me.role_name);
  for (const r of Array.isArray(me.roles) ? me.roles : []) {
    if (typeof r === "string") { if (r) codes.add(r); continue; }
    if (r && typeof r === "object") {
      const o = r as { code?: unknown; role_name?: unknown };
      const c = String(o.code ?? o.role_name ?? "");
      if (c) codes.add(c);
    }
  }
  return codes;
}

export function meIsAdmin(me: MeLike): boolean {
  if (!me) return false;
  if (me.is_admin === true) return true;
  return (Array.isArray(me.roles) ? me.roles : []).some((r) => {
    if (typeof r === "string") return r === "admin";
    if (!r || typeof r !== "object") return false;
    const o = r as { is_admin?: unknown; code?: unknown; role_name?: unknown };
    return o.is_admin === true || String(o.code ?? o.role_name ?? "") === "admin";
  });
}

// ── The job card's ⋮ menu ─────────────────────────────────────────────────

/** Statuses the server stops a card from (job_card_v2.stop_job_card). */
export const STOPPABLE_STATUSES: ReadonlySet<string> = new Set(["material_received", "in_progress"]);

export type CardMenuAction = "force_unlock" | "request_force_unlock" | "stop" | "request_stop";

/** The production head unlocks and stops; anyone who may raise the request asks for it. */
export function cardMenuActions(
  card: { isLocked: boolean; status: string },
  who: { roles: ReadonlySet<string>; isAdmin: boolean; isHead: boolean },
): CardMenuAction[] {
  const out: CardMenuAction[] = [];
  if (card.isLocked) {
    if (who.isHead) out.push("force_unlock");
    else if (mayPropose("force_unlock", who.roles, who.isAdmin)) out.push("request_force_unlock");
  }
  if (STOPPABLE_STATUSES.has(card.status)) {
    if (who.isHead) out.push("stop");
    else if (mayPropose("stop_process", who.roles, who.isAdmin)) out.push("request_stop");
  }
  return out;
}
