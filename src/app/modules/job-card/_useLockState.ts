// C3 — Lock state hook for JC operational forms.
//
// Reads `is_locked`, `locked_reason`, `force_unlocked`, and `status` straight
// off the JobCardDetail payload (already fetched by the parent JC detail page)
// and returns the derived effective lock state.
//
// Effective lock rule mirrors the backend's assert_not_locked (server_replica/
// app/modules/production/services/job_card_v2.py:59) — a JC is OPERATIONALLY
// locked when `is_locked` is true AND `force_unlocked` is false. Once an admin
// force-unlocks the JC, `force_unlocked` flips true and the operational forms
// re-enable even though `is_locked` itself may still read true (the row is
// kept as a historical breadcrumb).
//
// Operational endpoints that 409 with {"error":"locked", ...} are the ones
// gated by this hook:
//   outputs / accounting/consumption / accounting/byproducts /
//   accounting/summary / metal-detection / weight-checks / environment /
//   loss-reconciliation / remarks / qc / shifts / start
// Lifecycle endpoints (PATCH header, DELETE / cancel, force-unlock, sign-off,
// complete, close, dispatch-to-next) are intentionally NOT gated — they keep
// the JC moveable even while locked.

import { useMemo } from "react";
import type { MeResponse, MeRoleEnvelope } from "@/lib/auth";

// Lightweight subset of the JC detail payload the hook needs. Re-declared
// locally (rather than imported from page.tsx) so this module stays free of
// the page's enormous type graph and can be unit-tested in isolation.
export type LockSource = {
  is_locked?: boolean | null;
  locked_reason?: string | null;
  force_unlocked?: boolean | null;
  status?: string | null;
};

export type LockState = {
  /** True when operational forms must be disabled and the banner must show. */
  isLocked: boolean;
  /** Server-supplied human-readable reason. May be null on legacy rows. */
  lockedReason: string | null;
  /** Raw JC status (e.g. "locked", "in_progress"). Surfaced for context only. */
  status: string | null;
  /** True when an admin has force-unlocked — the banner stays informational
   *  but forms re-enable. Useful if a screen wants to render a softer note. */
  forceUnlocked: boolean;
};

export function useLockState(detail: LockSource | null | undefined): LockState {
  return useMemo<LockState>(() => {
    if (!detail) {
      return { isLocked: false, lockedReason: null, status: null, forceUnlocked: false };
    }
    const isLocked = !!detail.is_locked && !detail.force_unlocked;
    return {
      isLocked,
      lockedReason: detail.locked_reason ?? null,
      status: detail.status ?? null,
      forceUnlocked: !!detail.force_unlocked,
    };
  }, [detail]);
}

// The one role gate for Force unlock and Stop, shared by the LockBanner CTA,
// the detail page's ⋮ menu and the list page's row button. Since 2026-12-17
// only the production head may force-unlock or stop a job card — admins and
// floor / plant / inventory managers included no longer (the backend answers
// 403 production_head_required). Everyone else asks for it on the card's
// Amendments tab and the production head's approval does it. Admins do NOT
// count: the role must be held, as the backend's holds_role_strictly checks.
export const PRODUCTION_HEAD = "production_head";

export function isProductionHead(me: MeResponse | null | undefined): boolean {
  if (!me) return false;
  if (me.role_name === PRODUCTION_HEAD) return true;
  const roles = Array.isArray(me.roles) ? me.roles : [];
  for (const r of roles) {
    if (typeof r === "string") {
      if (r === PRODUCTION_HEAD) return true;
    } else if (r && typeof r === "object") {
      const env = r as MeRoleEnvelope;
      if ((env.code ?? env.role_name ?? "") === PRODUCTION_HEAD) return true;
    }
  }
  return false;
}

/** Force unlock (and Stop): the production head only. */
export function userMayForceUnlock(me: MeResponse | null | undefined): boolean {
  return isProductionHead(me);
}

// C3-MED-1 — tiny helper for operational form inputs that need to surface
// the lock banner as their description when disabled. Returns the disabled
// flag, the matching aria-disabled attr, and aria-describedby pointing at
// the banner's stable id (set on LockBanner via `jc-lock-banner-{jcId}`)
// only when the input is actually disabled. Keeps three repetitive props
// in one call site so we don't have to remember to wire them everywhere.
export function lockProps(disabled: boolean, bannerId: string): {
  disabled: boolean;
  "aria-disabled": boolean;
  "aria-describedby": string | undefined;
} {
  return {
    disabled,
    "aria-disabled": disabled,
    "aria-describedby": disabled ? bannerId : undefined,
  };
}

/** Stable DOM id for a JC lock banner. Used by `aria-describedby` on
 *  disabled inputs and by the OverflowMenu's deep-link fallback. */
export function lockBannerId(jcId: number | string): string {
  return `jc-lock-banner-${jcId}`;
}
