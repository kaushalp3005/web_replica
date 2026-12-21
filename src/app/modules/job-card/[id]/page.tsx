"use client";

// Job card detail. Two fetches run in parallel: the full detail row from
// /job-cards-v2/{id} (rich sectioned payload — header + rm_indents + pm_indents
// + outputs + shift_log + sign_offs + bom_lines + consumption_lines + qc) and
// the stage chain from /job-cards-v2/{id}/chain.
//
// The Accounting + Quality forms below mirror the Android tabs:
//   OutputAccountingFragment → POST /outputs (single big body)
//   QualityFragment          → chained POSTs per check type
// Field set + categories + computed Process Loss % match the fragments line
// for line so the operator sees the same form on web as on mobile.

import { Fragment, type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import {
  consumptionStateFromDetail,
  balanceStateFromDetail,
  rejectionsFromDetail,
  controlSampleFromDetail,
  pmVarianceFromDetail,
  additivesFromDetail,
  clearedConsumptionKeys,
  clearedRejections,
  type PmVarianceState,
  type RejectionRow,
} from "./outputAccounting";
import { useParams, useRouter } from "next/navigation";
import { apiFetch, readApiErrorMessage } from "@/lib/auth";
import { useHasPermission, useHasRole, useIsAdmin, useMe, useRequireAuth, useUserInitial } from "@/lib/user";
import { WEIGHT_SAMPLE_COUNT } from "@/lib/constants";
import { allowedDifferenceKg, isWithinBalance, toleranceFraction } from "@/lib/job-card-balance";
import { cleanReason, completeAnywayPrompt, MIN_REASON_LEN, readOverrideOffer } from "@/lib/job-card-override";
import { REFRESH_RETRY_MS, refreshFailureView } from "@/lib/job-card-refresh";
import { unsavedPrompt } from "@/lib/job-card-unsaved";
import { distributeSummary, sentOnNote } from "@/lib/job-card-handoff";
import { closeConfirmMessage, completedCardPlan, dispatchPrefill, kgText, readDispatchQty } from "@/lib/job-card-send-on";
import { cancelBatchConfirm, cancelBatchOffered, openBatchConfirm, openBatchOffered } from "@/lib/job-card-batch";
import { lifecycleHint, refusalCode, savedButOpenNote, upstreamCard, waitingText } from "@/lib/job-card-guidance";
import { boxedFg, calculatedConsumption, followsCalculation, qtyText, type BatchBoxes } from "@/lib/job-card-calculated";
import { classifyProcess, classifySteps, isPmBearingStage, STAGE_CREATE_WIP } from "@/lib/processCatalog";
import { friendlyApiError } from "@/lib/apiErrors";
import { tickedFrom, tickNote, type Tick } from "@/lib/job-card-wip-checklist";
import { hasBomChanges, type BomChanges } from "@/lib/job-card-bom-rules";
import { BackLink } from "@/components/BackLink";
import { LockBanner, WaitingOnContext } from "../_LockBanner";
import { isProductionHead, lockBannerId, useLockState } from "../_useLockState";
import { cardActionRequestBody, cardMenuActions, meIsAdmin, roleCodes } from "../_amendmentRules";
// C10 / C11 (Wave 4) — canonical role-gated action button + amendments tab.
import { ActionButton, LockableButton } from "../_ActionButton";
import { AmendmentsTab } from "../_AmendmentsTab";
import { RawMaterialTab, BoxScanPanel } from "./_RawMaterialTab";
import { rmArticleOptions } from "@/lib/box-scan";
import { MaterialAllocationTab } from "./_MaterialAllocationTab";
import { rollupByArticle, matchIssues, varianceBaseline, type ArticleIssue, type VarianceBaseline } from "@/lib/scanRollup";
import { boxingState, rollupBoxesByBatch, type BoxingBatch } from "@/lib/job-card-boxing";
import { SfgProducedBoxes, type BatchOpt, type BoxOutput } from "./_SfgProducedBoxes";
import { OutputBreakdown } from "./_OutputBreakdown";
import { EditHeaderDialog, HEADER_PATCHABLE_STATUSES, ManageQualityRowsDialog } from "./_JcDialogs";
import type { BoxLabelContext } from "./boxLabel";
import { cartonCustomerOf } from "@/lib/carton-labels";
import { CartonStickerPanel } from "./_CartonStickerPanel";
import { isPackingStage, packingDisplayName } from "@/lib/job-card-packing-name";
// W4-MED-3/M10 — single subscription via context (see _UserContext.tsx).
import { UserProvider } from "../_UserContext";

// ── Types ─────────────────────────────────────────────────────────────────

type ChainStep = {
  job_card_id: number;
  job_card_number: string | null;
  step_number: number;
  process_name: string | null;
  stage: string | null;
  factory: string | null;
  floor: string | null;
  status: string | null;
  input_kind: string | null;
  output_kind: string | null;
  input_code: string | null;   // SFG#### opened by this step (Slice 3 seam)
  output_code: string | null;  // SFG#### produced by this step (Slice 3 seam)
  planned_qty_kg: number | null;
  carried_qty_kg: number | null;
  dispatched_to_next_kg: number | null;
  prev_job_card_id: number | null;
  next_job_card_id: number | null;
  start_time: string | null;
  end_time: string | null;
  is_current: boolean;
};

// Field names match the actual /job-cards-v2/{id} response — see
// job_card_v2.get_job_card. The sectioned shape (section_1_product etc.) is
// the v1-compat mirror the Android detail screen reads from.
type BomLine = {
  bom_line_id: number | null;
  line_number?: number | null;
  material_sku_name: string;
  // Canonical set: 'RM' | 'PM' | 'SFG' | 'FG' (case-normalised to UPPERCASE in
  // the `articles` memo). SFG = a Semi-Finished/WIP intermediate carried between
  // stages (item_type='sfg' in all_sku, Slice 1). Treated on the canonical-input
  // (non-PM) side by the mass-balance predicates, same as RM.
  item_type: string | null;
  uom?: string | null;
  quantity_per_unit?: number | null;
  loss_pct?: number | null;
  godown?: string | null;
  /** An article added to this job card (job_card_bom_change) — no BOM line. */
  added?: boolean;
  /** An added article's real type ('rm' | 'pm' | 'fg' | 'sfg'); item_type is its
   *  accounting kind, so an added FG / SFG says item_type 'rm' (spec Addendum A). */
  article_type?: string | null;
  change_id?: number | null;
  sku_id?: number | null;
  required_qty?: number | null;
  required_unit?: string | null;
};

type IndentLine = {
  bom_line_id?: number | null;
  material_sku_name?: string | null;
  required_qty?: number | string | null;
  issued_qty?: number | string | null;
  consumed_qty?: number | string | null;
  uom?: string | null;
  status?: string | null;
  [k: string]: unknown;
};

type ConsumptionLine = {
  consumption_id?: number | null;
  bom_line_id?: number | null;
  material_sku_name?: string | null;
  input_kind?: string | null;
  uom?: string | null;
  issued_qty?: number | string | null;
  actual_consumed_qty?: number | string | null;
  return_qty?: number | string | null;
  variance?: number | string | null;
  remarks?: string | null;
};

type BalanceMaterialRow = {
  balance_id?: number | null;
  bom_line_id?: number | null;
  material_id?: number | null;
  material_name?: string | null;
  balance_type?: string | null;
  qty_kg?: number | string | null;
  remarks?: string | null;
};

type ByproductRow = {
  byproduct_id?: number | null;
  category?: string | null;
  qty_kg?: number | string | null;
  uom?: string | null;
  remarks?: string | null;
  // Migration 034 — article attribution. NULL for non-attributable
  // categories (control_sample, pm_*, dust, etc.).
  material_name?: string | null;
  bom_line_id?: number | null;
};

// Additive consumption row as returned by the server in detail.additives.
// Mirrors the row shape persisted to job_card_additive_consumption_v2.
type AdditiveServerRow = {
  additive_id?: number | null;
  /** all_sku.particulars when picked from the catalog dropdown. */
  sku_name?: string | null;
  /** Free-text name when sku_name is null ("Others" path). */
  material_name?: string | null;
  qty_kg?: number | string | null;
  remarks?: string | null;
};

type AnnexureRow = Record<string, unknown>;

type JobCardDetail = {
  job_card_id: number;
  job_card_number: string | null;
  status: string | null;
  fg_sku_name: string | null;
  customer_name: string | null;
  batch_number: string | null;
  planned_qty_kg: number | string | null;
  planned_qty_units: number | string | null;
  uom: string | null;
  factory: string | null;
  floor: string | null;
  entity: string | null;
  stage: string | null;
  process_name: string | null;
  step_number: number | null;
  plan_id: number | null;
  input_kind: string | null;
  output_kind: string | null;
  input_code: string | null;   // SFG#### this stage consumes (Slice 3 seam)
  output_code: string | null;  // SFG#### this stage produces (Slice 3 seam)
  start_time: string | null;
  end_time: string | null;
  total_time_min: number | string | null;
  assigned_to_team_leader: string | null;
  team_members: string[] | null;
  // Lock + chain navigation. Needed by ActionBar to decide whether to render
  // START vs DISPATCH-TO-NEXT vs CLOSE, mirroring JobCardDetailActivity.updateActionButton.
  // `locked_reason` powers the C3 LockBanner shown above every operational
  // form section (string returned by the server; null on legacy rows).
  is_locked?: boolean | null;
  locked_reason?: string | null;
  force_unlocked?: boolean | null;
  next_job_card_id?: number | null;
  prev_job_card_id?: number | null;
  dispatched_to_next_kg?: number | string | null;
  /** kg this stage made but hasn't sent on, by the server's own dispatch / close
   *  rule (0 on the last stage). Absent from older servers. */
  remaining_to_send_kg?: number | string | null;
  // Set on cards created by a cross-product process merge. The terminal process
  // card (output_kind SFG/WIP + next_job_card_id NULL) fans its output out to
  // every member packaging via POST .../dispatch-group.
  process_group_id?: number | null;
  so_numbers?: string[] | null;
  primary_so_number?: string | null;

  section_1_product?: {
    so_numbers?: string[] | null;
    so_number?: string | null;
    so_date?: string | null;
    business_unit?: string | null;
    pack_size_kg?: number | null;
    bom_version?: number | null;
    net_wt_per_unit_kg?: number | null;
    expected_units?: number | null;
    batch_size_kg?: number | null;
    [k: string]: unknown;
  };
  section_5_output?: {
    fg_actual_kg?: number | string | null;
    fg_actual_units?: number | null;
    process_loss_kg?: number | string | null;
    process_loss_remark?: string | null;
    rm_consumed_kg?: number | string | null;
    yield_pct?: number | string | null;
    created_at?: string | null;
  } | null;

  // C3-CRIT-2 + C3-H3 — the backend now surfaces the BOM-header's
  // allowed_balance_tolerance_pct on the JC detail payload (server default
  // 0.001 = 0.1 %, NOT the 0.5 % that the live-preview hardcoded before this
  // fix) along with the canonical R9 summary row written by
  // jc_accounting_v2.save_accounting. We re-fetch this block after a save
  // so the SummaryCard renders server-authoritative numbers; before the
  // first save, the live preview reproduces the server formulas locally.
  accounting?: {
    allowed_balance_tolerance_pct?: number | null;
    carried_in_kg?: number | string | null;
    // Authoritative R9 percentages written by the server. When present we
    // prefer these over the live-preview math.
    process_loss_pct?: number | string | null;
    invisible_loss_pct?: number | string | null;
    total_loss_pct?: number | string | null;
    other_loss_pct?: number | string | null;
    rejection_pct?: number | string | null;
    offgrade_pct?: number | string | null;
    ega_loss_pct?: number | string | null;
    balance_diff_kg?: number | string | null;
    balance_diff_pct?: number | string | null;
    is_balanced?: boolean | null;
    [k: string]: unknown;
  } | null;
  /** Migration 049: per-batch accounting rows. One entry per existing
   *  job_card_accounting_v2 row tagged with this JC. The SummaryCard's
   *  per-batch collapsibles read the matching row (by batch_id) so each
   *  batch's saved IS_BALANCED + percentages render directly without
   *  recomputing from the JC-level roll-up. NULL batch_id rows are
   *  pre-049 legacy rows kept under the COALESCE-0 sentinel. */
  accounting_per_batch?: Array<{
    batch_id?: number | null;
    is_balanced?: boolean | null;
    balance_difference_qty?: number | string | null;
    total_input_qty?: number | string | null;
    output_qty?: number | string | null;
    process_loss_qty?: number | string | null;
    wastage_qty?: number | string | null;
    extra_give_away_qty?: number | string | null;
    offgrade_total_qty?: number | string | null;
    control_sample_qty?: number | string | null;
    balance_material_qty?: number | string | null;
    process_loss_pct?: number | string | null;
    ega_loss_pct?: number | string | null;
    invisible_loss_pct?: number | string | null;
    total_loss_pct?: number | string | null;
    offgrade_pct?: number | string | null;
    rejection_pct?: number | string | null;
    allowed_balance_tolerance_pct?: number | null;
    [k: string]: unknown;
  }> | null;

  /** Qty carried in from the previous stage (only > 0 for stages 2+). Used
   *  by the server's loss formulas as part of `total_input = rm_issued +
   *  carried_in` — see jc_accounting_v2.save_accounting. */
  carried_qty_kg?: number | string | null;

  /** G4 — Bar-Line Process override. The backend surfaces these on the JC
   *  detail payload for bar-line VA products whose richer routing comes from
   *  the `Bar Line Process` string. `bar_line_process` is that full routing
   *  string; `bar_line_routed` flips TRUE once the G4 override actually rebuilt
   *  this FG's route from it. Both are ADDITIVE + OPTIONAL — they may be absent
   *  at runtime (built in a parallel backend slice), so every consumer must
   *  treat them defensively and render nothing when they're missing. */
  bar_line_process?: string | null;
  bar_line_routed?: boolean;

  rm_indents?: IndentLine[];
  pm_indents?: IndentLine[];
  outputs?: Array<Record<string, unknown>>;
  shift_log?: Array<Record<string, unknown>>;
  sign_offs?: Array<Record<string, unknown>>;
  bom_lines?: BomLine[];
  /** Per-job-card BOM changes (migration 115); null before it. */
  bom_changes?: BomChanges | null;
  consumption_lines?: ConsumptionLine[];
  balance_materials?: BalanceMaterialRow[];
  byproducts?: ByproductRow[];
  /** Additive consumption rows — data-keeping only.  See
   *  job_card_additive_consumption_v2 + jc_additives_v2 service.  Not
   *  counted in the conservation identity. */
  additives?: AdditiveServerRow[];
  qc?: Record<string, unknown> | null;
  /** Create-WIP checklist ticks, {"<step job card id>": {by, at}} (migration 150). */
  wip_checklist?: unknown;

  annexure_a_b_metal_detection?: AnnexureRow[];
  annexure_b_weight_checks?: AnnexureRow[];
  annexure_c_environment?: AnnexureRow[];
  annexure_d_loss_reconciliation?: AnnexureRow[];
  annexure_e_remarks?: AnnexureRow[];
};

// Tab order + labels mirror JobCardPagerAdapter.TAB_TITLES on Android:
//   Stage Chain · Overview · Output & Accounting · Quality · Sign-offs · Remarks
// Materials + Shifts (which existed on the web prototype) intentionally don't
// have Android counterparts; the equivalent info lives inside Accounting
// (BOM articles, consumption) and the toolbar/header time strip respectively.
type TabKey = "chain" | "allocation" | "rawmaterial" | "overview" | "accounting" | "quality" | "signoffs" | "remarks" | "sfgboxes" | "amendments";

// `short` is the label the strip shows below md, where nine full labels add up
// to roughly 900 px of scroller in a 360 px window. Only the long ones need
// one; the rest fall back to `label`.
const TABS: { key: TabKey; label: string; short?: string }[] = [
  { key: "chain",      label: "Stage Chain", short: "Chain" },
  { key: "overview",   label: "Overview" },
  // What the job card's own floor holds (Stock Take), BOM articles first.
  { key: "allocation", label: "Material allocation and requisition", short: "Allocation" },
  { key: "rawmaterial", label: "Raw Material" },
  { key: "accounting", label: "Accounting" },
  // Closing needs the Production Head's sign-off, so it sits right after
  // Accounting — as the 8th tab it was off-screen on a phone (2026-10-26).
  { key: "signoffs",   label: "Sign-offs" },
  // Printing follows accounting in the flow, so it sits beside it.
  { key: "sfgboxes",   label: "Boxes printing", short: "Boxes" },
  { key: "quality",    label: "Quality" },
  { key: "remarks",    label: "Remarks" },
  // Back since 2026-12-17: force unlock and stop requests wait here for the
  // production head's approval.
  { key: "amendments", label: "Amendments", short: "Requests" },
];

const STATUS_STYLES: Record<string, { bg: string; fg: string; ring: string }> = {
  locked:            { bg: "#fdf3f1", fg: "#b1361e", ring: "#f0c7be" },
  unlocked:          { bg: "#f4f4f4", fg: "#414d5c", ring: "#d5dbdb" },
  assigned:          { bg: "#fbeced", fg: "#9a393e", ring: "#e6bcbe" },
  material_received: { bg: "#eaf3ff", fg: "#9a393e", ring: "#bbd9f3" },
  in_progress:       { bg: "#eaf3ff", fg: "#9a393e", ring: "#bbd9f3" },
  completed:         { bg: "#eaf6ed", fg: "#1d8102", ring: "#b6dbb1" },
  closed:            { bg: "#f0eef8", fg: "#5752c4", ring: "#d2cef0" },
  cancelled:         { bg: "#f4f4f4", fg: "#687078", ring: "#d5dbdb" },
};

// Lifecycle lock — fields on Output & Accounting / Quality / Remarks are
// uneditable until the operator clicks START (status flips to in_progress).
// Returns true for the pre-start statuses, false for in_progress/completed/
// closed/cancelled. The "closed"/"cancelled" terminal states have their own
// lock semantics via lock.isLocked + admin override; this predicate is only
// concerned with the START gate.
function isLifecycleLocked(status: string | null | undefined): boolean {
  if (!status) return true;
  return status === "locked"
      || status === "unlocked"
      || status === "assigned"
      || status === "material_received";
}

// Factory for a blank off-grade row. Centralised so the default seed,
// the "+ Add another" handler, and any future reset code all start from
// the same shape (and adding a new field on RejectionRow updates one
// place instead of three).
function BLANK_REJECTION_ROW(): RejectionRow {
  return { category: "", bomLineId: null, materialName: "", qty: "", remarks: "" };
}

// ── Additives: data-keeping consumption for fully-consumed seasoning ──
//
// Operators record Salt / Sugar / Citric Acid / Oils / Cayenne Pepper /
// Gum Powder etc. that go INTO the batch but produce zero leftover. The
// rows are written to job_card_additive_consumption_v2 and surfaced in
// the Accounting Summary as a separate "Additives" total — they do NOT
// feed the conservation identity (would otherwise create false unbalance
// because there's no matching output column).
//
// A row uses either:
//   • sku_name   — picked from the additive dropdown (driven by all_sku
//                  particulars that match additive name patterns)
//   • custom_name — free-text when the operator selects "Others"
type AdditiveRow = {
  /** Selected from the dropdown.  "_other" is a sentinel meaning "use
   *  custom_name".  Empty string = nothing picked yet. */
  sku_name: string;
  /** Filled only when sku_name === "_other".  Surfaces in the saved
   *  row's material_name column. */
  custom_name: string;
  qty: string;
  remarks: string;
};

function BLANK_ADDITIVE_ROW(): AdditiveRow {
  return { sku_name: "", custom_name: "", qty: "", remarks: "" };
}

// Canonical additive category labels. Used both for the dropdown
// fallback (when no SKUs come back from /sku-lookup yet) and as the
// search seed when the page mounts.  The frontend issues one
// /sku-lookup search per category and unions the results into a
// deduped, sorted list of options.
const ADDITIVE_CATEGORIES = [
  "Salt",
  "Sugar",
  "Gum Powder",
  "Citric Acid",
  "Oil",
  "Cayenne Pepper",
  "Pepper",
] as const;

// ── R10 — per-batch summary computation ──────────────────────────────
// Module-scope helper used by AccountingSummaryCard's per-batch
// breakdown + the total roll-up. Mirrors the in-component `summary`
// useMemo but sources from the persisted detail arrays filtered by
// batch_id (instead of from live form state), so closed batches show
// snapshot-accurate values regardless of which batch is currently
// selected for editing. Also tolerant of nulls: a freshly-opened
// batch with no saved data returns zeros across the board.
type BatchSummaryArticle = {
  bom_line_id: number | null;
  material_sku_name: string;
  item_type: string;
  uom: string;
};
function _num(v: unknown): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : 0;
}
function computeBatchSummary(
  batch: BatchRow,
  detail: JobCardDetail,
  articles: BatchSummaryArticle[],
): SummaryCardData {
  const batchId = batch.batch_id;
  // Migration 049 — every numeric field shown in the per-batch summary
  // (kg + percentages + IS_BALANCED) is derived from local state inside
  // this function: BatchRow snapshot (kg buckets) + detail rows filtered
  // by batch_id (consumption / byproducts / balance). NEVER mix in
  // server-stored percentages from accounting_per_batch — pre-049 the
  // server row was JC-level, so any per-batch percentages it carries
  // are leaked from whichever batch saved last. The screenshot symptom
  // was "Process Loss 0.00 kg | 6.00%" caused by exactly that mismatch.
  //
  // For batches saved AFTER migration 049 the saved percentages would
  // agree with the local recompute anyway (kg and pct were written from
  // the same form state in the same save). Trusting the local recompute
  // is then equivalent — but guarantees self-consistency on legacy data
  // too, where the saved pct may belong to a different batch.
  //
  // accounting_per_batch is still surfaced on the JobCardDetail type so
  // callers that want the raw server snapshot (e.g. debugging tools)
  // can read it; computeBatchSummary just doesn't use it.
  // Consumption rows (PM excluded — they don't convert into FG mass).
  const consumption = consumptionStateFromDetail(detail.consumption_lines, batchId, articles);
  const articleByKey = new Map<string, BatchSummaryArticle>();
  for (const a of articles) {
    const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
    articleByKey.set(key, a);
  }
  const isRmKey = (k: string) => {
    const a = articleByKey.get(k);
    return a ? (a.item_type || "").toUpperCase() !== "PM" : true;
  };
  const rmConsumedKg = Object.entries(consumption).reduce(
    (s, [k, v]) => s + (isRmKey(k) ? _num(v) : 0),
    0,
  );
  // Balance materials — "returned to store". PM (pcs) is packaging; it never
  // enters the kg balance, so only RM articles sum in (mirrors rmConsumedKg).
  const balance = balanceStateFromDetail(detail.balance_materials, batchId, articles);
  const balTotal = Object.entries(balance).reduce((s, [k, v]) => s + (isRmKey(k) ? _num(v) : 0), 0);
  // Off-grade (excluding wastage and control_sample) + wastage
  const rejections = rejectionsFromDetail(detail.byproducts, detail.balance_materials, batchId);
  const offgradeTotal = rejections.reduce(
    (s, r) => s + (r.category !== "wastage" ? _num(r.qty) : 0),
    0,
  );
  const wastageTotal = rejections.reduce(
    (s, r) => s + (r.category === "wastage" ? _num(r.qty) : 0),
    0,
  );
  // Additives — data-keeping; do NOT participate in the conservation
  // identity (no matching output column).
  const addRows = additivesFromDetail(detail.additives, batchId);
  const additivesKg = addRows.reduce((s, a) => s + _num(a.qty), 0);
  // Control sample
  const ctrlSample = _num(
    controlSampleFromDetail(detail.byproducts, detail.balance_materials, batchId),
  );
  // Batch-row stored fields (canonical snapshot for closed batches;
  // null for open batches → treated as 0).
  const fgOutKg = _num(batch.fg_actual_kg) || _num(batch.produced_qty_kg);
  const rawProcessLoss = _num(batch.process_loss_kg);
  const lossKg = rawProcessLoss + wastageTotal;
  const egaKg = _num(batch.extra_give_away_qty);
  // Per-batch input claim → falls back to summed consumption when the
  // operator opened the batch without entering an input qty.
  const claimedInput = _num(batch.input_qty_kg);
  const totalInput = claimedInput > 0 ? claimedInput : rmConsumedKg;
  const inputBasis: SummaryCardData["inputBasis"] =
    claimedInput > 0 ? "indent" : rmConsumedKg > 0 ? "consumption" : "none";
  // Conservation identity + balance check
  const totalAccounted =
    fgOutKg + rawProcessLoss + balTotal + offgradeTotal + ctrlSample + wastageTotal + egaKg;
  const balanceDiffSrv = batch.balance_difference_qty;
  const balanceDiffComputed = totalInput > 0 ? totalInput - totalAccounted : null;
  // Prefer server-stored value (set on close), compute live for open.
  const balanceDiff = balanceDiffSrv != null
    ? _num(balanceDiffSrv)
    : balanceDiffComputed;
  const balanceDiffPct = balanceDiff != null && totalInput > 0
    ? Math.abs(balanceDiff / totalInput) * 100
    : null;
  // The server's rule and the BOM's tolerance — not a screen-only 50 g / 0.10 %
  // (that said "balanced" on small batches the server then refused).
  const tolFrac = toleranceFraction(detail.accounting?.allowed_balance_tolerance_pct);
  const isBalanced = batch.is_balanced != null
    ? batch.is_balanced
    : isWithinBalance(balanceDiff, totalInput, tolFrac);
  // Loss percentages — denominator is FG output (operator rule).
  const denom = fgOutKg;
  const pct = (n: number) => denom > 0 ? (n / denom) * 100 : null;
  return {
    rmConsumedKg,
    fgOutKg,
    egaKg,
    additivesKg,
    lossKg,
    balTotal,
    offgradeTotal,
    ctrlSample,
    processLossPct: pct(lossKg),
    egaLossPct: denom > 0 && egaKg > 0 ? (egaKg / denom) * 100 : null,
    invisibleLossPct: denom > 0 ? ((lossKg + egaKg) / denom) * 100 : null,
    totalLossPct: denom > 0 ? ((lossKg + egaKg + offgradeTotal) / denom) * 100 : null,
    offgradePct: pct(offgradeTotal),
    balanceDiff,
    balanceDiffPct,
    isBalanced,
    tolerancePct: tolFrac * 100,
    allowedKg: balanceDiff != null ? allowedDifferenceKg(totalInput, tolFrac) : null,
    inputBasis,
  };
}

// The RM/PM consumption catalogue computeBatchSummary keys against (RM vs PM
// classification). Derived from the JC's BOM (falling back to indents), with the
// SFG/WIP input line dropped on producer stages (it's the OUTPUT there, not a
// consumable). Extracted so the Boxes tab can drive the same live accounting the
// Accounting tab does, from the one detail object both tabs already share.
function computeArticles(detail: JobCardDetail): BatchSummaryArticle[] {
  const bom = detail.bom_lines ?? [];
  let out: BatchSummaryArticle[];
  // With BOM changes the server has already built the list (falling back to the
  // indents itself if the BOM had no lines); an empty list then means every
  // article was removed, so never fall back here.
  if (bom.length > 0 || hasBomChanges(detail.bom_changes)) {
    out = bom.map((b) => ({
      bom_line_id: b.bom_line_id,
      material_sku_name: b.material_sku_name,
      item_type: (b.item_type || "RM").toUpperCase(),
      uom: b.uom || "kg",
    }));
  } else {
    out = [];
    for (const r of detail.rm_indents ?? []) out.push({ bom_line_id: r.bom_line_id ?? null, material_sku_name: r.material_sku_name ?? "Unknown", item_type: "RM", uom: r.uom || "kg" });
    for (const p of detail.pm_indents ?? []) out.push({ bom_line_id: p.bom_line_id ?? null, material_sku_name: p.material_sku_name ?? "Unknown", item_type: "PM", uom: p.uom || "kg" });
  }
  const isProducer = ["SFG", "WIP"].includes((detail.output_kind ?? "").toUpperCase());
  if (isProducer) out = out.filter((a) => a.item_type !== "SFG" && a.item_type !== "WIP");
  return out;
}

// Off-Grade categories (renamed from "Rejection" per operator) — mirror
// OutputAccountingFragment.REJ_KEYS / REJ_LABELS. R10/C6 — control_sample
// is no longer an off-grade category; it has a dedicated "QC Sample" input
// on Output & Accounting that wires to byproducts (category='control_sample')
// directly.
const REJECTION_OPTIONS: { value: string; label: string }[] = [
  { value: "",                label: "— Select —" },
  { value: "tukda",           label: "Tukda (Broken)" },
  { value: "damaged",         label: "Damaged" },
  { value: "black_stained",   label: "Black Stained" },
  { value: "without_shell",   label: "Without Shell / Kernels" },
  { value: "empty_shells",    label: "Empty Shells" },
  { value: "dust",            label: "Dust" },
  { value: "rejection",       label: "Rejection" },
  // C3-H3 — wastage is a recognised byproduct bucket on the server
  // (jc_accounting_v2 routes it the same way as rejection / off-grade for
  // loss-pct accounting). Surfacing it here so operators don't have to
  // pick "Other" + free-text a wastage remark.
  { value: "wastage",         label: "Wastage" },
  { value: "other",           label: "Other" },
];

// ── ONE definition of "this card can handle packaging material" ────────────
// Every PM surface keys off this: the Material Consumption grid, the PM
// store-return list, the PM Variance panel and Extra Giveaway. Mirrored
// server-side by job_card_v2.is_pm_bearing_stage, so the client never renders
// an input the server will reject — previously the EGA field was offered on
// 119 cards where the server refused the row.
//
// (The narrow isPackingStageJc that used to sit here only gated a batch-name
// requirement on Open Batch. That requirement is gone — every batch gets its
// auto-generated 8-digit code — so the helper went with it.)
type PmStageFields = {
  process_name?: string | null;
  stage?: string | null;
  output_kind?: string | null;
};
function isPmStageJc(d: PmStageFields): boolean {
  return isPmBearingStage(d.process_name, d.stage)
    || (d.output_kind ?? "").toUpperCase() === "FG";
}

// R11/C7 — PM variance categories. The backend's R11 work persists each of
// these as a byproducts row with category=pm_*; UoM is one of PCS/NOS/ROLL/
// SETS/BUNDLE (no KGS — PM variance is always counted, never weighed).
const PM_VARIANCE_CATEGORIES: { key: string; label: string }[] = [
  { key: "pm_torn",      label: "Torn" },
  { key: "pm_damaged",   label: "Damaged" },
  { key: "pm_misprint",  label: "Misprint" },
  { key: "pm_rejection", label: "Rejection" },
  { key: "pm_wasted",    label: "Wasted" },
];

const PM_VARIANCE_UOMS = ["PCS", "NOS", "ROLL", "SETS", "BUNDLE"] as const;

// R12/C8 — roles allowed to tick the QC Verification Passed checkbox. Mirrors
// the server-side gating on the /sign-off endpoint when role='qc_inspector'.
//
// W3-HIGH-3 — admin detection now matches the cost-gate pattern (see
// lib/cost-gate.ts extractRoleName): a role envelope can carry
// `is_admin: true` in addition to / instead of `code === 'admin'`.
// Without this an admin user whose `/me` payload only flagged the
// per-role envelope (but not the top-level is_admin) failed the QC gate
// and couldn't tick QC Verification Passed.
type MeShape = {
  is_admin?: boolean;
  role_name?: string;
  roles?: (string | { code?: string; role_name?: string; is_admin?: boolean })[];
};

function userIsAdmin(me: MeShape | null): boolean {
  if (!me) return false;
  if (me.is_admin === true) return true;
  const rs = Array.isArray(me.roles) ? me.roles : null;
  if (!rs) return false;
  return rs.some((r) => {
    if (typeof r === "string") return r === "admin";
    if (r?.is_admin === true) return true;
    const code = r?.code ?? r?.role_name ?? "";
    return code === "admin";
  });
}

function userIsQcOrAdmin(me: MeShape | null): boolean {
  if (!me) return false;
  if (userIsAdmin(me)) return true;
  if (me.role_name === "qc_inspector") return true;
  const rs = Array.isArray(me.roles) ? me.roles : null;
  if (!rs) return false;
  for (const r of rs) {
    const code = typeof r === "string" ? r : (r?.code ?? r?.role_name ?? "");
    if (code === "qc_inspector") return true;
  }
  return false;
}

const METAL_CHECK_TYPES: { value: string; label: string }[] = [
  { value: "pre_packaging",  label: "Pre-packaging" },
  { value: "post_packaging", label: "Post-packaging" },
];

const ENV_PARAMS: { key: string; label: string }[] = [
  { key: "brine_salinity", label: "Brine Salinity" },
  { key: "temp",           label: "Temperature" },
  { key: "humidity",       label: "Humidity" },
  { key: "magnet",         label: "Magnet Check" },
];

// Aliased from @/lib/constants.WEIGHT_SAMPLE_COUNT — kept as a const here
// so the JSX label stays short ("Samples ({WEIGHT_SAMPLES})").
const WEIGHT_SAMPLES = WEIGHT_SAMPLE_COUNT;

function fmtStatus(s?: string | null): string {
  return (s || "").replace(/_/g, " ");
}
function fmtKg(v: number | string | null | undefined): string {
  if (v == null || v === "") return "—";
  const n = typeof v === "number" ? v : parseFloat(v);
  if (Number.isNaN(n)) return "—";
  return `${n.toLocaleString("en-IN")} kg`;
}
function fmtNum(v: number | string | null | undefined, digits = 2): string {
  if (v == null || v === "") return "—";
  const n = typeof v === "number" ? v : parseFloat(v);
  if (Number.isNaN(n)) return "—";
  return n.toFixed(digits);
}
function fmtDateTime(iso?: string | null): string {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString(); } catch { return iso; }
}
// R10 — full error-mapping catalog moved into @/lib/apiErrors so the
// same translations apply on planning / plan-list / SO pages. The local
// `friendlyJobCardError` alias preserves every existing call site
// without a rename churn.
const friendlyJobCardError = friendlyApiError;

function num(v: string | null | undefined): number {
  if (v == null) return 0;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

// C3-H1 + H2 — shared Force Unlock flow used by both the OverflowMenu and
// every LockBanner instance below. Hoisted to module scope so the banner CTA
// runs the EXACT same prompts + PUT /force-unlock call as the page-header
// menu (previously the banner only scroll-to-top'd, which sent the operator
// to the menu without actually triggering the flow). The reason is collected
// via window.prompt — matching the legacy Android dialog UX — and a successful
// unlock fires the caller's onReload so the JC payload refetches and
// `is_locked` flips off. The server records the logged-in user as the one who
// unlocked it; it used to ask for a typed "authority" name and store that.
async function runForceUnlockJc(
  jobCardId: number,
  onReload: () => void,
): Promise<void> {
  const reason = window.prompt("Force unlock — reason (recorded under your name):");
  if (reason == null || !reason.trim()) return;
  try {
    const res = await apiFetch(`/api/v1/production/job-cards-v2/${jobCardId}/force-unlock`, {
      method: "PUT",
      body: JSON.stringify({ reason: reason.trim() }),
    });
    if (!res.ok) {
      // W4-HIGH-2 — share the canonical envelope reader so a JSON error body
      // ({message} / {error}) surfaces verbatim and a stray HTML response
      // falls back to the friendly default instead of being alert()-ed raw.
      const msg = await readApiErrorMessage(res, "Force-unlock failed");
      throw new Error(msg);
    }
    window.alert("Job card force-unlocked.");
    onReload();
  } catch (e) {
    window.alert(friendlyJobCardError(e));
  }
}

// Since 2026-12-17 force unlock and stop are the production head's alone.
// Anyone else asks: the request waits on the card's Amendments tab, and the
// head's approval there runs the unlock / stop (amendments_v2). Used by the
// ⋮ menu and every LockBanner.
async function runRequestOfHead(
  jobCardId: number,
  kind: "force_unlock" | "stop_process",
  onReload: () => void,
): Promise<void> {
  const what = kind === "force_unlock" ? "Force unlock" : "Stop";
  const reason = window.prompt(`${what} — why? The production head sees this reason and approves or rejects it.`);
  if (reason == null || !reason.trim()) return;
  try {
    const res = await apiFetch(`/api/v1/production/amendments`, {
      method: "POST",
      body: JSON.stringify(cardActionRequestBody(kind, jobCardId, reason)),
    });
    if (!res.ok) throw new Error(await readApiErrorMessage(res, `HTTP ${res.status}`));
    const data = (await res.json().catch(() => null)) as { amendment?: { request_id?: number } } | null;
    const id = data?.amendment?.request_id;
    window.alert(
      `${what} request${id ? ` #${id}` : ""} sent. ` +
      "It waits on the Amendments tab until the production head approves it.",
    );
    onReload();
  } catch (e) {
    window.alert(friendlyJobCardError(e));
  }
}

// ── Page ──────────────────────────────────────────────────────────────────

// W4-MED-3/M10 — wraps the body in <UserProvider> so every nested
// ActionButton / LockableButton / row helper consumes a single shared user
// snapshot via context instead of subscribing to userStore on every render.
export default function JobCardDetailPage() {
  return (
    <UserProvider>
      <JobCardDetailPageBody />
    </UserProvider>
  );
}

function JobCardDetailPageBody() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const jcId = Number(params?.id);

  const [detail, setDetail] = useState<JobCardDetail | null>(null);
  const [chain, setChain] = useState<ChainStep[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // A failed REFRESH of a card already on screen (patchy Wi-Fi): the page and
  // everything typed in it stay, a strip says so, and it retries. `error`
  // (the full-page message) is only for a first load that fails or a card
  // that's gone — see job-card-refresh.ts.
  const [refreshError, setRefreshError] = useState<string | null>(null);
  // The card that last loaded successfully — so a failed load of a DIFFERENT
  // card (jump along the chain) still gets the error page, not the old card.
  const loadedIdRef = useRef<number | null>(null);
  const [tab, setTab] = useState<TabKey>("chain");
  const initial = useUserInitial();

  // Manual reload counter — bumped from inside the tab content (Save Output,
  // Sign-off, etc.) to re-fetch detail + chain without remounting the page.
  // The fetch effect treats every change to `reloadKey` as "do another pass".
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);

  // Unsaved entries per tab (job-card-unsaved.ts). A tab is unmounted when
  // another opens, so typing in it but not saving is lost. Typing in a tab
  // marks it (scanner boxes save on scan and are excluded: data-unsaved-ignore,
  // search boxes too); that tab's own successful save clears it. Switching
  // tabs, jumping to another card or leaving the page asks first.
  const unsavedTabsRef = useRef<Set<TabKey>>(new Set());
  const confirmLeaveUnsaved = useCallback((): boolean => {
    const open = [...unsavedTabsRef.current];
    if (open.length === 0) return true;
    const labels = open.map((k) => TABS.find((t) => t.key === k)?.label ?? k);
    if (!window.confirm(unsavedPrompt(labels))) return false;
    unsavedTabsRef.current.clear();
    return true;
  }, []);
  const changeTab = (next: TabKey) => {
    if (next === tab || !confirmLeaveUnsaved()) return;
    setTab(next);
  };
  const jumpToCard = (id: number) => {
    if (confirmLeaveUnsaved()) router.push(`/modules/job-card/${id}`);
  };
  const markUnsaved = (e: FormEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    if (!el || el.closest("[data-unsaved-ignore]")) return;
    if (el instanceof HTMLInputElement && el.type === "search") return;
    unsavedTabsRef.current.add(tab);
  };
  // Tabs call onReload after a successful save — so that tab is saved.
  const reloadAfterTabSave = () => {
    unsavedTabsRef.current.delete(tab);
    reload();
  };

  // Cross-tab jump: the Accounting batch table's "Print QR" button switches to
  // the Boxes-printing tab and asks it to open+scroll to that batch's section.
  // Cleared by the Boxes tab once it's consumed the focus (one-shot).
  const [focusBatchId, setFocusBatchId] = useState<number | null>(null);
  const jumpToBoxes = useCallback((batchId: number) => {
    if (!confirmLeaveUnsaved()) return;
    setFocusBatchId(batchId);
    setTab("sfgboxes");
  }, [confirmLeaveUnsaved]);
  const clearFocusBatch = useCallback(() => setFocusBatchId(null), []);

  // Boot-time auth gate — drops the inline tokenStore check that used to
  // live at the top of the fetch effect.
  const authed = useRequireAuth(router.replace);

  // Fetch effect: depends directly on jcId + reloadKey so the same
  // anti-loop reasoning as the listing applies — no useCallback indirection,
  // no fresh function reference per render. AbortController cancels the
  // in-flight pair if the operator jumps to a different JC mid-flight; the
  // signal is also forwarded to fetch so the network request itself stops.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!authed) return;
    if (!Number.isFinite(jcId)) {
      // Defer past the synchronous effect body to satisfy the
      // react-hooks/set-state-in-effect rule.
      queueMicrotask(() => {
        setError("Invalid job card id.");
        setLoading(false);
      });
      return;
    }

    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        // Detail first — if it 404s, we never bother downloading the chain.
        const detailRes = await apiFetch(
          `/api/v1/production/job-cards-v2/${jcId}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (detailRes.status === 401) return; // apiFetch already redirected
        if (detailRes.status === 404) { setError("Job card not found."); return; }
        if (!detailRes.ok) throw new Error(`Detail HTTP ${detailRes.status}`);

        // Server route: server_replica/app/modules/production/router.py:4806
        // (@router.get("/job-cards-v2/{job_card_id}/chain")). Distinct from
        // the legacy v1 chain (`/orders/{orderId}/job-card-chain`) which is
        // production-order-keyed; the v2 chain returns plan_line siblings.
        const chainRes = await apiFetch(
          `/api/v1/production/job-cards-v2/${jcId}/chain`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (chainRes.status === 401) return;
        if (!chainRes.ok) throw new Error(`Chain HTTP ${chainRes.status}`);

        const detailJson = (await detailRes.json()) as JobCardDetail;
        const chainJson  = (await chainRes.json())  as ChainStep[];
        if (controller.signal.aborted) return;
        setDetail(detailJson);
        setChain(chainJson);
        loadedIdRef.current = jcId;
        setRefreshError(null);
      } catch (e) {
        if (controller.signal.aborted) return;
        const msg = friendlyApiError(e);
        if (refreshFailureView({ loadedBefore: loadedIdRef.current === jcId, notFound: false }) === "keep-page") {
          setRefreshError(msg);
        } else {
          setError(msg);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [jcId, router, reloadKey, authed]);

  // C3-H5 — window-focus revalidation. When the operator tabs back to the
  // app (or the laptop wakes from sleep) we re-fetch the JC so the lock
  // banner reflects any out-of-band state change (a plant manager
  // force-unlocked from another device, the upstream stage dispatched and
  // flipped is_locked off, etc.). A soft 60s poll runs while the tab is
  // visible as a backstop — the listener fires `reload()` on focus, and a
  // visibility-driven setInterval picks up changes the user doesn't tab
  // away from. Both are no-ops when authed === false.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!authed) return;
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    let pollId: ReturnType<typeof setInterval> | null = null;
    const startPoll = () => {
      if (pollId != null) return;
      pollId = setInterval(() => {
        if (typeof document !== "undefined" && !document.hidden) reload();
      }, 60_000);
    };
    const stopPoll = () => {
      if (pollId != null) { clearInterval(pollId); pollId = null; }
    };
    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) stopPoll(); else startPoll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (typeof document !== "undefined" && !document.hidden) startPoll();
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      stopPoll();
    };
    // `reload` is a stable closure over setReloadKey — safe to depend on
    // `authed` only. Capturing reload itself would re-bind the listener
    // every render because setReloadKey returns a new identity each call.
  }, [authed]);

  // Closing or reloading the browser tab with unsaved entries asks first.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (unsavedTabsRef.current.size === 0) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);
  // A different card (e.g. browser Back along the chain) starts with nothing unsaved.
  useEffect(() => {
    unsavedTabsRef.current.clear();
  }, [jcId]);

  // A failed refresh retries on its own: after REFRESH_RETRY_MS, or at once
  // when the browser says the connection is back. The page stays meanwhile.
  useEffect(() => {
    if (!refreshError || typeof window === "undefined") return;
    const retry = () => setReloadKey((k) => k + 1);
    const timer = setTimeout(retry, REFRESH_RETRY_MS);
    window.addEventListener("online", retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [refreshError]);

  // The stage this card waits on (from the chain) and the strip above the tabs
  // before START (lib/job-card-guidance).
  const upstream = detail ? upstreamCard(chain, detail) : null;
  const hint = detail
    ? lifecycleHint({
      status: detail.status,
      locked: !!detail.is_locked && !detail.force_unlocked,
      lockedReason: detail.locked_reason,
      upstream,
    })
    : null;

  return (
    // Below md every input, select and textarea is 16 px: iPhones zoom the page
    // in when a field under 16 px is tapped (the form's 13 px fields did), and
    // the operator then has to pinch back out after every entry.
    <div className="min-h-screen flex flex-col bg-[var(--background)] max-md:[&_input]:text-[16px] max-md:[&_select]:text-[16px] max-md:[&_textarea]:text-[16px]">
      {/* Gutter tracks <main> below (px-4 sm:px-6) so the brand lockup and the
          avatar line up with the card edges on a phone. */}
      <header className="bg-[var(--aws-navy)] h-[45px] flex items-center px-4 sm:px-6 gap-4">
        <BrandMark />
        <span className="text-[#d5dbdb] text-[13px] hidden sm:inline">Console</span>
        <nav className="text-[12px] text-[#d5dbdb] hidden md:flex items-center gap-2 ml-2">
          <button onClick={() => router.push("/modules")} className="hover:underline">Modules</button>
          <span>/</span>
          <button onClick={() => router.push("/modules/job-card")} className="hover:underline">Job Cards</button>
          <span>/</span>
          <span className="text-white">{detail?.job_card_id ?? jcId}</span>
        </nav>
        <div className="flex-1" />
        <button
          onClick={() => router.push("/modules/profile")}
          aria-label="Open profile"
          title="Profile"
          className="w-8 h-8 rounded-full bg-[var(--aws-orange)] text-white text-[13px] font-bold flex items-center justify-center hover:bg-[var(--aws-orange-hover)]"
        >
          {initial}
        </button>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6">
        {/* Back row — router.back() preserves the listing's in-memory state
            via the session-storage cache (lib/jc-list-cache.ts) so filters,
            scroll position, and fetched rows survive the round trip. The
            BackLink falls back to a fresh listing route push when there's
            no history entry (operator opened the detail URL directly). */}
        <div className="mb-3">
          <BackLink parentHref="/modules/job-card" label="job cards" />
        </div>
        {loading && !detail ? (
          <div className="bg-white border border-[var(--aws-border)] rounded-md p-10 text-center text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-2 text-[13px]">
              <span className="inline-block w-4 h-4 border-2 border-[var(--aws-border-strong)] border-t-[var(--aws-orange)] rounded-full animate-spin" />
              Loading job card…
            </span>
          </div>
        ) : error ? (
          <div className="bg-white border border-[var(--aws-border)] rounded-md p-8 text-center">
            <p className="text-[var(--aws-error)] text-[14px] font-semibold mb-2">{error}</p>
            <button onClick={() => router.push("/modules/job-card")} className="text-[12px] text-[var(--aws-link)] hover:underline">
              Back to job cards
            </button>
          </div>
        ) : detail ? (
          <>
            {refreshError ? (
              <div
                role="status"
                className="mb-3 px-3 py-2 rounded border text-[12px] bg-[#fff8e6] border-[#ffe69c] text-[#664d03] flex flex-wrap items-center gap-2"
              >
                <span className="flex-1 min-w-0">
                  <strong>Connection problem.</strong> Couldn&apos;t refresh this job card ({refreshError}).
                  Your entries on this page are kept; retrying automatically.
                </span>
                <button
                  type="button"
                  onClick={reload}
                  disabled={loading}
                  className="h-8 px-3 text-[12px] rounded-[2px] border border-[#e0c56e] bg-white hover:border-[#664d03] disabled:opacity-50"
                >
                  {loading ? "Retrying…" : "Retry now"}
                </button>
              </div>
            ) : null}
            <PageHeader
              detail={detail}
              chain={chain}
              onJump={jumpToCard}
              onReload={reload}
            />
            <ActionBar detail={detail} onReload={reload} reloading={loading} onOpenTab={changeTab} />
            {/* R10 — lifecycle hint: production hasn't started yet. The
                Overview tab stays editable so Assign Team + Start work;
                everything else is read-only until status flips to in_progress.
                A locked card names the stage it waits on: it used to say
                "assign a team and START", both hidden while it is locked. */}
            {hint ? (
              <div
                role="status"
                className="mb-3 px-3 py-2 rounded border text-[12px] bg-[#fbeced] border-[#e6bcbe] text-[#9a393e]"
              >
                <strong>{hint.title}</strong> {hint.body}
                {upstream && hint.title.startsWith("Waiting") ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={() => jumpToCard(upstream.jobCardId)}
                      className="underline font-semibold hover:text-[#7a2a2e]"
                    >
                      Open {upstream.number?.trim() || "that card"}
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
            {/* R13 — the batch-closure controls + table now live inside the
                Accounting Summary card (Output & Accounting tab), not here. */}
            <TabStrip value={tab} onChange={changeTab} />
            <WaitingOnContext.Provider value={upstream ? waitingText(upstream) : null}>
              <div onInput={markUnsaved}>
                <TabPanel
                  detail={detail}
                  chain={chain}
                  tab={tab}
                  onReload={reloadAfterTabSave}
                  onJumpJc={jumpToCard}
                  onJumpToBoxes={jumpToBoxes}
                  focusBatchId={focusBatchId}
                  onFocusConsumed={clearFocusBatch}
                />
              </div>
            </WaitingOnContext.Provider>
          </>
        ) : null}
      </main>

      <footer className="border-t border-[var(--aws-border)] bg-white py-3 px-4 sm:px-6 text-[11px] text-[var(--text-secondary)] flex flex-wrap justify-center gap-x-4 gap-y-1">
        <a href="#" className="hover:underline">Terms of Use</a>
        <a href="#" className="hover:underline">Privacy</a>
        <span>© {new Date().getFullYear()}</span>
      </footer>
    </div>
  );
}

// ── Page header ───────────────────────────────────────────────────────────

function PageHeader({
  detail, chain, onJump, onReload,
}: {
  detail: JobCardDetail;
  chain: ChainStep[];
  onJump: (id: number) => void;
  onReload: () => void;
}) {
  const style = STATUS_STYLES[detail.status ?? ""] ?? STATUS_STYLES.unlocked;
  // Edited header fields (per the JC edit log) render light red; re-read when
  // `detail` reloads after an edit.
  const changedKeys = useJcEditLog(detail.job_card_id, detail);
  // Show the 8-digit JC number (job_card_id). The long PLAN-… job_card_number
  // reference stays on the tooltip for traceability.
  const jcNum = String(detail.job_card_id);
  const jcRef = detail.job_card_number || "";
  const sos = detail.section_1_product?.so_numbers ?? detail.so_numbers ?? [];
  const soDisplay = sos.length === 0 ? "—" : sos.length === 1 ? sos[0] : `${sos[0]} +${sos.length - 1}`;

  // Chain nav — find the current step's neighbours so we can render
  // ‹ Prev | Step X of Y | Next › the same way as the Android toolbar.
  const curIdx = chain.findIndex((c) => c.is_current);
  const cur = curIdx >= 0 ? chain[curIdx] : null;
  const prevStep = curIdx > 0 ? chain[curIdx - 1] : null;
  const nextStep = curIdx >= 0 && curIdx + 1 < chain.length ? chain[curIdx + 1] : null;

  return (
    // A flat p-5 burned 40 px of a 360 px phone on chrome alone. The ramp
    // is back to p-5 at md, so md and up is unchanged — Panel’s own ramp
    // reaches p-5 only at lg, which would have shrunk this card on a
    // 768 px tablet.
    <div className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] p-3 sm:p-4 md:p-5 mb-4">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="font-mono text-[12px] text-[var(--aws-link)] font-semibold mb-1" title={jcRef || jcNum}>{jcNum}</div>
          {/* break-words — a machine-generated SKU or customer string with no
              spaces would otherwise push the card (and the page) sideways at
              360 px; this card has no overflow guard of its own. */}
          <h1 className="text-[18px] leading-[22px] sm:text-[22px] sm:leading-[26px] font-semibold text-[var(--text-primary)] break-words" title={detail.fg_sku_name ?? ""}>
            <span className={changedKeys.has("fg_sku_name") ? "bg-[#fbeced] rounded-sm px-1" : ""}>{detail.fg_sku_name || "—"}</span>
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1 break-words">
            <span className={changedKeys.has("customer_name") ? "bg-[#fbeced] rounded-sm px-1" : ""}>{detail.customer_name || "—"}</span>
          </p>

          {/* G4 — Bar-Line Process override. Renders only when the backend
              surfaces a bar_line_process string (fields are additive/optional
              and may be absent at runtime — see JobCardDetail). */}
          <BarLineBadge detail={detail} />

          {/* Chain nav row — only when the JC is part of a chain. */}
          {cur && chain.length > 1 ? (
            <div className="flex items-center gap-2 mt-2 text-[12px]">
              {prevStep ? (
                <button
                  type="button"
                  onClick={() => onJump(prevStep.job_card_id)}
                  className="text-[var(--aws-orange)] font-bold hover:underline"
                  title={prevStep.process_name ?? ""}
                >
                  ‹ Prev
                </button>
              ) : (
                <span className="text-[var(--text-disabled)]">‹ Prev</span>
              )}
              <span className="text-[var(--text-secondary)]">
                Step {cur.step_number} of {chain.length}
              </span>
              {nextStep ? (
                <button
                  type="button"
                  onClick={() => onJump(nextStep.job_card_id)}
                  className="text-[var(--aws-orange)] font-bold hover:underline"
                  title={nextStep.process_name ?? ""}
                >
                  Next ›
                </button>
              ) : (
                <span className="text-[var(--text-disabled)]">Next ›</span>
              )}
            </div>
          ) : null}
        </div>

        {/* w-full below md: this block wraps onto its own line on a phone, and
            a wrapped single item in a justify-between row lands flush LEFT —
            the status chip and the ⋮ menu ended up under the chain nav on the
            wrong side. Full width + justify-end keeps them on the right. */}
        <div className="flex items-center gap-2 shrink-0 w-full md:w-auto justify-end">
          <span
            className="inline-block text-[11px] font-semibold px-2 py-1 rounded-sm capitalize whitespace-nowrap"
            style={{ background: style.bg, color: style.fg, border: `1px solid ${style.ring}` }}
          >
            {fmtStatus(detail.status) || "—"}
          </span>
          <OverflowMenu detail={detail} onReload={onReload} />
        </div>
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-2 text-[12px]">
        <HeaderMeta label="SO" value={soDisplay} title={sos.join(", ")} />
        <HeaderMeta label="Batch" value={detail.batch_number || "—"} highlight={changedKeys.has("batch_number")} />
        <HeaderMeta label="Qty" value={fmtKg(detail.planned_qty_kg)} highlight={changedKeys.has("planned_qty_kg")} />
        <HeaderMeta label="Plant" value={detail.factory || "—"} />
        <HeaderMeta label="Floor" value={detail.floor || "—"} highlight={changedKeys.has("floor")} />
        <HeaderMeta label="Process Order" value={detail.plan_id ? `#${detail.plan_id}` : "—"} />
      </dl>
    </div>
  );
}

// ── G4 Bar-Line Process badge ─────────────────────────────────────────────
// Surfaces that this JC's FG is a bar-line VA product whose routing comes from
// the richer `Bar Line Process` string. Two states:
//   • bar_line_routed === true  → navy filled chip ("Bar Line"): the G4
//     override actually rebuilt this FG's route from the richer process.
//   • bar_line_process present but not routed → subtler outline chip
//     ("Bar Line · not applied"): the richer routing exists but hasn't been
//     applied yet, so ops can still see it.
// Fully defensive: renders nothing when bar_line_process is absent/empty.
// The full process string is exposed via the chip's `title` tooltip.
function BarLineBadge({ detail }: { detail: JobCardDetail }) {
  const process = detail.bar_line_process;
  if (!process) return null;
  const routed = detail.bar_line_routed === true;
  return (
    <span
      title={process}
      className={[
        "inline-flex items-center gap-1 mt-2 rounded-sm px-1.5 py-0.5 text-[11px] font-semibold font-mono",
        routed
          ? "bg-[var(--aws-navy)] text-white border border-[var(--aws-navy)]"
          : "bg-white text-[var(--aws-navy)] border border-[var(--aws-navy)] border-dashed",
      ].join(" ")}
    >
      Bar Line{routed ? "" : <span className="font-normal text-[var(--text-secondary)]"> · not applied</span>}
    </span>
  );
}

function HeaderMeta({ label, value, title, highlight }: { label: string; value: string; title?: string; highlight?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="uppercase tracking-wide font-semibold text-[var(--text-muted)] text-[10px]">{label}</dt>
      <dd className={`text-[13px] text-[var(--text-primary)] truncate ${highlight ? "bg-[#fbeced] rounded-sm px-1" : ""}`} title={title ?? value}>{value}</dd>
    </div>
  );
}

// Shared JC edit-log reader → the Set of field keys ever changed (so an edited
// value renders light red). Keys: header cols verbatim (e.g. "batch_number"),
// "box:<id>.<field>", "batch:<id>.batch_label". `dep` re-fetches after a reload.
function useJcEditLog(jcId: number, dep?: unknown): Set<string> {
  const [keys, setKeys] = useState<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(async () => {
      try {
        const res = await apiFetch(`/api/v1/production/job-cards-v2/${jcId}/edit-log`);
        if (!res.ok) return;
        const data = (await res.json()) as { changes?: { field_name: string }[] };
        if (!cancelled) setKeys(new Set((data.changes ?? []).map((c) => c.field_name)));
      } catch { /* non-fatal */ }
    });
    return () => { cancelled = true; };
  }, [jcId, dep]);
  return keys;
}

// ── Action bar ───────────────────────────────────────────────────────────
//
// Mirrors JobCardDetailActivity.updateActionButton — context-sensitive buttons
// driven by status + lock + chain position:
//   unlocked/assigned & !locked           → MATERIAL RECEIVED → POST /acknowledge-material
//   material_received & !locked           → START            → PUT /start
//     (START waits for the material since 2026-12-17; a box scan or a
//      received requisition also marks it)
//   in_progress                           → COMPLETE          → PUT /complete
//   completed & has next & kg left        → DISPATCH TO NEXT  → POST /dispatch-to-next
//   completed & merged process & kg left  → DISTRIBUTE TO PACKAGING → POST /dispatch-group
//   completed (whatever is left)          → CLOSE JC          → PUT /close
//   anything else                         → bar hidden
// "kg left" is the server's remaining_to_send_kg (job-card-send-on). Completing
// and closing both send whatever is left on to the next stage, so CLOSE JC
// shows beside the send button and its confirm says how much goes where.
// Each action runs a window.confirm step before firing — matches the Android
// AlertDialog. Dispatch additionally collects the qty via window.prompt so
// the operator can choose how much to push to the next stage.
function ActionBar({ detail, onReload, reloading = false, onOpenTab }: {
  detail: JobCardDetail; onReload: () => void; reloading?: boolean;
  /** Opens a tab — CLOSE JC refused for a missing sign-off opens Sign-offs. */
  onOpenTab?: (tab: TabKey) => void;
}) {
  const [busy, setBusy] = useState(false);
  const status = detail.status ?? "";
  const isLocked = !!detail.is_locked && !detail.force_unlocked;
  // Fine-grained permission gates (UX only; server still enforces + scopes).
  // The bar shows a single context button; `allowed` below picks the matching
  // permission for whichever action is active.
  const canStart = useHasPermission("production", "job_cards", "overview", "start");
  const canComplete = useHasPermission("production", "job_cards", "overview", "complete");
  const canClose = useHasPermission("production", "job_cards", "overview", "close");
  const canReceive = useHasPermission("production", "job_cards", "receive_material", "create");

  async function callAction(opts: {
    confirmTitle: string;
    confirmMessage: string;
    method: "PUT" | "POST" | "DELETE";
    path: string;
    body?: unknown;
    okMessage: string;
    /** Build the success message from the server's reply instead (e.g. what a
     *  close sent on to the next stage). */
    okMessageFrom?: (reply: unknown) => string;
    /** Runs after a refusal's message has been shown, with its code. */
    onRefused?: (code: string | null) => void;
  }) {
    if (!window.confirm(`${opts.confirmTitle}\n\n${opts.confirmMessage}`)) return;
    setBusy(true);
    let refused: string | null | undefined;
    try {
      const res = await apiFetch(opts.path, {
        method: opts.method,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      if (!res.ok) {
        refused = refusalCode(await res.clone().json().catch(() => null));
        // The backend returns lifecycle rejections as a structured envelope
        // ({"detail": {"error": ..., "message": ...}} on 409s). Parse it so the
        // operator sees the human message (e.g. "Can only complete in_progress
        // JCs (currently 'completed')") instead of a raw JSON blob.
        const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
        // A rejection almost always means this button was stale: the JC's
        // status advanced out-of-band (another device, an automated dispatch,
        // or this operator's own earlier click that already succeeded). Re-sync
        // the detail so the CTA corrects itself instead of letting the operator
        // re-fire the same doomed action against an already-advanced JC.
        onReload();
        throw new Error(msg);
      }
      window.alert(opts.okMessageFrom
        ? opts.okMessageFrom(await res.json().catch(() => null))
        : opts.okMessage);
      onReload();
    } catch (e) {
      window.alert(friendlyJobCardError(e));
    } finally {
      setBusy(false);
    }
    if (refused !== undefined) opts.onRefused?.(refused);
  }

  // COMPLETE — like callAction, except that when the job card doesn't balance
  // and the server says this user may complete it anyway (admins and floor
  // managers: override_available), it asks for the reason and tries once more
  // with it. The server records the reason as a remark on the card.
  async function completeJobCard() {
    if (!window.confirm(
      "Complete Production\n\nMark this job card as completed? End time will be recorded, "
      + "and anything produced but not yet dispatched is sent on to the next stage.")) return;
    const path = `/api/v1/production/job-cards-v2/${detail.job_card_id}/complete`;
    setBusy(true);
    try {
      let res = await apiFetch(path, { method: "PUT" });
      let okMessage = "Production completed.";
      if (!res.ok) {
        const offer = readOverrideOffer(await res.clone().json().catch(() => null));
        if (offer.code === "unbalanced" && offer.overrideAvailable) {
          let reason: string | null = null;
          while (reason == null) {
            const typed = window.prompt(
              completeAnywayPrompt(offer.message ?? "This job card doesn't balance."), "");
            if (typed == null) { onReload(); return; }   // cancelled: nothing changed
            reason = cleanReason(typed);
            if (reason == null) window.alert(`Please type a reason of at least ${MIN_REASON_LEN} characters.`);
          }
          res = await apiFetch(path, { method: "PUT", body: JSON.stringify({ override_reason: reason }) });
          okMessage = "Production completed. The reason is recorded in Remarks.";
        }
      }
      if (!res.ok) {
        const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
        onReload();
        throw new Error(msg);
      }
      // What completing sent on to the next stage (sent_on), if anything.
      window.alert(okMessage + sentOnNote(await res.json().catch(() => null)));
      onReload();
    } catch (e) {
      window.alert(friendlyJobCardError(e));
    } finally {
      setBusy(false);
    }
  }

  // DISTRIBUTE TO PACKAGING — shares the merged run's whole remaining output
  // across its packaging cards and says what actually happened (it used to say
  // "Distributed" even when nothing moved). If every packaging card is already
  // finished, nothing can move: offer to close this card instead of looping.
  async function distributeToPackaging(remainingKg: number) {
    if (!window.confirm(
      `Distribute to packaging\n\nShare the remaining ${kgText(remainingKg)} of the shared process `
      + "output across every product's packaging card, in proportion to their planned quantity?")) return;
    const base = `/api/v1/production/job-cards-v2/${detail.job_card_id}`;
    setBusy(true);
    try {
      const res = await apiFetch(`${base}/dispatch-group`, { method: "POST" });
      if (res.ok) {
        window.alert(distributeSummary(await res.json().catch(() => null)));
        onReload();
        return;
      }
      const refusal = readOverrideOffer(await res.clone().json().catch(() => null));
      if (refusal.code === "no_open_packaging" && canClose) {
        if (window.confirm(`${refusal.message ?? "Nothing more can be sent on."}\n\nClose this job card now? The remaining output stays recorded on it.`)) {
          const closed = await apiFetch(`${base}/close`, { method: "PUT" });
          if (!closed.ok) throw new Error(await readApiErrorMessage(closed, `HTTP ${closed.status}`));
          window.alert("Job card closed.");
        }
        onReload();
        return;
      }
      const msg = await readApiErrorMessage(res, `HTTP ${res.status}`);
      onReload();
      throw new Error(msg);
    } catch (e) {
      window.alert(friendlyJobCardError(e));
    } finally {
      setBusy(false);
    }
  }

  // Decide which buttons to show; each carries the permission it needs.
  const actions: { label: string; onClick: () => void; allowed: boolean; primary: boolean }[] = [];

  if ((status === "unlocked" || status === "assigned") && !isLocked) {
    // START waits for the material (2026-12-17). Scanning a box onto the
    // Raw Material tab or receiving the floor requisition marks it too; this is
    // for material that arrived some other way.
    actions.push({
      label: "MATERIAL RECEIVED",
      allowed: canReceive,
      primary: true,
      onClick: () => callAction({
        confirmTitle: "Material received",
        confirmMessage: "Is all the material for this job card on the floor? START is allowed once it is marked received.",
        method: "POST",
        path: `/api/v1/production/job-cards-v2/${detail.job_card_id}/acknowledge-material`,
        body: {},
        okMessage: "Material received. You can press START now.",
      }),
    });
  } else if (status === "material_received" && !isLocked) {
    actions.push({
      label: "START",
      allowed: canStart,
      primary: true,
      onClick: () => callAction({
        confirmTitle: "Start Production",
        confirmMessage: "Start production for this job card? The timer will begin recording.",
        method: "PUT",
        path: `/api/v1/production/job-cards-v2/${detail.job_card_id}/start`,
        okMessage: "Production started — timer running.",
      }),
    });
  } else if (status === "in_progress") {
    actions.push({ label: "COMPLETE", allowed: canComplete, primary: true, onClick: () => { void completeJobCard(); } });
  } else if (status === "completed") {
    // What is left comes from the server (remaining_to_send_kg): the same rule
    // as its dispatch cap and close, not the 0.05 kg Accounting tolerance.
    const plan = completedCardPlan(detail);
    const remaining = plan.remainingKg;
    // CLOSE JC whatever is left: closing sends it on, and its confirm says so.
    actions.push({
      label: "CLOSE JC",
      allowed: canClose,
      primary: plan.send === null,
      onClick: () => callAction({
        confirmTitle: "Close Job Card",
        confirmMessage: closeConfirmMessage(detail),
        method: "PUT",
        path: `/api/v1/production/job-cards-v2/${detail.job_card_id}/close`,
        okMessage: "Job card closed.",
        okMessageFrom: (reply) => "Job card closed." + sentOnNote(reply),
        // The refusal now says who must sign; take the operator to where they do.
        onRefused: (code) => { if (code === "missing_sign_offs") onOpenTab?.("signoffs"); },
      }),
    });
    if (plan.send === "dispatch" && plan.target?.kind === "next") {
      const nextId = plan.target.jobCardId;
      actions.push({
        label: "DISPATCH TO NEXT",
        allowed: canComplete,
        primary: true,
        onClick: () => {
          const qtyStr = window.prompt(
            `Dispatch to next stage\n\nRemaining: ${kgText(remaining)}\nEnter qty to dispatch (kg):`,
            dispatchPrefill(remaining),
          );
          if (qtyStr == null) return;
          const read = readDispatchQty(qtyStr, remaining);
          if ("error" in read) {
            window.alert(read.error);
            return;
          }
          void callAction({
            confirmTitle: "Dispatch to next stage",
            confirmMessage: `Send ${kgText(read.qty)} on to job card ${nextId}?`,
            method: "POST",
            path: `/api/v1/production/job-cards-v2/${detail.job_card_id}/dispatch-to-next`,
            body: { qty_kg: read.qty },
            okMessage: "Dispatched.",
          });
        },
      });
    } else if (plan.send === "distribute") {
      // Merged-process producer: one shared process card fans its output out to
      // every product's packaging (prev-linked, not a single next).
      actions.push({
        label: "DISTRIBUTE TO PACKAGING",
        allowed: canComplete,
        primary: true,
        onClick: () => { void distributeToPackaging(remaining); },
      });
    }
  }

  // Hide each lifecycle CTA the role lacks the matching permission for.
  const shown = actions.filter((a) => a.allowed);
  if (shown.length === 0) return null;

  // C10 (Wave 4) — migrated to LockableButton. Lock state goes through the
  // shared hook so the disabled / tooltip behaviour matches every other
  // action surface (force-unlock-capable users still get an interactive
  // button — the server is the authority). The action is hidden entirely
  // when status doesn't permit it via the early return above; here we just
  // honour the lock + busy gating.
  const lockState = { isLocked, lockedReason: detail.locked_reason ?? null };
  return (
    // Stacked below md so each full-width button keeps its own row.
    <div className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] px-4 py-2 mb-4 flex justify-end gap-2 max-md:flex-col">
      {shown.map((a) => (
        <LockableButton
          key={a.label}
          lockState={lockState}
          busy={busy}
          // Disabled while a refetch is in flight: during a reload the page keeps
          // showing the stale detail (loading only blanks the page on first load),
          // so without this the just-clicked CTA would stay live against an
          // about-to-change status — the classic double-submit "currently
          // 'completed'" rejection. Re-enables once fresh detail lands.
          disabled={reloading}
          onClick={a.onClick}
          variant={a.primary || shown.length === 1 ? "primary" : "secondary"}
          // Full width below md: this is the lifecycle CTA the floor presses
          // most, and a ~200 px target hugging the right edge of a phone card
          // is the hardest thing on the screen to hit. md+ is unchanged.
          className="h-9 px-4 text-[13px] font-bold tracking-wide w-full md:w-auto justify-center"
        >
          {a.label}
        </LockableButton>
      ))}
    </div>
  );
}

// ── R13/C9 Batch closure band ────────────────────────────────────────────
//
// Surfaces the current batch + history for the JC and exposes Open / Close
// batch controls.  Backed by:
//   GET  /job-cards-v2/{id}/batches
//   POST /job-cards-v2/{id}/batches/open
//   POST /job-cards-v2/{id}/batches/{batch_id}/close
//
// The auto-dispatch downstream (B9) is handled by the server on close — we
// just refresh the JC payload + the batch list after the modal confirms.
//
// (Renamed from "phase" in Stage 1 of the Batch redesign.  Functional
// changes — multi-open batches, per-batch accounting fields, IST
// timestamps — land in Stage 2.)

type BatchRow = {
  batch_id: number;
  batch_number: number;
  batch_label?: string | null;   // 072: operator-typed free-text name; null → "Batch N"
  batch_date: string | null;
  status: string;
  planned_qty_kg: number | string | null;
  produced_qty_kg: number | string | null;
  rm_consumed_kg: number | string | null;
  extra_give_away_qty: number | string | null;
  opened_at: string | null;
  closed_at: string | null;
  ended_at: string | null;
  notes: string | null;
  // Stage 2 (migration 038): IST literals stamped at open / close.
  // Human-readable strings like "2026-06-04 14:32:15 IST".  TIMESTAMPTZ
  // siblings (opened_at, closed_at, ended_at) remain the canonical
  // ordering / math columns.
  opened_at_ist: string | null;
  closed_at_ist: string | null;
  ended_at_ist: string | null;
  // Stage 2 per-batch summary columns surfaced by the view.
  input_qty_kg: number | string | null;
  fg_actual_kg: number | string | null;
  fg_actual_units: number | string | null;
  process_loss_kg: number | string | null;
  control_sample_kg: number | string | null;
  is_balanced: boolean | null;
  balance_difference_qty: number | string | null;
  closure_remarks: string | null;
};

// Display name for a batch: the operator-typed label (072) when present,
// else the batch's 8-digit code (batch_id). Non-packing batches open
// nameless, so the code is their identifier; named packing batches keep
// their label. One helper so every accounting spot agrees.
function batchLabel(b: { batch_label?: string | null; batch_id: number }): string {
  return b.batch_label?.trim() || String(b.batch_id);
}

function BatchBand({ detail, onReload }: { detail: JobCardDetail; onReload: () => void }) {
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openingNotes, setOpeningNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  // EGA is a PM capability, so it uses the canonical PM predicate.

  // W3-MED-6 — AbortController per call so a remount or rapid JC switch
  // doesn't leave a stale request racing the current one.  The current
  // controller is captured in a closure and the caller can cancel it on
  // unmount via the cleanup returned from useEffect.
  const refresh = useMemo(() => {
    const fn = async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await apiFetch(
          `/api/v1/production/job-cards-v2/${detail.job_card_id}/batches`,
          { signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { batches?: BatchRow[] };
        setBatches(Array.isArray(data.batches) ? data.batches : []);
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        if (signal?.aborted) return;
        setBatches([]);
        setLoadError("failed to load batches");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    };
    return fn;
  }, [detail.job_card_id]);

  useEffect(() => {
    const ctrl = new AbortController();
    queueMicrotask(() => { void refresh(ctrl.signal); });
    return () => ctrl.abort();
    // detail.status re-runs this fetch on START (assigned→in_progress) so the
    // toolbar picks up the auto-opened batch and hides the manual Open button.
    // (refresh identity is stable across a status flip, so it must be its own dep.)
  }, [refresh, detail.status]);

  const openBatch = batches.find((p) => p.status === "open") ?? null;
  const closedCount = batches.filter((p) => p.status === "closed").length;
  const totalCount = batches.length;

  // Column totals for the batchwise table footer.
  const batchTotals = useMemo(() => {
    let produced = 0, rm = 0, ega = 0;
    for (const p of batches) {
      produced += num(String(p.produced_qty_kg ?? ""));
      rm += num(String(p.rm_consumed_kg ?? ""));
      ega += num(String(p.extra_give_away_qty ?? ""));
    }
    return { produced, rm, ega };
  }, [batches]);

  // Batchwise Output lines — derived ONCE and rendered twice below (table at
  // md+, cards under it). Only one of opened/closed can ever apply (the two
  // conditions are opposite sides of status === "open"), so the sub-line is a
  // single string both layouts share.
  const bandRows = batches.map((p) => ({
    p,
    isOpen: p.status === "open",
    dateText: fmtBatchDate(p.batch_date),
    istLine:
      p.status === "open" && p.opened_at_ist
        ? `opened ${p.opened_at_ist}`
        : p.status !== "open" && p.closed_at_ist
          ? `closed ${p.closed_at_ist}`
          : null,
  }));

  // Open Today's Batch eligibility — the server itself enforces the
  // heavier rules; here we surface the button when no batch is currently
  // open AND the JC is in one of the statuses the backend accepts.
  // W3-MED-5 — allow-list so future terminal statuses (e.g. 'rejected')
  // don't leak the button through. Locked JCs must be unlocked first.
  const status = detail.status ?? "";
  const lockState = useLockState(detail);
  const canOpen =
    !openBatch &&
    (status === "assigned" || status === "material_received" || status === "in_progress") &&
    !lockState.isLocked;

  async function doOpenBatch() {
    setFeedback(null);
    setBusy(true);
    try {
      const body: Record<string, unknown> = {};
      if (openingNotes.trim()) body.notes = openingNotes.trim();
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/batches/open`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        let txt: string; try { txt = await res.text(); } catch { txt = `HTTP ${res.status}`; }
        throw new Error(txt || `HTTP ${res.status}`);
      }
      setOpeningNotes("");
      setFeedback({ kind: "ok", msg: "Batch opened." });
      await refresh();
      onReload();
    } catch (e) {
      setFeedback({ kind: "err", msg: friendlyJobCardError(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wide font-semibold text-[var(--text-muted)]">Batch</div>
          {loading ? (
            <div className="text-[12px] text-[var(--text-muted)] italic">Loading batches…</div>
          ) : loadError ? (
            <div className="text-[12px] text-[var(--aws-error)] flex items-center gap-2">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void refresh()}
                className="underline text-[var(--text-link)] hover:no-underline"
              >
                retry
              </button>
            </div>
          ) : openBatch ? (
            <div className="text-[13px] text-[var(--text-primary)]">
              <span className="font-semibold">{batchLabel(openBatch)}</span>
              {openBatch.batch_date ? (
                <span className="ml-2 text-[var(--text-secondary)]">· {openBatch.batch_date}</span>
              ) : null}
              <span className="ml-2 text-[var(--text-muted)] text-[11px]">
                {closedCount} of {totalCount} closed
              </span>
            </div>
          ) : (
            <div className="text-[13px] text-[var(--text-secondary)]">
              No open batch
              {totalCount > 0 ? (
                <span className="ml-2 text-[var(--text-muted)] text-[11px]">
                  · {closedCount} of {totalCount} closed
                </span>
              ) : null}
            </div>
          )}
        </div>

        {/* Open / Close controls moved up to the Batch Context panel
            (top of the Output & Accounting form) so the operator's
            primary lifecycle actions sit next to the batch selector.
            BatchBand here keeps the history table below; no buttons. */}
      </div>

      {feedback ? (
        <div
          className={[
            "mt-2 text-[12px]",
            feedback.kind === "ok" ? "text-[var(--text-success)]" : "text-[var(--aws-error)]",
          ].join(" ")}
        >
          {feedback.msg}
        </div>
      ) : null}

      {/* Batchwise Output — detailed per-batch produced / RM / EGA + total. */}
      {batches.length > 0 ? (
        <div className="mt-3">
          <div className="text-[10px] uppercase tracking-wide font-semibold text-[var(--text-muted)] mb-1">
            Batchwise Output
          </div>
          {/* Two layouts, ONE data source (bandRows above). md and up keeps
              the table. Below md it becomes cards: this table had no scroll
              container of its own, so a long free-text batch name was clipped
              by the Panel and simply unreadable rather than scrollable. The
              RM / EGA columns were `hidden sm:table-cell`; with the table
              itself gone below md they always show, which is what sm:
              already did from md up. */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-[12px] border-collapse">
              <thead className="bg-[var(--surface-subtle)]">
                <tr className="border-b border-[var(--aws-border)]">
                  <th className="px-2 py-1 text-left text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">Batch</th>
                  <th className="px-2 py-1 text-left text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">Date</th>
                  <th className="px-2 py-1 text-right text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">Produced (kg)</th>
                  <th className="px-2 py-1 text-right text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">RM (kg)</th>
                  <th className="px-2 py-1 text-right text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">EGA</th>
                </tr>
              </thead>
              <tbody>
                {bandRows.map((r) => (
                  <tr key={r.p.batch_id} className="border-b border-[var(--aws-border)]">
                    <td className="px-2 py-1 font-semibold text-[var(--text-primary)]">
                      {batchLabel(r.p)}
                      {r.isOpen ? (
                        <span className="ml-1 text-[10px] font-normal text-[var(--text-muted)]">(open)</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-1 text-[var(--text-secondary)]">
                      <div>{r.dateText}</div>
                      {/* Stage 2 IST literal — surfaced under the date so
                          the operator sees the floor's local clock-face
                          for the open or close event without doing TZ
                          math.  Falls back silently when the column is
                          empty (legacy rows pre-migration-038). */}
                      {r.istLine ? (
                        <div className="text-[10px] text-[var(--text-muted)]">{r.istLine}</div>
                      ) : null}
                    </td>
                    <td className="px-2 py-1 text-right font-mono">{fmtNum(r.p.produced_qty_kg)}</td>
                    <td className="px-2 py-1 text-right font-mono">{fmtNum(r.p.rm_consumed_kg)}</td>
                    <td className="px-2 py-1 text-right font-mono">{fmtNum(r.p.extra_give_away_qty)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[var(--aws-border-strong)] font-semibold">
                  <td className="px-2 py-1" colSpan={2}>Total</td>
                  <td className="px-2 py-1 text-right font-mono">{fmtNum(batchTotals.produced)}</td>
                  <td className="px-2 py-1 text-right font-mono">{fmtNum(batchTotals.rm)}</td>
                  <td className="px-2 py-1 text-right font-mono">{fmtNum(batchTotals.ega)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <ul
            role="list"
            className="md:hidden space-y-2"
            aria-label="Batchwise output"
          >
            {bandRows.map((r, i) => (
              <li
                key={r.p.batch_id}
                role="listitem"
                aria-labelledby={`jc-band-card-${i}`}
                className="rounded-[2px] border border-[var(--aws-border)] bg-white px-3 py-2"
              >
                <div
                  id={`jc-band-card-${i}`}
                  className="text-[12px] font-semibold text-[var(--text-primary)] break-words"
                  title={batchLabel(r.p)}
                >
                  {batchLabel(r.p)}
                  {r.isOpen ? (
                    <span className="ml-1 text-[10px] font-normal text-[var(--text-muted)]">(open)</span>
                  ) : null}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">{r.dateText}</div>
                {r.istLine ? (
                  <div className="text-[10px] text-[var(--text-muted)]">{r.istLine}</div>
                ) : null}
                <dl className="mt-1.5 grid grid-cols-3 gap-2 text-[12px]">
                  <div>
                    <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Produced (kg)</dt>
                    <dd className="font-mono">{fmtNum(r.p.produced_qty_kg)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">RM (kg)</dt>
                    <dd className="font-mono">{fmtNum(r.p.rm_consumed_kg)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">EGA</dt>
                    <dd className="font-mono">{fmtNum(r.p.extra_give_away_qty)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          <dl className="md:hidden mt-2 grid grid-cols-3 gap-2 rounded-[2px] border border-[var(--aws-border-strong)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px] font-semibold">
            <div>
              <dt className="text-[10px] uppercase tracking-wide font-semibold text-[var(--text-muted)]">Total produced (kg)</dt>
              <dd className="font-mono">{fmtNum(batchTotals.produced)}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wide font-semibold text-[var(--text-muted)]">Total RM (kg)</dt>
              <dd className="font-mono">{fmtNum(batchTotals.rm)}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wide font-semibold text-[var(--text-muted)]">Total EGA</dt>
              <dd className="font-mono">{fmtNum(batchTotals.ega)}</dd>
            </div>
          </dl>
        </div>
      ) : null}

    </div>
  );
}

// ── Overflow ⋮ menu ──────────────────────────────────────────────────────
//
// Items appear conditionally:
//   Edit header          ↦ status in {locked, unlocked, assigned, material_received}
//                          (the server's PATCHABLE_STATUSES)
//   Close JC             ↦ status == completed
//   Force unlock         ↦ is_locked, production head only
//   Request force unlock ↦ is_locked, anyone else who may raise the request
//   Stop process         ↦ material_received / in_progress, production head only
//   Request stop         ↦ the same statuses, anyone else who may raise it
//   Cancel JC            ↦ status in {locked, unlocked, assigned}, admins
//   Manage Quality rows  ↦ while the card isn't completed / closed / cancelled
// Since 2026-12-17 force unlock and stop are the production head's alone; a
// request lands on the card's Amendments tab, and the head's approval runs it.
function OverflowMenu({ detail, onReload }: { detail: JobCardDetail; onReload: () => void }) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"header" | "quality" | null>(null);
  // useMe() re-renders when /me refreshes mid-session, so a role change
  // flips the gates without a reload.
  const me = useMe();
  const isAdmin = useIsAdmin();
  const status = detail.status ?? "";
  // Fine-grained permission gates (UX only; server still enforces).
  const canClose = useHasPermission("production", "job_cards", "overview", "close");
  const canForceUnlockPerm = useHasPermission("production", "job_cards", "force_unlock", "create");
  const canStopPerm = useHasPermission("production", "job_cards", "overview", "complete");
  const canEditHeader = useHasPermission("production", "job_cards", "overview", "start");
  const canEditQuality = useHasPermission("production", "job_cards", "quality", "edit");

  const editable    = status !== "completed" && status !== "closed" && status !== "cancelled";
  const headerEditable = HEADER_PATCHABLE_STATUSES.has(status);
  // R10 — Cancel JC is admin-only on the server (router gate added with
  // migration 043). Mirror that here so non-admin operators never see the
  // menu item; eliminates the "Cancel" → 403 surprise. Status range
  // unchanged: a JC past 'assigned' must be closed, not cancelled.
  const cancellable = (status === "locked" || status === "unlocked" || status === "assigned")
                       && isAdmin && canClose;
  const closeable   = status === "completed" && canClose;
  const cardActions = cardMenuActions(
    { isLocked: !!detail.is_locked, status },
    { roles: roleCodes(me), isAdmin: meIsAdmin(me), isHead: isProductionHead(me) },
  );

  const items: { label: string; enabled: boolean; onClick: () => void }[] = [];
  if (canEditHeader) {
    items.push({
      label: "Edit header",
      enabled: headerEditable,
      onClick: () => setDialog("header"),
    });
  }
  if (closeable) {
    items.push({
      label: "Close JC",
      enabled: true,
      onClick: () => { void closeJc(); },
    });
  }
  for (const a of cardActions) {
    if (a === "force_unlock" && canForceUnlockPerm) {
      items.push({ label: "Force unlock", enabled: true, onClick: () => forceUnlockJc() });
    } else if (a === "stop" && canStopPerm) {
      items.push({ label: "Stop process", enabled: true, onClick: () => stopJc() });
    } else if (a === "request_force_unlock") {
      items.push({ label: "Request force unlock", enabled: true, onClick: () => void runRequestOfHead(detail.job_card_id, "force_unlock", onReload) });
    } else if (a === "request_stop") {
      items.push({ label: "Request stop", enabled: true, onClick: () => void runRequestOfHead(detail.job_card_id, "stop_process", onReload) });
    }
  }
  if (cancellable) {
    items.push({
      label: "Cancel JC",
      enabled: true,
      onClick: () => cancelJc(),
    });
  }
  if (canEditQuality) {
    items.push({
      label: "Manage Quality rows",
      enabled: editable,
      onClick: () => setDialog("quality"),
    });
  }

  async function callApi(method: "PUT" | "POST" | "DELETE", path: string, body: unknown, okMsg: string) {
    try {
      const res = await apiFetch(path, { method, body: body !== undefined ? JSON.stringify(body) : undefined });
      if (!res.ok) {
        let detailText: string;
        try { detailText = await res.text(); } catch { detailText = `HTTP ${res.status}`; }
        throw new Error(detailText || `HTTP ${res.status}`);
      }
      window.alert(okMsg);
      onReload();
    } catch (e) {
      window.alert(friendlyJobCardError(e));
    }
  }

  // Same confirm and reply as the action bar's CLOSE JC: what closing sends on.
  async function closeJc() {
    if (!window.confirm(`Close Job Card\n\n${closeConfirmMessage(detail)}`)) return;
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/close`, { method: "PUT" });
      if (!res.ok) throw new Error(await readApiErrorMessage(res, `HTTP ${res.status}`));
      window.alert("Job card closed." + sentOnNote(await res.json().catch(() => null)));
      onReload();
    } catch (e) {
      window.alert(friendlyJobCardError(e));
    }
  }
  function forceUnlockJc() {
    // Delegates to the module-scope shared runner so the LockBanner CTA
    // hits the SAME prompts + RPC path — no behavioural drift between the
    // two entry points (C3-H1 + H2).
    void runForceUnlockJc(detail.job_card_id, onReload);
  }
  // The production head's own stop: cancels the card mid-run and sends on or
  // releases the next stage (POST /stop, job_card_v2.stop_job_card).
  function stopJc() {
    const reason = window.prompt("Stop process — reason (recorded under your name):");
    if (reason == null || !reason.trim()) return;
    if (!window.confirm(`Stop this job card?\n\nIt is cancelled and can't be restarted.\n\n"${reason.trim()}"`)) return;
    void callApi(
      "POST",
      `/api/v1/production/job-cards-v2/${detail.job_card_id}/stop`,
      { reason: reason.trim() },
      "Job card stopped.",
    );
  }
  function cancelJc() {
    const reason = window.prompt("Cancel Job Card — reason:");
    if (reason == null || !reason.trim()) return;
    if (!window.confirm(`Cancel Job Card?\n\n"${reason.trim()}"`)) return;
    void callApi(
      "DELETE",
      `/api/v1/production/job-cards-v2/${detail.job_card_id}`,
      { reason: reason.trim() },
      "Job card cancelled.",
    );
  }

  // Close the menu on outside click.
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-overflow-menu]")) setOpen(false);
    }
    if (open) document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  return (
    <div className="relative" data-overflow-menu>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        // 28 px is under the 32 px tap target _ActionButton documents, and
        // this is the only way to Close JC / Force unlock / Cancel JC, so it
        // grows to 36 px below md. md and up is byte-identical to today.
        className="w-7 h-7 max-md:w-9 max-md:h-9 max-md:shrink-0 rounded-sm hover:bg-[var(--surface-divider)] text-[var(--text-secondary)] flex items-center justify-center"
        aria-label="More actions"
        title="More actions"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
          <circle cx="12" cy="5"  r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </button>
      {open ? (
        <div
          className={[
            // Anchored right (the trigger sits at the right of the page
            // header), but capped at viewport width minus a small margin so
            // the panel breaks to the narrower wrapped width rather than
            // bleeding off the screen when the viewport is too narrow to
            // fit 200px. Tall menus scroll vertically.
            "absolute right-0 z-10 mt-1 w-[200px] max-w-[calc(100vw-1rem)]",
            "max-h-[60vh] overflow-y-auto",
            "bg-white border border-[var(--aws-border)] rounded-md shadow-[0_4px_12px_rgba(0,28,36,0.18)] p-1",
          ].join(" ")}
        >
          {items.map((it, i) => (
            <button
              key={i}
              type="button"
              disabled={!it.enabled}
              onClick={() => { setOpen(false); it.onClick(); }}
              className={[
                "w-full text-left px-2 py-1.5 text-[13px] rounded-sm",
                it.enabled ? "text-[var(--text-primary)] hover:bg-[var(--surface-disabled)]" : "text-[var(--text-disabled)] cursor-not-allowed",
              ].join(" ")}
            >
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
      {dialog === "header" ? (
        <EditHeaderDialog
          jobCardId={detail.job_card_id}
          current={detail}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); onReload(); }}
        />
      ) : null}
      {dialog === "quality" ? (
        <ManageQualityRowsDialog
          jobCardId={detail.job_card_id}
          detail={detail}
          onClose={() => setDialog(null)}
          onChanged={onReload}
        />
      ) : null}
    </div>
  );
}

// ── Stage Chain tab ───────────────────────────────────────────────────────
//
// Mirrors StageChainFragment on Android — a vertical list of every step on
// this JC's plan line. Each entry shows step number, process, stage, status,
// and the qty handoffs (carried in / dispatched out) so the operator can see
// where the material is in the chain at a glance. The current step is
// non-clickable; the others jump to their own detail page.

// Render one side of a step's material handoff. When a concrete SFG#### code is
// present (a real Slice-3 2-stage seam) show it in mono so the operator sees the
// code flowing JC1.output → JC2.input. Otherwise just show the kind — including a
// plain "SFG" for a non-seam intermediate (every non-first step defaults to
// input_kind='SFG' even on legacy multi-step chains that carry no code, so we
// must NOT render those as "SFG ?"). Null kind falls back to "?".
// Plain-text twin of <SeamKind> — same decision, no markup. Used for the
// `title` on the (truncating) chain meta line so the seam code stays
// recoverable when the line is clipped.
function seamText(kind: string | null, code: string | null): string {
  return code && (kind || "").toUpperCase() === "SFG" ? code : (kind || "?");
}

function SeamKind({ kind, code }: { kind: string | null; code: string | null }) {
  if (code && (kind || "").toUpperCase() === "SFG") {
    return <span className="font-mono font-semibold text-[var(--aws-navy)]">{seamText(kind, code)}</span>;
  }
  return <>{seamText(kind, code)}</>;
}

// ── SFG inventory picker (Slice 5) ─────────────────────────────────────────
// On a Final-FG / pack-of-existing-SFG stage that consumes an SFG####, lists the
// AVAILABLE WIP/SFG batches (inventory_batch item_type='wip') its upstream
// Create-WIP stage materialised on close — in FIFO order with expiry. "Use"
// fills that batch's qty into the SFG consumption input (when the stage has an
// SFG bom_line to record against; chain consumers auto-record via carried-in).
type SfgBatch = {
  batch_id: string;
  sku_name: string | null;
  current_qty_kg: number | null;
  inward_date: string | null;
  expiry_date: string | null;
  floor_id: string | null;
  status: string | null;
};

// `sfgCode` is what the stock is looked up by; `displayName` is what the panel
// calls it (a packing card names its article, lib/job-card-packing-name).
function SfgInventoryPicker({ sfgCode, displayName, entity, onUse }: { sfgCode: string; displayName?: string | null; entity: string | null; onUse?: (qty: number) => void }) {
  const shown = displayName || sfgCode;
  const [batches, setBatches] = useState<SfgBatch[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!sfgCode || !entity) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(
          `/api/v1/production/job-cards-v2/sfg-inventory?sku_name=${encodeURIComponent(sfgCode)}&entity=${encodeURIComponent(entity)}`,
        );
        if (res.status === 401) return; // apiFetch redirected
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { batches?: SfgBatch[] };
        if (!cancelled) setBatches(json.batches ?? []);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [sfgCode, entity]);

  const total = (batches ?? []).reduce((s, b) => s + (b.current_qty_kg ?? 0), 0);
  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <Panel title={`SFG inventory · ${shown}`}>
      {err ? (
        <EmptyHint>Couldn’t load WIP stock ({err}).</EmptyHint>
      ) : batches === null ? (
        <EmptyHint>Loading WIP stock…</EmptyHint>
      ) : batches.length === 0 ? (
        <EmptyHint>No available WIP stock for {shown} yet — it materialises when the upstream Create-WIP stage closes.</EmptyHint>
      ) : (
        <div className="space-y-1.5">
          <div className="text-[12px] text-[var(--text-secondary)]">
            {batches.length} batch{batches.length === 1 ? "" : "es"} · {fmtKg(total)} available (FIFO)
          </div>
          <ul className="space-y-1">
            {batches.map((b) => {
              const expired = !!b.expiry_date && b.expiry_date < todayIso;
              return (
                // Six facts and a button on one unwrapping flex line: on a
                // phone the button was the item that got pushed out, and the
                // Panel clipped it — the only way to pull WIP stock into the
                // consumption field was unreachable. Two grid tracks instead,
                // so the action keeps its own column whatever the facts do,
                // and the facts wrap inside theirs. From md up the row looks
                // exactly as before (facts left, Use right).
                <li key={b.batch_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border border-[var(--aws-border)] bg-white p-2 text-[12px]">
                  <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">{b.batch_id}</span>
                    <span className="font-semibold">{fmtKg(b.current_qty_kg)}</span>
                    <span className="text-[var(--text-muted)]">in {b.inward_date || "—"}</span>
                    <span className={expired ? "text-[var(--text-danger)] font-medium" : "text-[var(--text-muted)]"}>
                      exp {b.expiry_date || "—"}{expired ? " (expired)" : ""}
                    </span>
                    <span className="text-[var(--text-muted)]">{b.floor_id || "—"}</span>
                  </div>
                  {onUse ? (
                    <button
                      type="button"
                      onClick={() => onUse(b.current_qty_kg ?? 0)}
                      aria-label={`Use ${fmtKg(b.current_qty_kg)} from batch ${b.batch_id}`}
                      className="shrink-0 h-9 md:h-auto rounded border border-[var(--aws-navy)] px-2 py-0.5 text-[11px] text-[var(--aws-navy)] hover:bg-[var(--surface-divider)]"
                    >
                      Use
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
  );
}

function StageChainTab({ chain, detail, onJump }: { chain: ChainStep[]; detail: JobCardDetail; onJump: (id: number) => void }) {
  // G4 — split the richer Bar-Line Process string into a read-only token
  // sequence for reference. Defensive: only when the backend surfaced it.
  // bar_line_process tokens are '+'-separated (e.g. "Receiving + Sorting + Roasting
  // + …"), matching the backend's _split_process_category. Also tolerate >/→/,
  // just in case, but '+' is the real delimiter.
  const barLineTokens = (detail.bar_line_process || "")
    .split(/[+>→,]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (chain.length === 0) {
    return (
      <Panel>
        <EmptyHint>No stage chain available for this job card.</EmptyHint>
      </Panel>
    );
  }
  return (
    <Panel title={`Stage chain · ${chain.length} ${chain.length === 1 ? "step" : "steps"}`}>
      {barLineTokens.length > 0 ? (
        <div className="mb-3 rounded-md border border-[var(--aws-border)] bg-[var(--surface-divider)] p-2.5">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[10px] uppercase tracking-wide font-semibold text-[var(--text-muted)]">
              Bar Line Process
            </span>
            {detail.bar_line_routed === true ? (
              <span className="text-[10px] font-semibold text-[var(--aws-navy)]">applied</span>
            ) : (
              <span className="text-[10px] font-medium text-[var(--text-secondary)]">not applied</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1" title={detail.bar_line_process ?? ""}>
            {barLineTokens.map((tok, i) => (
              <span key={`${tok}-${i}`} className="inline-flex items-center gap-1">
                {i > 0 ? <span className="text-[var(--text-muted)] text-[11px]">→</span> : null}
                <span className="font-mono text-[11px] font-semibold text-[var(--aws-navy)] bg-white border border-[var(--aws-border)] rounded-sm px-1.5 py-0.5">
                  {tok}
                </span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
      <ol className="space-y-2">
        {chain.map((step) => {
          // Row text derived once and shared by the visible meta line and its
          // title, so the tooltip can never drift from what is on screen.
          // A packing step (makes FG from an SFG) names the article it packs, not
          // the SFG (lib/job-card-packing-name); its SFG stays in the tooltip.
          const packsArticle = isPackingStage(step.output_kind)
            && (step.input_kind ?? "").toUpperCase() === "SFG" && !!step.input_code && !!detail.fg_sku_name;
          const inputText = packsArticle ? (detail.fg_sku_name as string) : seamText(step.input_kind, step.input_code);
          const metaText = `${step.stage || "—"} · ${inputText} → ${seamText(step.output_kind, step.output_code)} · ${step.floor || "—"}`;
          return (
            <li key={step.job_card_id}>
              <button
                type="button"
                disabled={step.is_current}
                onClick={() => onJump(step.job_card_id)}
                className={[
                  "w-full text-left rounded-md border p-3 transition",
                  step.is_current
                    ? "border-[var(--aws-orange)] bg-[#fbeced] cursor-default ring-1 ring-[var(--aws-orange)]"
                    : "border-[var(--aws-border)] bg-white hover:border-[var(--aws-navy)] hover:shadow-[0_1px_4px_rgba(0,28,36,0.15)]",
                ].join(" ")}
              >
                {/* Below md the status chip drops to its own line (basis-full)
                    so the process name and the seam codes get the whole card
                    width instead of the ~110 px the chip used to leave them.
                    md+ is the same single nowrap row as before. */}
                <div className="flex flex-wrap md:flex-nowrap items-start md:items-center gap-x-3 gap-y-1 mb-1">
                  <span
                    className={[
                      "inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-bold shrink-0",
                      step.is_current ? "bg-[var(--aws-orange)] text-white" : "bg-[var(--surface-divider)] text-[var(--text-secondary)]",
                    ].join(" ")}
                  >
                    {step.step_number}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div
                      className={["text-[14px] break-words md:truncate", step.is_current ? "font-semibold text-[var(--text-primary)]" : "text-[var(--text-primary)]"].join(" ")}
                      title={step.process_name || undefined}
                    >
                      {step.process_name || "—"}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)] break-words md:truncate" title={packsArticle ? `${metaText} (SFG ${step.input_code})` : metaText}>
                      {step.stage || "—"} ·{" "}
                      {packsArticle
                        ? <span className="font-semibold text-[var(--aws-navy)]">{inputText}</span>
                        : <SeamKind kind={step.input_kind} code={step.input_code} />}
                      {" → "}
                      <SeamKind kind={step.output_kind} code={step.output_code} />
                      {" · "}
                      {step.floor || "—"}
                    </div>
                  </div>
                  <div className="shrink-0 basis-full md:basis-auto flex justify-end md:block">
                    <StatusPill status={step.status} />
                  </div>
                </div>
                <dl className="grid grid-cols-3 gap-x-3 text-[11px] mt-2">
                  <Inline label="Planned" value={fmtKg(step.planned_qty_kg)} />
                  <Inline label="Carried in" value={fmtKg(step.carried_qty_kg)} />
                  <Inline label="Dispatched" value={fmtKg(step.dispatched_to_next_kg)} />
                </dl>
              </button>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

// Label beside value at md+, label stacked over value below it. The three
// of these sit in a grid-cols-3 that never folds, so at 360 px each cell is
// only ~85 px — wide enough for the label OR the value, not both on one line.
function Inline({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <span className="block md:inline uppercase tracking-wide font-semibold text-[var(--text-muted)] text-[10px] md:mr-1">{label}</span>
      <span className="block md:inline text-[12px] text-[var(--text-primary)] break-words" title={value}>{value}</span>
    </div>
  );
}

function StatusPill({ status, small }: { status: string | null; small?: boolean }) {
  const style = STATUS_STYLES[status ?? ""] ?? STATUS_STYLES.unlocked;
  return (
    <span
      className={["inline-block font-semibold rounded-sm capitalize whitespace-nowrap", small ? "text-[10px] px-1.5 py-0" : "text-[11px] px-2 py-0.5"].join(" ")}
      style={{ background: style.bg, color: style.fg, border: `1px solid ${style.ring}` }}
    >
      {fmtStatus(status) || "—"}
    </span>
  );
}

// ── Tab strip + panel ─────────────────────────────────────────────────────

// Which sides of the tab strip still have tabs hidden past the edge.
function stripEdges(el: HTMLElement): { left: boolean; right: boolean } {
  return {
    left: el.scrollLeft > 1,
    right: el.scrollWidth - el.clientWidth - el.scrollLeft > 1,
  };
}

function TabStrip({ value, onChange }: { value: TabKey; onChange: (t: TabKey) => void }) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  // Nine tabs never fit a phone, so the strip scrolls — the fix is telling the
  // operator that it does (fade on the right edge) and making sure the tab
  // they are on is on screen when the page renders (a deep link to Remarks
  // used to open with the strip scrolled to 0 and the selection off-screen).
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[aria-selected="true"]');
    // block:'nearest' so pulling a far-right tab into view scrolls the strip
    // only — never the page.
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    // Same object back when nothing changed, so a scroll gesture doesn't
    // re-render the strip on every frame.
    const sync = () => setEdges((prev) => {
      const next = stripEdges(el);
      return prev.left === next.left && prev.right === next.right ? prev : next;
    });
    // Deferred past the effect body: a synchronous setState here is the
    // cascading-render pattern react-hooks/set-state-in-effect rejects.
    queueMicrotask(sync);
    el.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    return () => {
      el.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [value]);

  return (
    // Adaptive across devices: the row scrolls horizontally when the tabs
    // overflow (phones) and lays out fully on wider screens. Tabs never shrink
    // so labels stay readable; the scrollbar is hidden for a clean strip and
    // touch momentum scrolling kicks in natively.
    <div className="relative mb-4">
      <div
        ref={stripRef}
        role="tablist"
        className="border-b border-[var(--aws-border)] flex flex-nowrap gap-1 overflow-x-auto [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TABS.map((t) => {
          const active = t.key === value;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={active}
              onClick={() => onChange(t.key)}
              className={["shrink-0 px-3 sm:px-4 py-2 text-[12px] sm:text-[13px] font-medium whitespace-nowrap border-b-2 -mb-px transition", active ? "border-[var(--aws-orange)] text-[var(--text-primary)]" : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"].join(" ")}
            >
              {/* Short label below md, full label from md up. display:none
                  keeps the hidden one out of the accessibility tree, so the
                  tab is announced with exactly one name. */}
              {t.short ? (
                <>
                  {/* The tooltip sits on the short label only. At md+ the
                      button already shows the full name, and a tooltip
                      repeating it would make three tabs out of nine behave
                      differently from the other six on hover. */}
                  <span className="md:hidden" title={t.label}>{t.short}</span>
                  <span className="hidden md:inline">{t.label}</span>
                </>
              ) : (
                t.label
              )}
            </button>
          );
        })}
      </div>
      {/* Edge fades — the only hint that more tabs exist, since the scrollbar
          is hidden. Each side shows only while there is something past it
          (so the last tab, reached by deep link, still says "more to the
          left"), and only below md where the strip actually overflows. */}
      {edges.left ? (
        <div
          aria-hidden="true"
          className="md:hidden pointer-events-none absolute left-0 top-0 bottom-px w-8 bg-linear-to-r from-[var(--background)] to-transparent"
        />
      ) : null}
      {edges.right ? (
        <div
          aria-hidden="true"
          className="md:hidden pointer-events-none absolute right-0 top-0 bottom-px w-8 bg-linear-to-l from-[var(--background)] to-transparent"
        />
      ) : null}
    </div>
  );
}

function TabPanel({
  detail, chain, tab, onReload, onJumpJc, onJumpToBoxes, focusBatchId, onFocusConsumed,
}: {
  detail: JobCardDetail;
  chain: ChainStep[];
  tab: TabKey;
  onReload: () => void;
  onJumpJc: (id: number) => void;
  onJumpToBoxes: (batchId: number) => void;
  focusBatchId: number | null;
  onFocusConsumed: () => void;
}) {
  // A packing card shows its article where its SFG's name would appear
  // (lib/job-card-packing-name) — in both box-scan lists.
  const packingName = useMemo(() => packingDisplayName(detail), [detail]);
  switch (tab) {
    case "chain":      return <StageChainTab chain={chain} detail={detail} onJump={onJumpJc} />;
    case "allocation": return (
      <MaterialAllocationTab
        jobCardId={detail.job_card_id}
        warehouse={detail.factory}
        floor={detail.floor}
        bomLines={detail.bom_lines ?? []}
        // The production requirement: this job card's RM (kg) and PM (pcs) indent lines.
        indents={[
          ...(detail.rm_indents ?? []).map((r) => ({ ...r, item_type: "RM" })),
          ...(detail.pm_indents ?? []).map((p) => ({ ...p, item_type: "PM" })),
        ]}
        bomChanges={detail.bom_changes ?? null}
        onReload={onReload}
      />
    );
    case "rawmaterial": return (
      <RawMaterialTab jcId={detail.job_card_id} manualPrint rmArticles={rmArticleOptions(detail.bom_lines ?? [])} displayArticle={packingName} />
    );
    case "overview":   return <OverviewTab detail={detail} chain={chain} onReload={onReload} />;
    case "accounting": return <AccountingTab detail={detail} onReload={onReload} onJumpToBoxes={onJumpToBoxes} />;
    case "quality":    return <QualityTab detail={detail} onReload={onReload} />;
    case "signoffs":   return <SignOffsTab detail={detail} onReload={onReload} />;
    case "remarks":    return <RemarksTab detail={detail} onReload={onReload} />;
    case "sfgboxes":   return <SfgBoxesTab detail={detail} onReload={onReload} focusBatchId={focusBatchId} onFocusConsumed={onFocusConsumed} packingName={packingName} />;
    case "amendments": return <AmendmentsTab jcId={detail.job_card_id} />;
  }
}

// ── SFG Boxes tab (Slice 6) ───────────────────────────────────────────────
// Producer stages (output_kind SFG/WIP) split their net SFG into weighed boxes
// and print one QR label per box; consumer stages (input_kind SFG) scan those
// QRs to receive the SFG, with wrong-SFG / wrong-source / already-received boxes
// rejected. box_id is the "<8-digit-time-base>-<counter>" TEXT QR payload (mig 070).

type SfgBoxRow = {
  box_id: string;            // carton_id aliased AS box_id; TEXT "<base>-<counter>" (mig 070)
  sfg_code: string | null;
  fg_sku_name?: string | null;  // SFG name, now stamped on the box at creation
  net_weight: number;
  gross_weight: number | null;
  batch_code?: string | null;
  batch_id?: number | null;     // linked job_card_batch_v2.batch_id (8-digit bigint)
  units?: number | null;
  status: string;
  received_into_job_card_id: number | null;
  created_at?: string | null;   // when the box was made — its label's date
  // Optional / phase-7 genealogy additions. box_number/total_boxes/lot_number
  // were dropped from sfg_box in mig 067, so the backend no longer returns them.
  box_number?: number;
  total_boxes?: number;
  lot_number?: string | null;
  parent_box_id?: string | null;
};

type SfgScanResult = {
  expected_sfg: string | null;
  boxes_accepted: number;
  boxes_rejected: number;
  total_received_kg: number;
  accepted_boxes: { box_id: string; sfg_code: string | null; net_weight: number }[];
  rejected_boxes: { box_id: string; reason: string }[];
};

function SfgBoxesTab({ detail, onReload, focusBatchId, onFocusConsumed, packingName }: { detail: JobCardDetail; onReload: () => void; focusBatchId?: number | null; onFocusConsumed?: () => void; packingName?: (article: string | null) => string | null }) {
  const jcId = detail.job_card_id;
  const isProducer = ["SFG", "WIP"].includes((detail.output_kind ?? "").toUpperCase());
  const isConsumer = (detail.input_kind ?? "").toUpperCase() === "SFG";
  // Fine-grained permission gate (UX only; server still enforces) for the
  // consumer scan-in flow.
  const canScan = useHasPermission("production", "job_cards", "material_scan", "scan");
  // Offering the "Mark job card completed" button below. The server enforces it
  // (and its own open-shift / open-batch / unbalanced gates) either way.
  const canComplete = useHasPermission("production", "job_cards", "overview", "complete");

  const [boxes, setBoxes] = useState<SfgBoxRow[]>([]);
  const [boxOutputs, setBoxOutputs] = useState<BoxOutput[]>([]);
  const [byBatch, setByBatch] = useState<BoxingBatch[]>([]); // per-batch box rollup from the same payload
  const [batches, setBatches] = useState<BatchRow[]>([]); // full rows — drives both the box grouping and the live accounting table

  const [loading, setLoading] = useState(true);   // mirrors Material-In's box fetch
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [scanText, setScanText] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<SfgScanResult | null>(null);
  const [scanErr, setScanErr] = useState<string | null>(null);
  const [selBatch, setSelBatch] = useState<number | null>(null); // batch picked in the Accounting selector above the scanner
  const [completing, setCompleting] = useState(false);
  const [completeMsg, setCompleteMsg] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  // What the 101.6 mm box labels say about the card: its customer (DMart for
  // Avenue Supermarts), article, entity and SO. A merged process card feeds
  // several packaging cards, one per DMart DC, so its labels name no DC.
  const labelContext = useMemo<BoxLabelContext>(() => ({
    customerName: detail.customer_name,
    article: detail.fg_sku_name,
    entity: detail.entity,
    jobCardId: detail.job_card_id,
    soNumbers: detail.section_1_product?.so_numbers ?? detail.so_numbers ?? [],
    sharedAcrossCards: detail.process_group_id != null,
  }), [detail]);

  const loadBoxes = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);   // clear a prior error so a Retry shows the loading state
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${jcId}/wip-boxes`);
      if (!res.ok) { setLoadErr(await readApiErrorMessage(res, "Could not load boxes")); return; }
      const data = (await res.json()) as { boxes?: SfgBoxRow[]; by_batch?: BoxingBatch[]; outputs?: BoxOutput[] };
      const rows = data.boxes ?? [];
      setBoxes(rows);
      // The products a box can be for (a merged card with a separate SFG each).
      setBoxOutputs(Array.isArray(data.outputs) ? data.outputs : []);
      // by_batch is the server's rollup. An older server doesn't send it, and the
      // banner must not simply vanish there — the same figures are derivable from
      // the box rows this payload already carries.
      setByBatch(Array.isArray(data.by_batch) ? data.by_batch : rollupBoxesByBatch(rows));
      setLoadErr(null);
    } catch (e) {
      setLoadErr(friendlyJobCardError(e));
    } finally {
      setLoading(false);
    }
  }, [jcId]);

  useEffect(() => {
    // Deferred past the synchronous effect body (react-hooks/set-state-in-effect)
    // — the same queueMicrotask idiom used by useSeesCost / useMe in lib/.
    queueMicrotask(() => { void loadBoxes(); });
  }, [loadBoxes]);

  // Job-card batches for the produced-boxes batch dropdowns (edit + add flows)
  // and for the ready-to-complete banner. Re-runnable: a print closes the last
  // gap on a batch, so the banner has to be able to re-read the batch rows
  // without the operator leaving the tab and coming back.
  const loadBatches = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${jcId}/batches`, { signal });
      if (!res.ok || signal?.aborted) return;
      const data = (await res.json()) as { batches?: BatchRow[] };
      if (signal?.aborted) return;
      setBatches(Array.isArray(data.batches) ? data.batches : []);
    } catch { /* non-fatal — an abort lands here too */ }
  }, [jcId]);

  useEffect(() => {
    const ctrl = new AbortController();
    queueMicrotask(() => { void loadBatches(ctrl.signal); });
    return () => ctrl.abort();
  }, [loadBatches]);

  // Edit log → field keys ever changed, so edited box values render light red.
  // Re-read whenever boxes reload (after a save) so a fresh edit lights up.
  const changedKeys = useJcEditLog(jcId, boxes);

  async function scanBoxes() {
    // Box ids are now "<8-digit>-<counter>" TEXT — split on whitespace/comma and
    // keep the raw strings (no numeric coercion).
    const ids = scanText
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (ids.length === 0) { setScanErr("Enter one or more box ids."); return; }
    setScanning(true);
    setScanErr(null);
    setScanResult(null);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${jcId}/scan-sfg-boxes`, {
        method: "POST",
        body: JSON.stringify({ box_ids: ids }),
      });
      if (!res.ok) { setScanErr(await readApiErrorMessage(res, "Scan failed")); return; }
      setScanResult((await res.json()) as SfgScanResult);
      setScanText("");
    } catch (e) {
      setScanErr(friendlyJobCardError(e));
    } finally {
      setScanning(false);
    }
  }

  // max-sm:h-9 — 28 px is under the 32 px tap target _ActionButton
  // documents, and both users of this class ("Mark job card completed",
  // "Scan boxes") are thumb targets on the floor. A max-* variant is
  // emitted after every plain utility, so it beats the base h-7 whatever
  // order the class string is in; sm and up keeps today's 28 px.
  const btnCls =
    "h-7 max-sm:h-9 px-3 rounded-[2px] text-[12px] font-semibold border bg-[var(--aws-orange)] " +
    "border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white " +
    "disabled:opacity-50 disabled:cursor-not-allowed";

  // The batch summary's pinned Batch column, from when a phone scrolled this
  // table sideways; a phone gets cards now (below), and `md:static` keeps the
  // pin off where the table shows. The separator is a box-shadow because
  // borders on a border-collapse table belong to the table, and the
  // background is supplied per cell (the selected row is tinted).
  const pinCell = "sticky md:static left-0 z-10 shadow-[1px_0_0_0_var(--aws-border)] md:shadow-none";
  // A fixed track below md so the pinned pane cannot change width mid-scroll;
  // from md up the column sizes itself exactly as before.
  const pinTrack = "w-[140px] min-w-[140px] max-w-[140px] md:w-auto md:min-w-0 md:max-w-none break-words";

  // Batch picked in the selector (defaults to the first accounting batch until
  // the operator changes it). SFG/FG name is JC-level — shared by every batch.
  const selectedBatchId = selBatch ?? batches[0]?.batch_id ?? null;
  const fgName = detail.fg_sku_name || detail.output_code || "—";
  // Live accounting, computed in the frontend — the SAME pure computeBatchSummary
  // the Accounting tab uses, over the SAME shared `detail`. Recomputes whenever
  // the batch rows or detail change (a box scan / save reloads both), so the
  // numbers track the data as it loads. No server-stored percentages trusted;
  // open batches balance live, closed batches show their persisted snapshot.
  const articles = useMemo(() => computeArticles(detail), [detail]);
  const perBatchSummaries = useMemo(
    () => batches.map((b) => ({ batch: b, summary: computeBatchSummary(b, detail, articles) })),
    [batches, detail, articles],
  );

  // "Nothing left to box" — the last step of this job card's flow. Printing the
  // labels is where the operator finds out; this is where they're told, and
  // offered the button. Nothing completes on its own: the button calls PUT
  // …/complete, which keeps every refusal it already has (open shift, open
  // batch, unbalanced accounting) and is the only thing that decides.
  const boxing = useMemo(
    () => boxingState(
      batches.map((b) => ({
        batch_id: b.batch_id,
        batch_number: b.batch_number,
        status: b.status,
        produced_qty_kg: _num(b.produced_qty_kg),
        input_qty_kg: _num(b.input_qty_kg),
        planned_qty_kg: _num(b.planned_qty_kg),
      })),
      byBatch,
    ),
    [batches, byBatch],
  );
  const hasBoxes = byBatch.some((e) => e.boxes > 0);

  async function completeJobCard() {
    if (!window.confirm("Complete Job Card\n\nAll boxes are printed and nothing is left to box. Mark this job card as completed?")) return;
    setCompleting(true);
    setCompleteMsg(null);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${jcId}/complete`, { method: "PUT" });
      if (!res.ok) {
        // The server's refusals ARE the answer — an open shift or an unbalanced
        // batch is something the operator has to go and fix, so its message is
        // shown as it stands rather than reworded or worked around.
        setCompleteMsg({ kind: "err", msg: await readApiErrorMessage(res, `HTTP ${res.status}`) });
        return;
      }
      setCompleteMsg({ kind: "ok", msg: "Job card completed." });
      onReload();
    } catch (e) {
      setCompleteMsg({ kind: "err", msg: friendlyJobCardError(e) });
    } finally {
      setCompleting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Batch selector + LIVE accounting table, above the scanner. Batches come
          from GET …/batches (job_card_batch_v2 — the Accounting tab's batches);
          every kg column (input / output / loss / balance / is_balanced) is
          recomputed client-side by computeBatchSummary, so it tracks live. */}
      {batches.length > 0 ? (
        <div className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="jc-batch-sel" className="text-[13px] font-semibold text-[var(--text-primary)]">Batch (from Accounting)</label>
            <select
              id="jc-batch-sel"
              value={selectedBatchId ?? ""}
              onChange={(e) => setSelBatch(e.target.value === "" ? null : Number(e.target.value))}
              className="h-8 max-sm:h-9 min-w-[180px] max-sm:w-full px-2 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[var(--aws-navy)] text-[var(--text-primary)]"
            >
              {batches.map((b) => (
                <option key={b.batch_id} value={b.batch_id}>
                  {b.batch_label?.trim() || `Batch ${b.batch_number}`}
                </option>
              ))}
            </select>
          </div>

          {/* Below md the batches are cards (just below); the table is md and
              up, where it sizes itself and a long name wraps. Its pinned Batch
              column and max-md nowrap cells are leftovers of the phone
              scroller and do nothing there. */}
          {/* Phone: one card per batch — the table below needed 620 px and
              scrolled sideways (2026-10-26). Same figures, same order. */}
          <ul role="list" className="md:hidden space-y-2" aria-label="Batches and their live accounting">
            {perBatchSummaries.map(({ batch: b, summary: s }) => {
              const input = _num(b.input_qty_kg) || s.rmConsumedKg;
              const units = b.fg_actual_units == null ? null : Number(b.fg_actual_units);
              const sel = b.batch_id === selectedBatchId;
              const fig = (label: string, v: string) => (
                <div className="min-w-0">
                  <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">{label}</dt>
                  <dd className="font-mono tabular-nums text-[12px] text-[var(--text-primary)]">{v}</dd>
                </div>
              );
              return (
                <li key={b.batch_id} role="listitem" className={`rounded border px-3 py-2 ${sel ? "border-[#f0c48a] bg-[#fff4e6]" : "border-[var(--aws-border)]"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)] break-words">
                      {b.batch_label?.trim() || `Batch ${b.batch_number}`}
                    </span>
                    {s.isBalanced == null ? null : s.isBalanced ? (
                      <span className="shrink-0 rounded-full bg-[#eaf6ed] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-success)]">Balanced</span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-[#fdecea] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-danger)]">Off-balance</span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] break-words">{fgName}</div>
                  <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1">
                    {fig("Input", input > 0 ? `${input.toFixed(3)} kg` : "—")}
                    {fig("Output", `${s.fgOutKg > 0 ? `${s.fgOutKg.toFixed(3)} kg` : "—"}${units != null && Number.isFinite(units) && units > 0 ? ` · ${units}u` : ""}`)}
                    {fig("Loss", s.lossKg > 0 ? `${s.lossKg.toFixed(3)} kg` : "—")}
                    {fig("Balance", s.balanceDiff != null ? `${s.balanceDiff > 0 ? "+" : ""}${s.balanceDiff.toFixed(3)} kg` : "—")}
                  </dl>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-[var(--text-muted)] border-b border-[var(--aws-border)]">
                  <th scope="col" className={`py-1.5 pr-3 font-semibold ${pinCell} ${pinTrack} bg-white`}>Batch</th>
                  <th className="py-1.5 pr-3 font-semibold">SFG / FG</th>
                  <th className="py-1.5 pr-3 font-semibold text-right">Input</th>
                  <th className="py-1.5 pr-3 font-semibold text-right">Output</th>
                  <th className="py-1.5 pr-3 font-semibold text-right">Loss</th>
                  <th className="py-1.5 pr-3 font-semibold text-right">Balance</th>
                  <th className="py-1.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {perBatchSummaries.map(({ batch: b, summary: s }) => {
                  const input = _num(b.input_qty_kg) || s.rmConsumedKg;
                  const units = b.fg_actual_units == null ? null : Number(b.fg_actual_units);
                  const sel = b.batch_id === selectedBatchId;
                  return (
                    <tr key={b.batch_id} className={`border-b border-[var(--aws-border)] last:border-0 ${sel ? "bg-[#fff4e6]" : ""}`}>
                      {/* The pinned cell carries the row tint itself — a
                          transparent sticky cell shows the scrolled columns
                          through it. Both values match the row, so md+ (where
                          the pin is off) looks exactly as it did. */}
                      <th scope="row" className={`py-1.5 pr-3 text-left font-normal text-[var(--text-primary)] ${pinCell} ${pinTrack} ${sel ? "bg-[#fff4e6]" : "bg-white"}`}>{b.batch_label?.trim() || `Batch ${b.batch_number}`}</th>
                      <td className="py-1.5 pr-3 text-[var(--text-primary)] break-words">{fgName}</td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums max-md:whitespace-nowrap text-[var(--text-primary)]">{input > 0 ? `${input.toFixed(3)} kg` : "—"}</td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums max-md:whitespace-nowrap text-[var(--text-primary)]">
                        {s.fgOutKg > 0 ? `${s.fgOutKg.toFixed(3)} kg` : "—"}{units != null && Number.isFinite(units) && units > 0 ? ` · ${units}u` : ""}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums max-md:whitespace-nowrap text-[var(--text-primary)]">{s.lossKg > 0 ? `${s.lossKg.toFixed(3)} kg` : "—"}</td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums max-md:whitespace-nowrap text-[var(--text-primary)]">
                        {s.balanceDiff != null ? `${s.balanceDiff > 0 ? "+" : ""}${s.balanceDiff.toFixed(3)} kg` : "—"}
                      </td>
                      <td className="py-1.5 max-md:whitespace-nowrap">
                        {s.isBalanced == null ? (
                          <span className="text-[11px] text-[var(--text-muted)]">—</span>
                        ) : s.isBalanced ? (
                          <span className="inline-block rounded-full bg-[#eaf6ed] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-success)]">Balanced</span>
                        ) : (
                          <span className="inline-block rounded-full bg-[#fdecea] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-danger)]">Off-balance</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Packaging (FG) cards: print the shipper-carton stickers — the
          customer's own format (DMart, Del Monte, Trent, …) or, for any
          customer, the article's own-label / bulk row. The panel hides itself
          when the card has neither; `known` lets it show while it loads only
          for a customer that has a format. Producer cards box their SFG below
          instead, so the panel stays off them. */}
      {!isProducer ? (
        <CartonStickerPanel jobCardId={jcId} known={!!cartonCustomerOf(detail.customer_name)} />
      ) : null}

      {/* Same box-scan feature as the Raw Material tab (store / list / ✕ delete /
          duplicate guard), scanning boxes into this JC. Manual print for a box
          with no sticker stays on the Raw Material tab only (removed here
          30 Nov 2026); so do the "Applied to the next scan" fields. */}
      <BoxScanPanel
        jcId={jcId}
        scanTitle="Scan Box QR"
        listHeading="Scanned boxes"
        emptyHint="Scan a box QR to add it."
        issuesHeading="Boxed (per article)"
        nextScanDetail={false}
        displayArticle={packingName}
      />

      {!isProducer && !isConsumer && (
        <EmptyHint>This stage neither produces nor consumes SFG — no boxes apply.</EmptyHint>
      )}

      {/* Non-producer box-load errors (consumer stages scan; they don't view the
          list) still surface here; the producer panel shows its own error+Retry. */}
      {loadErr && !isProducer && (
        <div className="text-[12px] text-[var(--aws-error)]">{loadErr}</div>
      )}

      {/* Only while the job card is still running: a completed / closed /
          cancelled card has nothing to offer and nothing to ask for either —
          telling its operator to go print three boxes is work nobody can do. */}
      {isProducer && hasBoxes && detail.status === "in_progress" ? (
        boxing.ready ? (
          // Ready — offer the last step.
          <div className="rounded-md border border-[#bfe3c8] bg-[#eaf6ed] p-3 text-[13px] text-[var(--text-primary)]">
            <div className="font-semibold">All boxes are printed and nothing is left to box.</div>
            {canComplete ? (
              <button
                type="button"
                className={`${btnCls} mt-2`}
                disabled={completing}
                onClick={() => void completeJobCard()}
              >
                {completing ? "Completing…" : "Mark job card completed"}
              </button>
            ) : (
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                Someone with permission can now mark this job card completed.
              </p>
            )}
          </div>
        ) : (
          // Not ready — one line saying the single next thing to do, not a list.
          <p className="text-[12px] text-[var(--text-muted)]">{boxing.reason}</p>
        )
      ) : null}

      {/* Outside the banner on purpose: a successful completion flips the JC to
          'completed', which takes the banner away — and with it the confirmation
          that anything happened. A refusal stays put for the same reason. */}
      {isProducer && completeMsg ? (
        <p className={`text-[12px] ${completeMsg.kind === "ok" ? "text-[var(--text-success)]" : "text-[var(--aws-error)]"}`}>
          {completeMsg.msg}
        </p>
      ) : null}

      {isProducer && (
        <Panel title="Boxes by batch">
          {/* Fetch UX mirrors the Material-In box loader: error → message + Retry;
              first load → "Loading boxes…"; otherwise the batch sections. A reload
              (after a save) keeps the content since boxes are already present. */}
          {loadErr ? (
            <p className="text-[12px] text-[var(--aws-error)]">
              {loadErr}{" "}
              <button type="button" onClick={() => void loadBoxes()} className="underline">Retry</button>
            </p>
          ) : loading && boxes.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)] italic">Loading boxes…</p>
          ) : (
            <>
              <div className="text-[12px] text-[var(--text-muted)] font-semibold mb-2">
                {boxes.length} box(es) · Σ {boxes.reduce((s, b) => s + Number(b.net_weight), 0).toFixed(3)} kg
              </div>
              {/* One expandable section per accounting batch. Each is editable (Update),
                  appendable (+ Add Boxes), and printable (per-box / all / range) with
                  pagination; a blank batch shows an add-boxes prompt. Print QR from the
                  Accounting tab expands+opens that batch's add panel. */}
              {/* Reloads BOTH boxes and batches: a print is what closes the last
                  gap, and the banner above reads the batch rows as well as the
                  boxes, so reloading only the boxes would hide it until the
                  operator switched tabs and came back. */}
              <SfgProducedBoxes jcId={jcId} outputs={boxOutputs} boxes={boxes} batches={batches} labelContext={labelContext} changedKeys={changedKeys} onReload={() => { void loadBoxes(); void loadBatches(); }} focusBatchId={focusBatchId} onFocusConsumed={onFocusConsumed} />
            </>
          )}
        </Panel>
      )}

      {isConsumer && (
        <Panel title="Scan SFG boxes in">
          <p className="text-[12px] text-[var(--text-secondary)] mb-3">
            Scan or enter the box QR ids arriving from the previous stage. A box is rejected if its
            SFG or source job card doesn&apos;t match, or it was already received.
          </p>
          <textarea
            className={`${inputCls} w-full h-20`}
            placeholder="Box ids — space, comma or newline separated"
            value={scanText}
            onChange={(e) => setScanText(e.target.value)}
          />
          {scanErr && <div className="text-[12px] text-[var(--aws-error)] mt-1">{scanErr}</div>}
          {/* Scan submit hidden when the role lacks material_scan/scan. */}
          {canScan ? (
            <button type="button" className={`${btnCls} mt-2`} disabled={scanning} onClick={() => void scanBoxes()}>
              {scanning ? "Scanning…" : "Scan boxes"}
            </button>
          ) : null}
          {scanResult && (
            <div className="mt-3 text-[12px] space-y-1">
              <div className="text-[var(--text-primary)] font-semibold">
                {scanResult.boxes_accepted} accepted · {scanResult.boxes_rejected} rejected ·{" "}
                {scanResult.total_received_kg.toFixed(3)} kg in
              </div>
              {scanResult.accepted_boxes.map((a) => (
                <div key={a.box_id} className="text-[var(--text-success)]">
                  ✓ {a.box_id} · {a.sfg_code} · {a.net_weight.toFixed(3)} kg
                </div>
              ))}
              {scanResult.rejected_boxes.map((r, i) => (
                <div key={`${r.box_id}-${i}`} className="text-[var(--aws-error)]">
                  ✗ {r.box_id} — {r.reason}
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

// ── Read-only tabs ────────────────────────────────────────────────────────

function Panel({ children, title, action }: { children: React.ReactNode; title?: string; action?: React.ReactNode }) {
  // Padding scales with viewport so mobile doesn't waste ~40 % of width
  // on chrome; overflow-x-clip is the no-horizontal-scroll guarantee
  // — any rogue inner grid that overflows gets clipped instead of
  // forcing the page to scroll sideways.
  //
  // clip, not hidden: `overflow-x: hidden` makes the panel a scroll container
  // (overflow-y resolves to auto), which silently kills `position: sticky`
  // headers and pinned first columns inside it. `clip` clips exactly the same
  // way without creating that scroll container.
  return (
    <div className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] p-3 sm:p-4 lg:p-5 mb-4 overflow-x-clip">
      {title || action ? (
        <div className="flex items-center justify-between mb-3 gap-2">
          {/* Wrap the title below md rather than clip it — a panel title like
              "Create-WIP operation: Roast & Flavour/Salt" is the one thing the
              card exists to state. md+ keeps the single-line ellipsis, with a
              title attribute so the text stays recoverable either way. */}
          {title ? <h3 className="min-w-0 text-[12px] uppercase tracking-wide font-semibold text-[var(--text-secondary)] break-words md:truncate" title={title}>{title}</h3> : <span />}
          {action ?? null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

function KV({ label, value, mono, title }: { label: React.ReactNode; value: React.ReactNode; mono?: boolean; title?: string }) {
  // label accepts ReactNode so callers can render multi-line labels
  // (e.g. "Process Loss" with a smaller "incl. wastage" subline) without
  // truncating critical context.
  //
  // The value wraps below md and keeps the single-line ellipsis from md up:
  // a KV cell is ~143 px on a 360 px phone, which clipped operator data
  // ("Step 3 · Roasting and Flavouring", a joined team list) at about 21
  // characters. `title` carries the full text whenever it is a plain string,
  // so a truncated value is always recoverable — the same guarantee
  // HeaderMeta already gives in the page header.
  const hint = title ?? (typeof value === "string" ? value : undefined);
  return (
    <div className="min-w-0">
      <div className="uppercase tracking-wide font-semibold text-[var(--text-muted)] text-[10px]">{label}</div>
      <div className={`text-[13px] text-[var(--text-primary)] break-words md:truncate ${mono ? "font-mono" : ""}`} title={hint}>{value}</div>
    </div>
  );
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return <p className="text-[12px] text-[var(--text-muted)] italic">{children}</p>;
}

// Create-WIP operation checklist (Slice 2). Shown only on a Create-WIP stage
// (stage_bucket === 'Create WIP'); hidden on inline (Sorting) and terminal
// (Final FG / Packaging) stages. Lists the practical operation for this stage
// and the raw process step(s) that fold into it (combine-aware via the chain),
// for the operator to confirm. Each tick is saved on the card with who ticked
// it (PUT /wip-checklist, migration 150); it used to be lost on reload.
function CreateWipChecklist({ detail, chain }: { detail: JobCardDetail; chain: ChainStep[] }) {
  const saved = useMemo(() => tickedFrom(detail.wip_checklist), [detail.wip_checklist]);
  // Local edits over what the server holds, until the next reload of the card.
  const [local, setLocal] = useState<Record<number, Tick | null>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const canTick = useHasPermission("production", "job_cards", "overview", "start");
  const closedCard = detail.status === "closed" || detail.status === "cancelled";
  const tickOf = (id: number): Tick | undefined => (id in local ? local[id] ?? undefined : saved[id]);

  async function toggle(id: number, on: boolean) {
    setSaveError(null);
    setSavingId(id);
    const before = id in local ? local[id] : undefined;
    setLocal((p) => ({ ...p, [id]: on ? { by: null, at: null } : null }));
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/wip-checklist`, {
        method: "PUT",
        body: JSON.stringify({ ticked: { [id]: on } }),
      });
      if (!res.ok) throw new Error(await readApiErrorMessage(res, `HTTP ${res.status}`));
      const data = (await res.json().catch(() => null)) as { wip_checklist?: unknown } | null;
      const now = tickedFrom(data?.wip_checklist);
      setLocal((p) => ({ ...p, [id]: now[id] ?? null }));
    } catch (e) {
      setLocal((p) => {
        const next = { ...p };
        if (before === undefined) delete next[id]; else next[id] = before;
        return next;
      });
      setSaveError(friendlyApiError(e));
    } finally {
      setSavingId(null);
    }
  }

  // Gate on the SERVER's truth first: this JC must be a genuine WIP/SFG producer
  // (output_kind), mirroring the Boxes producer test. This avoids a false
  // positive for the real "X (Bulk Packaging" tokens, which the client classifier
  // reads as a transform but the backend treats as a terminal FG (output_kind='FG').
  const isProducer = ["SFG", "WIP"].includes((detail.output_kind ?? "").toUpperCase());

  const { myClass, items } = useMemo(() => {
    const names = chain.map((c) => c.process_name);
    const classes = classifySteps(names);
    const idx = chain.findIndex((c) => c.job_card_id === detail.job_card_id);
    const mc = idx >= 0 ? classes[idx] : classifyProcess(detail.process_name);
    // Raw chain steps that fold into THIS practical operation (e.g. Roasting +
    // Flavouring → "Roast & Flavour/Salt"); fall back to this JC's own step.
    // Keyed by job_card_id so duplicate process_names don't collide.
    let composed: { id: number; name: string }[] =
      idx >= 0 && mc.practicalOperation
        ? chain
            .filter((c, i) => classes[i].practicalOperation === mc.practicalOperation
                              && classes[i].stageBucket === STAGE_CREATE_WIP && !!c.process_name)
            .map((c) => ({ id: c.job_card_id, name: c.process_name as string }))
        : [];
    if (composed.length === 0 && detail.process_name) {
      composed = [{ id: detail.job_card_id, name: detail.process_name }];
    }
    return { myClass: mc, items: composed };
  }, [chain, detail.job_card_id, detail.process_name]);

  if (!isProducer || myClass.stageBucket !== STAGE_CREATE_WIP) return null;

  return (
    <Panel title={`Create-WIP operation: ${myClass.practicalOperation ?? "—"}`}>
      <p className="text-[12px] text-[var(--text-secondary)] mb-2">
        Confirm the practical operation(s) combined at this stage before recording output.
      </p>
      <div className="space-y-1">
        {items.map((it) => (
          <label key={it.id} className="flex items-start md:items-center gap-2 text-[13px] text-[var(--text-primary)]">
            {/* items-start + mt-0.5 below md: a process name wraps to two or
                three lines on a phone, and a centred box reads as belonging
                to the middle of the text. w-5 h-5 is a real tap target there;
                md+ keeps the browser default size and centring. */}
            <input
              type="checkbox"
              className="shrink-0 w-5 h-5 mt-0.5 md:w-auto md:h-auto md:mt-0"
              checked={!!tickOf(it.id)}
              disabled={!canTick || closedCard || savingId !== null}
              onChange={(e) => void toggle(it.id, e.target.checked)}
            />
            <span className="min-w-0">
              {it.name}
              {tickNote(tickOf(it.id)) ? (
                <span className="ml-2 text-[11px] text-[var(--text-muted)]">{tickNote(tickOf(it.id))}</span>
              ) : null}
            </span>
          </label>
        ))}
      </div>
      {saveError ? <p className="mt-2 text-[12px] text-[var(--aws-error)]">{saveError}</p> : null}
    </Panel>
  );
}

function OverviewTab({ detail, chain, onReload }: { detail: JobCardDetail; chain: ChainStep[]; onReload: () => void }) {
  const sec = detail.section_1_product ?? {};
  const completedSteps = chain.filter((c) => c.status === "completed" || c.status === "closed").length;
  return (
    <>
      <CreateWipChecklist detail={detail} chain={chain} />
      <Panel title="Sales order">
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
          <KV label="SO #" value={sec.so_number || detail.primary_so_number || "—"} />
          <KV label="SO Date" value={sec.so_date || "—"} />
          <KV label="Business unit" value={sec.business_unit || "—"} />
          <KV label="BOM version" value={sec.bom_version != null ? String(sec.bom_version) : "—"} />
        </dl>
      </Panel>
      <Panel title="Stage progress">
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
          <KV label="This step" value={`Step ${detail.step_number ?? "—"} · ${detail.process_name || "—"}`} />
          <KV label="Stage" value={detail.stage || "—"} />
          <KV label="Chain progress" value={`${completedSteps} / ${chain.length} completed`} />
          <KV label="Time on JC" value={detail.total_time_min ? `${detail.total_time_min} min` : "—"} />
        </dl>
      </Panel>
      <TeamPanel detail={detail} onReload={onReload} />
    </>
  );
}

// Mirrors OverviewFragment's Team card + Assign/Edit dialog. The button
// disappears outside the assignable status range (unlocked / assigned /
// material_received / in_progress) and the title flips between
// "Assign Team" and "Edit Team" depending on whether a leader is already
// recorded. POSTs {team_leader, team_members[]} to /job-cards-v2/{id}/assign.
function TeamPanel({ detail, onReload }: { detail: JobCardDetail; onReload: () => void }) {
  const status = detail.status ?? "";
  const canAssign =
    status === "unlocked" || status === "assigned" ||
    status === "material_received" || status === "in_progress";
  // Fine-grained permission gate (UX only; server still enforces).
  const canAssignPerm = useHasPermission("production", "job_cards", "overview", "assign");
  const hasTeam = !!(detail.assigned_to_team_leader && detail.assigned_to_team_leader.trim());
  const buttonLabel = hasTeam ? "Edit Team" : "Assign Team";

  const [open, setOpen] = useState(false);
  const [leader, setLeader] = useState(detail.assigned_to_team_leader ?? "");
  const [members, setMembers] = useState<string[]>(detail.team_members ?? []);
  const [pending, setPending] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  // Re-sync local state when the detail reloads (e.g. after a successful
  // POST /assign refetches the JC). Deferred past the synchronous effect
  // body — the react-hooks/set-state-in-effect rule (correctly) flags an
  // immediate setState as a cascading render.
  useEffect(() => {
    queueMicrotask(() => {
      setLeader(detail.assigned_to_team_leader ?? "");
      setMembers(detail.team_members ?? []);
    });
  }, [detail.assigned_to_team_leader, detail.team_members]);

  function addPending() {
    // Mirror the Android chip input: a comma-separated paste like
    // "asha, bilal, charu" turns into three chips, not one giant chip.
    const parts = pending.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) setMembers((m) => [...m, ...parts]);
    setPending("");
  }

  function removeMember(idx: number) {
    setMembers((m) => m.filter((_, i) => i !== idx));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const trimmedLeader = leader.trim();
    if (!trimmedLeader) {
      setFeedback({ kind: "err", msg: "Team leader is required." });
      return;
    }
    // Drain any pending name the operator typed but didn't press
    // Enter / comma on — Android does the same to avoid silently dropping it.
    const trailing = pending.trim();
    const finalMembers = trailing ? [...members, trailing] : members;

    setSubmitting(true);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/assign`, {
        method: "PUT",
        body: JSON.stringify({
          team_leader: trimmedLeader,
          team_members: finalMembers.length > 0 ? finalMembers : null,
        }),
      });
      if (!res.ok) {
        let txt: string;
        try { txt = await res.text(); } catch { txt = `HTTP ${res.status}`; }
        throw new Error(txt || `HTTP ${res.status}`);
      }
      setFeedback({ kind: "ok", msg: hasTeam ? "Team updated." : "Team assigned." });
      setOpen(false);
      setPending("");
      onReload();
    } catch (err) {
      setFeedback({ kind: "err", msg: friendlyApiError(err) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Panel
      title="Team"
      action={
        canAssign && canAssignPerm ? (
          <button
            type="button"
            onClick={() => { setOpen((v) => !v); setFeedback(null); }}
            // 36 px on a phone — 28 px is under the 32 px tap target
            // _ActionButton documents. md and up is unchanged.
            className="h-7 max-md:h-9 max-md:shrink-0 px-3 rounded-[2px] text-[12px] font-semibold border bg-[var(--aws-orange)] border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white"
          >
            {open ? "Cancel" : buttonLabel}
          </button>
        ) : null
      }
    >
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 mb-3">
        <KV label="Team leader" value={detail.assigned_to_team_leader || "—"} />
        {/* The member list is the one unbounded value in this grid, so below
            md it takes the whole row and wraps; md+ keeps its single column. */}
        <div className="col-span-2 sm:col-span-4 md:col-span-1 min-w-0">
          <KV
            label="Team members"
            value={detail.team_members && detail.team_members.length > 0 ? detail.team_members.join(", ") : "—"}
          />
        </div>
        <KV label="Started" value={fmtDateTime(detail.start_time)} />
        <KV label="Ended" value={fmtDateTime(detail.end_time)} />
      </dl>

      {open ? (
        <form onSubmit={onSubmit} className="border-t border-[var(--aws-border)] pt-3 mt-2">
          <h4 className="text-[13px] font-semibold text-[var(--text-primary)] mb-3">
            {hasTeam ? "Edit Team" : "Assign Team"}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <FormText label="Team leader" value={leader} onChange={setLeader} disabled={submitting} placeholder="Leader's full name" />
            <div>
              <FormLabel>Add team member</FormLabel>
              <div className="flex gap-2">
                <input
                  type="text"
                  className={inputCls}
                  value={pending}
                  onChange={(e) => setPending(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addPending();
                    }
                  }}
                  disabled={submitting}
                  placeholder="Name, then Enter or comma"
                />
                <button
                  type="button"
                  onClick={addPending}
                  disabled={submitting || !pending.trim()}
                  className="h-8 px-3 text-[12px] font-semibold rounded-[2px] border border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-navy)] disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            </div>
          </div>
          {members.length > 0 ? (
            <div className="flex flex-wrap gap-2 mb-3">
              {members.map((m, i) => (
                <span key={i} className="inline-flex items-center gap-1 max-w-full break-words bg-[#eaf3ff] border border-[#bbd9f3] text-[#9a393e] text-[12px] rounded-full px-2 py-0.5">
                  {m}
                  {/* The × is a bare glyph with no box — about 11 px square,
                      so a name fat-fingered into the list cannot be removed on
                      a phone at all. Below md it gets a 24 px round box; md and
                      up keeps the bare glyph it has today. */}
                  <button
                    type="button"
                    onClick={() => removeMember(i)}
                    disabled={submitting}
                    className="ml-1 leading-none hover:text-[var(--aws-error)] max-md:-mr-1 max-md:shrink-0 max-md:inline-flex max-md:items-center max-md:justify-center max-md:w-6 max-md:h-6 max-md:rounded-full"
                    aria-label={`Remove ${m}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-[var(--text-muted)] italic mb-3">No members added yet.</p>
          )}
          <FormFooter feedback={feedback} submitting={submitting} submitLabel={hasTeam ? "Save Changes" : "Assign"} />
        </form>
      ) : null}
    </Panel>
  );
}

// Materials + Shifts tabs intentionally absent — Android has no equivalents.
// RM/PM info lives inside Accounting (BOM articles); the shift timer lives
// in the header time strip / overflow actions.

// ── Remarks tab — list + add ──────────────────────────────────────────────
//
// Mirrors RemarksFragment on Android: shows every annexure_e remark and lets
// the operator append a new one. v2 backend takes { remark_type, content,
// recorded_by? } on POST /remarks. remark_type is one of:
//   observation / deviation / corrective_action
// (Same enum as the Android RemarkRequest model — server-enforced.)

const REMARK_TYPES: { value: string; label: string }[] = [
  { value: "observation",        label: "Observation" },
  { value: "deviation",          label: "Deviation" },
  { value: "corrective_action", label: "Corrective action" },
];

function RemarksTab({ detail, onReload }: { detail: JobCardDetail; onReload: () => void }) {
  const rows = detail.annexure_e_remarks ?? [];
  const [remarkType, setRemarkType] = useState<string>("observation");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  // C3: lock gate. /remarks 409s when JC is locked — disable inputs + submit.
  // R10 — also gated by lifecycle: no remarks until START is clicked.
  const lock = useLockState(detail);
  const lifecycleLocked = isLifecycleLocked(detail.status);
  const inputsDisabled = submitting || lock.isLocked || lifecycleLocked;
  // Fine-grained permission gate (UX only; server still enforces).
  const canAddRemark = useHasPermission("production", "job_cards", "remark", "create");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!content.trim()) {
      setFeedback({ kind: "err", msg: "Remark content is required." });
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/remarks`, {
        method: "POST",
        body: JSON.stringify({ remark_type: remarkType, content: content.trim() }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setFeedback({ kind: "ok", msg: "Remark added." });
      setContent("");
      onReload();
    } catch (e2) {
      setFeedback({ kind: "err", msg: e2 instanceof Error ? e2.message : "Failed to add remark." });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Panel title={`Remarks · ${rows.length}`}>
        {rows.length === 0 ? (
          <EmptyHint>No remarks recorded yet.</EmptyHint>
        ) : (
          <RowTable
            label="Remarks on this job card"
            rows={rows}
            columns={[
              { key: "recorded_at",  label: "When", render: (v) => fmtDateTime(String(v ?? "")), hideBelow: "sm" },
              { key: "remark_type",  label: "Type", render: (v) => String(v ?? "").replace(/_/g, " "), hideBelow: "sm" },
              { key: "content",      label: "Content" },
              { key: "recorded_by",  label: "By", hideBelow: "md" },
            ]}
          />
        )}
      </Panel>
      {/* Add-remark form hidden entirely when the role lacks remark/create. */}
      {canAddRemark ? (
      <Panel title="Add remark">
        <LockBanner
          isLocked={lock.isLocked}
          lockedReason={lock.lockedReason}
          status={lock.status}
          jcId={detail.job_card_id}
          // C3-H1 — clicking the banner CTA runs the same prompts +
          // PUT /force-unlock the page-header OverflowMenu uses.
          onForceUnlockClick={() => void runForceUnlockJc(
            detail.job_card_id,
            onReload,
          )}
          onRequestUnlockClick={() => void runRequestOfHead(detail.job_card_id, "force_unlock", onReload)}
        />
        <form onSubmit={onSubmit}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <FormSelect label="Type" value={remarkType} onChange={setRemarkType} disabled={inputsDisabled} options={REMARK_TYPES} />
          </div>
          <FormText label="Content" value={content} onChange={setContent} disabled={inputsDisabled} multiline />
          {/* C3-MED-6 — disable Save when lock OR submit is in flight. */}
          <FormFooter feedback={feedback} submitting={submitting} submitLabel="Add remark" disabled={inputsDisabled} />
        </form>
      </Panel>
      ) : null}
    </>
  );
}

// Per the 2026-05 ops decision (see SignoffsFragment docstring), only the
// Production Head sign-off gates JC close. Floor In-Charge and QC Inspector
// roles still exist server-side but neither is collected here. The Sign
// button is gated by JC status: disabled until "completed", hidden once
// already signed.
const SIGNOFF_ROLE = "production_head";

function SignOffsTab({ detail, onReload }: { detail: JobCardDetail; onReload: () => void }) {
  const rows = detail.sign_offs ?? [];
  // W3-MED-4 — sort the production-head candidates by signed_at DESC,
  // secondary by sign_off_id, before picking the head row. Same rationale
  // as qcSignOff in QualityTab: a re-signed JC otherwise surfaced the OLD
  // signature.
  const headCandidates = rows.filter((r) => {
    const role = String(r["role"] ?? "");
    // Match the canonical role first, then the legacy slot names that some
    // older JCs were signed under (production_manager / warehouse_incharge),
    // mirroring Section6Signoffs.getProductionHead on Android.
    return role === SIGNOFF_ROLE || role === "production_manager" || role === "warehouse_incharge";
  });
  const headSorted = [...headCandidates].sort((a, b) => {
    const at = String(a["signed_at"] ?? "");
    const bt = String(b["signed_at"] ?? "");
    if (at !== bt) return at < bt ? 1 : -1;
    const aid = Number(a["sign_off_id"] ?? 0);
    const bid = Number(b["sign_off_id"] ?? 0);
    return bid - aid;
  });
  const headEntry = headSorted[0];
  const signedBy = headEntry ? String(headEntry["signed_by"] ?? "") : "";
  const signedAt = headEntry ? String(headEntry["signed_at"] ?? "") : "";
  const isSigned = !!signedBy.trim();
  const status = detail.status ?? "";
  const canSign = status === "completed";
  // C1 (Wave 4) — useMe() so the cached name re-renders when /me refreshes
  // (admin renamed the operator, etc.). The server records the logged-in
  // user; it used to take a typed name, so anyone's name could be signed.
  const me = useMe();
  // Only the production head signs (2026-12-17): holding the production_head
  // role, among any of the user's roles. Being an admin or a floor manager is
  // not enough; the server refuses them too (holds_role_strictly).
  const maySignOffs = useHasPermission("production", "job_cards", "sign_offs", "create");
  const canSignOff = maySignOffs && isProductionHead(me);
  const myName = me?.full_name?.trim() || "you";

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  async function promptAndSign() {
    if (!window.confirm(`Sign off as Production Head as ${myName}?`)) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/sign-off`, {
        method: "POST",
        body: JSON.stringify({ role: SIGNOFF_ROLE }),
      });
      if (!res.ok) {
        let txt: string;
        try { txt = await res.text(); } catch { txt = `HTTP ${res.status}`; }
        throw new Error(txt || `HTTP ${res.status}`);
      }
      setFeedback({ kind: "ok", msg: "Signed." });
      onReload();
    } catch (err) {
      setFeedback({ kind: "err", msg: friendlyApiError(err) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Panel title="Production Head">
        <div
          className={[
            "rounded-md border p-4",
            isSigned ? "bg-[#eaf6ed] border-[#b6dbb1]" : "bg-[var(--surface-subtle)] border-[var(--aws-border)]",
          ].join(" ")}
        >
          {/* items-start below md: the text block wraps to two or three lines
              on a phone and a vertically centred button beside it reads as
              misaligned. md+ keeps today's centring. */}
          <div className="flex items-start md:items-center justify-between gap-3">
            <div className="min-w-0">
              {isSigned ? (
                <>
                  <div className="text-[14px] font-semibold text-[var(--text-success)]">{signedBy}</div>
                  {signedAt ? (
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">Signed {fmtDateTime(signedAt)}</div>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="text-[14px] font-semibold text-[var(--text-secondary)]">Pending sign-off</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {canSign
                      ? (canSignOff
                          ? "Production has been completed — ready to sign."
                          : "Production has been completed — waiting for the production head to sign.")
                      : "Production must be completed before sign-off."}
                  </div>
                </>
              )}
            </div>
            {!isSigned && canSignOff ? (
              // C10 (Wave 4) — Sign-off via ActionButton. canSign already
              // encodes status === "completed"; we keep that as the
              // disabled gate so the button stays visible (but inert) when
              // production hasn't completed yet. Hidden entirely when the
              // role lacks sign_offs/create.
              <ActionButton
                busy={submitting}
                busyLabel="Signing…"
                disabled={!canSign}
                onClick={promptAndSign}
                // ActionButton is whitespace-nowrap, so it cannot shrink
                // below its label; shrink-0 makes that explicit and keeps
                // the wrapping text block (min-w-0) the part that gives.
                className="shrink-0"
              >
                Sign
              </ActionButton>
            ) : null}
          </div>
        </div>
        {feedback ? (
          <p className={["mt-3 text-[12px]", feedback.kind === "ok" ? "text-[var(--text-success)]" : "text-[var(--aws-error)]"].join(" ")}>
            {feedback.msg}
          </p>
        ) : null}
      </Panel>

      {rows.length > 0 ? (
        <Panel title={`All sign-offs · ${rows.length}`}>
          <RowTable
            label="All sign-offs on this job card"
            titleKey="signed_by"
            rows={rows}
            columns={[
              { key: "role",      label: "Role" },
              { key: "signed_by", label: "Signed by" },
              { key: "signed_at", label: "Signed at", render: (v) => fmtDateTime(String(v ?? "")), hideBelow: "sm" },
              { key: "notes",     label: "Notes", hideBelow: "md" },
            ]}
          />
        </Panel>
      ) : null}
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
//  ACCOUNTING TAB — mirrors OutputAccountingFragment exactly.
//
//  Single Save Output POST → /job-cards-v2/{id}/outputs with body shape from
//  OutputV2Request.java:
//    fg_actual_kg, fg_actual_units, fg_expected_kg, fg_expected_units,
//    rm_consumed[], pm_consumed[], process_loss_kg, byproducts[],
//    balance_materials[]
//
//  Layout:
//    Card 1 (FG Output) — expected (RO), RM issued (RO), actual (units/kg),
//                         consumption (one input per RM+PM BOM line),
//                         rejection rows (dynamic, "+ Add another"),
//                         process loss + computed loss %, extra-giveaway
//                         (final stage only).
//    Card 2 (Balance Material) — one row per BOM article, defaults to 0.
//    Card 3 (Accounting Summary) — read-only reconciliation.
// ═════════════════════════════════════════════════════════════════════════════

function AccountingTab({ detail, onReload, onJumpToBoxes }: { detail: JobCardDetail; onReload: () => void; onJumpToBoxes: (batchId: number) => void }) {
  // A packing card names its article where its SFG's name would show
  // (lib/job-card-packing-name). Display only: lookups keep the SFG code.
  const packingName = useMemo(() => packingDisplayName(detail), [detail]);
  // Producer stages (SFG/WIP) are the ones whose batches have printable boxes,
  // so the per-batch "Print QR" jump only shows there.
  const isProducerStage = ["SFG", "WIP"].includes((detail.output_kind ?? "").toUpperCase());
  // C3: lock gate. When isLocked, every operational input + the SAVE OUTPUT
  // button below take `disabled = submitting || lock.isLocked`. The save
  // path remains untouched — if a stale form is somehow submitted, the
  // server still 409s and we surface the message via the existing feedback
  // pipeline.
  const lock = useLockState(detail);

  // Fine-grained permission gates (UX only; server still enforces + scopes).
  //   accounting/edit → the Output & Accounting form (folded into inputsDisabled)
  //   overview/start  → Open Batch ; overview/complete → Close Batch
  //   overview/close  → Cancel batch (the cancel route's own gate)
  const canEditAccounting = useHasPermission("production", "job_cards", "accounting", "edit");
  const canStartBatch = useHasPermission("production", "job_cards", "overview", "start");
  const canCompleteBatch = useHasPermission("production", "job_cards", "overview", "complete");
  const canCancelBatch = useHasPermission("production", "job_cards", "overview", "close");

  // ── Stage 3: per-batch form binding ─────────────────────────────────
  // Fetches all batches for this JC so the BatchSelector dropdown can
  // populate (and so we can resolve the default selected batch when the
  // operator lands).  When the user picks a different batch, the
  // *FromServer memos below re-filter and the resync effect repopulates
  // every input — the form becomes a view onto that batch's persisted
  // accounting state.
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  // R10 — fetch helper extracted so user-initiated batch actions
  // (doOpenBatch, the output save's completion step) can refetch
  // deterministically
  // without depending on the 60s auto-poll's re-render cascade. The
  // previous [detail] dependency caused every auto-poll to refetch
  // batches → new array reference → perBatchSummaries recompute →
  // collapsibles flash + auto-pick effect re-evaluate → silent
  // selectedBatchId switches. Deps below stay on the JC id so a
  // navigation between JCs still loads fresh batches.
  const refetchBatches = useCallback(async (signal?: AbortSignal) => {
    setBatchesLoading(true);
    try {
      const res = await apiFetch(
        `/api/v1/production/job-cards-v2/${detail.job_card_id}/batches`,
        signal ? { signal } : undefined,
      );
      if (!res.ok) return;
      const j = (await res.json()) as { batches?: BatchRow[] };
      if (signal?.aborted) return;
      setBatches(Array.isArray(j.batches) ? j.batches : []);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      // Defensive: a 5xx (e.g. migration 038 missing) shouldn't break
      // the page.  The selector just shows an empty list and the
      // save path falls back to server-side default resolution.
    } finally {
      if (!signal?.aborted) setBatchesLoading(false);
    }
  }, [detail.job_card_id]);
  useEffect(() => {
    const ctrl = new AbortController();
    void refetchBatches(ctrl.signal);
    return () => ctrl.abort();
    // Re-fetch when the JC id changes (navigation between JCs) OR when status
    // changes. The status dep is load-bearing: START flips assigned→in_progress
    // and auto-opens a batch server-side; without re-fetching batches here the
    // Output form stays noBatchPicked/read-only until a navigation. A same-value
    // status on the 60s auto-poll is a no-op (React compares the primitive), so
    // this doesn't reintroduce the poll-cascade the id-only dep avoided.
  }, [detail.job_card_id, detail.status, refetchBatches]);

  // ── Scanned RM, shown beside each BOM line ─────────────────────────────────
  // Read-only. The Raw Material tab scans boxes; Accounting never saw those
  // figures, so an operator retyped a quantity they had already scanned with no
  // way to check it. This surfaces the scanned total next to the Qty input.
  //
  // Per JOB CARD, not per batch: jc_box_scan.batch_id is the batch that PRODUCED
  // an SFG box upstream, and is null for PO boxes and manual entries, so scoping
  // it to the selected accounting batch would be wrong and would blank every
  // PO-sourced raw material. See lib/scanRollup for the full note.
  //
  // GET /box-scans is gated on production/job_cards/material_scan:scan, which an
  // accounting-only user may not hold. A 403 is expected, not an error: the
  // column just degrades to a dash.
  //
  // Re-runnable, and it has to be: since the scanned figure is now the baseline
  // each line's variance is read against, a stale one doesn't just look old — it
  // reports the wrong variance. Called again after a save / reload below.
  const [scanIssues, setScanIssues] = useState<ArticleIssue[]>([]);
  const [scansDenied, setScansDenied] = useState(false);
  const refetchScans = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await apiFetch(
        `/api/v1/production/job-cards-v2/${detail.job_card_id}/box-scans`,
        { signal },
      );
      if (signal?.aborted) return;
      if (res.status === 403) { setScansDenied(true); setScanIssues([]); return; }
      if (!res.ok) return;
      const j = (await res.json()) as { scans?: { article: string | null; net_weight: number | null }[] };
      if (signal?.aborted) return;
      setScansDenied(false);
      setScanIssues(rollupByArticle(Array.isArray(j.scans) ? j.scans : []));
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      // Non-fatal by design — the scanned column is a reference figure, and
      // losing it must never take the Accounting tab down with it.
    }
  }, [detail.job_card_id]);
  useEffect(() => {
    const ctrl = new AbortController();
    // Deferred past the synchronous effect body (react-hooks/set-state-in-effect),
    // the same queueMicrotask idiom the boxes tab uses. The controller still
    // covers it: an unmount aborts before the fetch is even issued.
    queueMicrotask(() => { void refetchScans(ctrl.signal); });
    return () => ctrl.abort();
  }, [refetchScans]);

  // ── The batch's boxes, for FG kg ───────────────────────────────────────────
  // FG kg comes from the boxes once a batch has any (lib/job-card-calculated):
  // every box was weighed on Boxes printing, and typing their total again here
  // was the same number twice. Producer stages only — nothing else boxes. Same
  // rollup Boxes printing reads (cancelled boxes left out by the server).
  const [boxRollup, setBoxRollup] = useState<BatchBoxes[]>([]);
  const refetchBoxes = useCallback(async (signal?: AbortSignal) => {
    if (!isProducerStage) return;
    try {
      const res = await apiFetch(
        `/api/v1/production/job-cards-v2/${detail.job_card_id}/wip-boxes`,
        { signal },
      );
      if (signal?.aborted || !res.ok) return;
      const j = (await res.json()) as { boxes?: SfgBoxRow[]; by_batch?: BoxingBatch[] };
      if (signal?.aborted) return;
      setBoxRollup(Array.isArray(j.by_batch) ? j.by_batch : rollupBoxesByBatch(j.boxes ?? []));
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      // Non-fatal: without the boxes FG kg is simply typed, as before.
    }
  }, [detail.job_card_id, isProducerStage]);
  useEffect(() => {
    const ctrl = new AbortController();
    queueMicrotask(() => { void refetchBoxes(ctrl.signal); });
    return () => ctrl.abort();
  }, [refetchBoxes]);

  // The page reload plus the scanned figures and the boxes, which come from
  // their own endpoints: a plain onReload() refreshes the JC detail and leaves
  // every variance chip comparing against the totals from before the save.
  const reloadAll = useCallback(() => {
    void refetchScans();
    void refetchBoxes();
    onReload();
  }, [refetchScans, refetchBoxes, onReload]);

  // batch_ids that actually carry recorded data (output / consumption /
  // byproduct / balance rows). Used to bias the initial batch auto-select
  // toward a batch the operator worked, instead of an empty phantom-open
  // batch. Without this, a JC with several stray open batches plus a
  // closed batch that holds the real data lands on an empty open batch —
  // matchesBatch() then filters every section out and the whole form
  // reads blank even though the data persisted (observed on prod JCs
  // with 3 phantom-open phases + 1 closed-with-data).
  const batchIdsWithData = useMemo(() => {
    const s = new Set<number>();
    const scan = (rows: unknown) => {
      if (!Array.isArray(rows)) return;
      for (const r of rows) {
        const bid = (r as { batch_id?: number | null }).batch_id;
        if (bid != null) s.add(Number(bid));
      }
    };
    scan(detail.outputs);
    scan(detail.consumption_lines);
    scan(detail.byproducts);
    scan(detail.balance_materials);
    return s;
  }, [detail.outputs, detail.consumption_lines, detail.byproducts, detail.balance_materials]);
  // batch_ids with a saved output row: Cancel batch isn't offered on them (the
  // server cancels only an empty batch).
  const outputBatchIds = useMemo(() => {
    const s = new Set<number>();
    for (const o of detail.outputs ?? []) {
      const bid = (o as { batch_id?: number | null }).batch_id;
      if (bid != null) s.add(Number(bid));
    }
    return s;
  }, [detail.outputs]);

  // Selected batch — drives form hydration + the POST body's batch_id.
  // Default (first load) prefers a batch that HAS data over an empty open
  // one; only a fresh JC with no data anywhere falls through to the
  // highest open batch. null means "legacy / pre-batch" (form hydrates
  // from rows with batch_id IS NULL).
  const [selectedBatchId, setSelectedBatchId] = useState<number | null>(null);
  useEffect(() => {
    // Reset on detail reload so navigating between JCs doesn't carry
    // a stale selection across.  When batches arrive, pick the best
    // default and surface it.
    //
    // R10 — multi-open support: with concurrent open batches per JC
    // (one per production line / shift), opening a NEW batch must NOT
    // yank the operator off the one they were already typing into. So
    // auto-pick only fires when:
    //   1. selectedBatchId is null (initial load), OR
    //   2. the previously-selected batch is no longer in the list
    //      (was cancelled or removed).
    // Otherwise we keep the existing selection — the operator switches
    // batches manually via the dropdown when they're ready.
    if (batches.length === 0) {
      setSelectedBatchId(null);
      return;
    }
    if (selectedBatchId != null
        && batches.some((b) => b.batch_id === selectedBatchId)) {
      return;
    }
    const sorted = [...batches].sort((a, b) => b.batch_number - a.batch_number);
    // Priority, highest batch_number first within each tier:
    //   1. an OPEN batch that has data — resume active work.
    //   2. ANY batch that has data — surfaces a closed batch the operator
    //      already filled instead of blanking on an empty open one.
    //   3. the highest OPEN batch — fresh JC: operator opened an empty
    //      batch to type into (no data anywhere yet).
    //   4. the highest batch — last-resort fallback.
    const openWithData = sorted.find((b) => b.status === "open" && batchIdsWithData.has(b.batch_id));
    const anyWithData  = sorted.find((b) => batchIdsWithData.has(b.batch_id));
    const open         = sorted.find((b) => b.status === "open");
    const fallback     = sorted[0];
    setSelectedBatchId((openWithData ?? anyWithData ?? open ?? fallback).batch_id);
  }, [batches, selectedBatchId, batchIdsWithData]);

  const selectedBatch = useMemo(
    () => batches.find((b) => b.batch_id === selectedBatchId) ?? null,
    [batches, selectedBatchId],
  );
  // Stage 3: form is read-only when no batch picked, or the picked
  // batch is closed/cancelled.  Operator opens a fresh batch to record.
  const batchIsOpen = selectedBatch?.status === "open";

  // Edit-log red markers: a figure whose accounting field ever changed shows a
  // red tint. Backend logs the field as `accounting:{batch_id}.{col}` (per-batch)
  // or `accounting.{col}` (legacy JC-level), so check both for the picked batch.
  const changedKeys = useJcEditLog(detail.job_card_id, detail);
  const acctRed = (col: string): boolean =>
    changedKeys.has(`accounting:${selectedBatchId}.${col}`) ||
    changedKeys.has(`accounting.${col}`);
  // A material's consumed qty was edited (per the JC edit log) → red input. Backend
  // keys it 'consumption:<batch>:<material>.actual_consumed_qty' (or no-batch form).
  const consRed = (material: string): boolean =>
    changedKeys.has(`consumption:${selectedBatchId}:${material}.actual_consumed_qty`) ||
    changedKeys.has(`consumption:${material}.actual_consumed_qty`);

  // ── Stage 3 final: across-batches rollup ────────────────────────
  // Sums the per-batch summary columns from every batch row.  Read-
  // only display strip rendered inside the Batch Context panel so the
  // operator can see the JC's total throughput at a glance without
  // visiting the legacy BatchBand history table.
  const batchRollup = useMemo(() => {
    const num = (v: number | string | null | undefined): number => {
      if (v == null || v === "") return 0;
      const n = typeof v === "number" ? v : parseFloat(String(v));
      return Number.isFinite(n) ? n : 0;
    };
    let openCount = 0, closedCount = 0, cancelledCount = 0;
    let producedTotal = 0;
    let inputTotal = 0;
    let processLossTotal = 0;
    let egaTotal = 0;
    let controlSampleTotal = 0;
    // R10 — closed-only totals: feed the "remaining FG to produce"
    // hint on the next batch so the operator sees what's still owed,
    // not the JC's original planned figure. In-flight (open) batches
    // are excluded because their qty is still being typed; cancelled
    // batches are excluded because they never produced anything.
    let closedProducedKg = 0;
    let closedProducedUnits = 0;
    for (const b of batches) {
      if (b.status === "open") openCount += 1;
      else if (b.status === "closed") closedCount += 1;
      else cancelledCount += 1;
      producedTotal      += num(b.produced_qty_kg);
      inputTotal         += num(b.input_qty_kg);
      processLossTotal   += num(b.process_loss_kg);
      egaTotal           += num(b.extra_give_away_qty);
      controlSampleTotal += num(b.control_sample_kg);
      if (b.status === "closed") {
        closedProducedKg    += num(b.fg_actual_kg)    || num(b.produced_qty_kg);
        closedProducedUnits += num(b.fg_actual_units);
      }
    }
    return {
      total: batches.length,
      openCount, closedCount, cancelledCount,
      producedTotal, inputTotal, processLossTotal,
      egaTotal, controlSampleTotal,
      closedProducedKg, closedProducedUnits,
    };
  }, [batches]);

  // Batches that actually consumed something. A cancelled one never did, so it
  // doesn't make this a multi-batch job card for the variance baseline below.
  const liveBatchCount = batchRollup.openCount + batchRollup.closedCount;

  // ── R10 — diff-on-save: dirty-section mask ──────────────────────────
  // The Edit Batch flow sends ONLY the sections the operator actually
  // touched, so unrelated fields on the server are never overwritten
  // with stale values. Each section's onChange call site invokes
  // markSectionDirty(section). doSave (in onSubmit further down) reads
  // dirtyMaskRef.current to decide which keys to include in the body.
  // Cleared on successful save AND on selectedBatchId change so
  // switching batches starts with a clean slate.
  //
  // Distinct from the form-level `markDirty()` further down — that
  // guard (formDirty ref) only blocks the auto-poll resync; this mask
  // controls which sections appear in the POST body.
  type DirtySection =
    | "output_qty"
    | "consumption"
    | "byproducts"
    | "balance"
    | "additives"
    | "control_sample"
    // Not a persisted section of its own — the dispatch qty rides along on the
    // completion call. It is tracked so that changing ONLY it still counts as
    // a change worth saving.
    | "dispatch_qty";
  const dirtyMaskRef = useRef<Set<DirtySection>>(new Set());
  const markSectionDirty = useCallback((section: DirtySection) => {
    dirtyMaskRef.current.add(section);
  }, []);

  // ── Catalogue: every RM+PM article on the BOM. Primary source is the
  // backend's bom_lines (surfaced on every stage); fallback is the per-JC
  // indent rows (rm_indents + pm_indents) — same fallback the Java code
  // uses when bom_lines is empty.
  const articles = useMemo(() => computeArticles(detail), [detail]);
  // RM vs PM split for the "Returned to store" inputs: RM returns are kg and
  // feed the mass-balance; PM returns are pcs and get their own per-article
  // accounting, kept out of the kg balance.
  const isPmArticle = (a: BatchSummaryArticle) => (a.item_type || "").toUpperCase() === "PM";
  // The unfiltered rm/pm splits that used to live here are gone: every consumer
  // now takes the stage-filtered visibleRmArticles / visiblePmArticles below.

  // ── Stage-wise material hierarchy (Phase 1) ───────────────────────────────
  // PM belongs to the packing / cartoning family of stages only. On a Sorting
  // or Roasting card the PM inputs were empty fields that invited consumption
  // to be booked against a process stage.
  //
  // These lists are RENDER-ONLY. `articles` above stays UNFILTERED on purpose,
  // and every non-render consumer keeps using it:
  //   • computeBatchSummary keys its RM-vs-PM classification off this list and
  //     falls back to "treat as RM" for an unknown key (see isRmKey, ~line 453)
  //     — filtering it would pull historic PM qty into rmConsumedKg.
  //   • the onSubmit loops iterate `articles` so a PM row already saved against
  //     this card round-trips untouched instead of being silently dropped.
  //   • the Off-Grade article picker stays on the full BOM: rejecting material
  //     that came from an upstream stage is legitimate.
  // Does the process/stage NAME identify this as a packing step?
  const pmByStageName = useMemo(
    () => isPmBearingStage(detail.process_name, detail.stage),
    [detail.process_name, detail.stage],
  );
  const pmBearingStage = useMemo(
    () => isPmStageJc(detail),
    [detail],
  );
  // True when PM is only available because this card is TERMINAL — its process
  // name doesn't say "packing" but it produces FG, so no other card in the
  // chain could record the packaging. Real on live routes such as the
  // single-stage "Sorting + Flavouring" chain (jc 2544737). Surfaced to the
  // operator rather than left silent: seeing PM on a stage called "Sorting"
  // otherwise looks like the stage filter is broken, and the underlying fix is
  // to rename the route step.
  const pmViaTerminalOnly = pmBearingStage && !pmByStageName;

  // Articles this card has ALREADY recorded against (consumption or a store
  // return), across any batch. These are NEVER hidden, whatever the stage rules
  // say: 23 live cards booked PM on Sorting/Roasting before the gate existed,
  // and re-mapping a BOM must not make a past entry vanish while it still
  // round-trips on every save.
  //
  // Indexed under BOTH key forms. computeArticles keys an article `b{id}` when
  // the BOM line has an id and `n{name}` otherwise; a saved row may carry a
  // NULL bom_line_id for a material that DOES have one in the BOM (legacy rows
  // predating migration 024). Keying on one form only would leave such a row
  // hidden while it still round-trips on save — the exact failure this guard
  // exists to prevent.
  const keysWithData = useMemo(() => {
    const keys = new Set<string>();
    const add = (id: number | null | undefined, name: string | null | undefined) => {
      if (id != null) keys.add(`b${id}`);
      if (name) keys.add(`n${name}`);
    };
    for (const r of detail.consumption_lines ?? []) {
      if (num(String(r.actual_consumed_qty ?? 0)) > 0) add(r.bom_line_id, r.material_sku_name);
    }
    for (const b of detail.balance_materials ?? []) {
      if (num(String(b.qty_kg ?? 0)) > 0) add(b.bom_line_id, b.material_name);
    }
    return keys;
  }, [detail.consumption_lines, detail.balance_materials]);

  const hasRecordedData = useCallback(
    (a: BatchSummaryArticle) =>
      (a.bom_line_id != null && keysWithData.has(`b${a.bom_line_id}`))
      || keysWithData.has(`n${a.material_sku_name}`),
    [keysWithData],
  );

  // Whether this card opens on material handed over by an upstream stage.
  // Single source for the carried-in panel, the empty-grid copy and the
  // stage-1 test below, so they can never disagree.
  const hasCarriedIn = (detail.step_number ?? 1) > 1 || detail.prev_job_card_id != null;
  // Stage 1 is the only stage that opens on raw material from the BOM.
  const isFirstStage = !hasCarriedIn;

  // ── The inventory flow, derived — no mapping data to maintain ────────────
  //   stage 1        : RM from the BOM (it opens the chain)
  //   stage 2 … n    : the SFG carried in from the previous stage, automatic —
  //                    the operator enters no RM unless they deliberately pull
  //                    one in, which turns SFG into SFG2
  //   packing family : PM (see pmBearingStage)
  //
  // The SFG/WIP BOM line is the chain seam itself, so it is never stage-gated:
  // computeArticles already drops it on a producing stage, and on a consuming
  // stage it IS the input.
  const isSeamArticle = (a: BatchSummaryArticle) =>
    ["SFG", "WIP"].includes((a.item_type || "").toUpperCase());

  // Materials the operator has explicitly pulled into THIS stage from the BOM.
  // Deliberately client-side and per-visit: once a qty is entered and saved the
  // row is a real consumption line, and hasRecordedData keeps it visible for
  // good. Persisting an empty pick would only add a table to hold "the operator
  // opened a dropdown".
  const [addedArticleKeys, setAddedArticleKeys] = useState<Set<string>>(new Set());
  const articleKey = (a: BatchSummaryArticle) =>
    a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;

  const keepArticle = useCallback(
    (a: BatchSummaryArticle) => {
      if (hasRecordedData(a)) return true;                 // never hide recorded work
      if (addedArticleKeys.has(articleKey(a))) return true; // pulled in on this card
      if (isSeamArticle(a)) return true;                    // the carried SFG line
      if (isPmArticle(a)) return pmBearingStage;            // PM: packing family only
      return isFirstStage;                                  // RM: opens the chain
    },
    [hasRecordedData, addedArticleKeys, pmBearingStage, isFirstStage],
  );

  const visibleArticles = useMemo(
    () => articles.filter(keepArticle),
    [articles, keepArticle],
  );
  // What the selector offers: BOM materials this stage isn't already showing.
  // RM only — offering PM on a non-packing stage would re-open the exact hole
  // this work closed, and on a packing stage every PM article is listed anyway.
  const addableArticles = useMemo(
    () => articles.filter((a) =>
      !visibleArticles.includes(a) && !isPmArticle(a) && !isSeamArticle(a)),
    [articles, visibleArticles],
  );
  // Store-return lists follow the same rule — returning material to store is
  // per-stage too, so a stage shouldn't offer a return for something it never
  // received.
  const visibleRmArticles = useMemo(
    () => visibleArticles.filter((a) => !isPmArticle(a)),
    [visibleArticles],
  );
  const visiblePmArticles = useMemo(
    () => visibleArticles.filter(isPmArticle),
    [visibleArticles],
  );

  // Scanned totals keyed to the BOM lines this stage shows. Only RM lines can
  // match: packaging is never box-scanned, so PM renders a dash regardless.
  // Leftovers (typos, free-text entries, SKUs not on this BOM) come back in
  // `unmatched` and are listed under the table — dropping them would make a
  // mistyped article look like nothing was ever scanned.
  const scanMatch = useMemo(
    () => matchIssues(scanIssues, visibleRmArticles.map((a) => a.material_sku_name)),
    [scanIssues, visibleRmArticles],
  );


  // ── Initial state — R10 per-batch scoped.  Previously sourced from
  // section_5_output (JC-level), which carried Batch 1's saved FG /
  // process-loss values into Batch 2 the moment it was opened. The
  // operator opened a fresh batch and immediately saw 540 kg / 1.00 kg
  // already filled in — leading to the per-batch summary double-counting
  // FG and reporting nonsense Total losses.
  //
  // Resolution order per field:
  //   1. Closed batch: BatchRow snapshot (canonical, set on close).
  //   2. Open batch with saved output rows: latest job_card_output_v2
  //      row for THIS batch (preserves operator's typed value across
  //      reloads while the batch is still open).
  //   3. Freshly-opened batch / no batch selected: empty (operator
  //      enters fresh).
  // The legacy section_5_output fallback is kept only for pre-batch
  // JCs that never opened a batch row.
  // Consolidated batch-scoped FG / process-loss defaults. One useMemo
  // returning a struct keeps the React Compiler's memoization
  // preservation check happy (vs. three separate useMemos sharing the
  // same upstream refs).
  const batchScopedDefaults = useMemo(() => {
    const sec5 = detail.section_5_output;
    const sec5Kg    = sec5?.fg_actual_kg    != null ? String(sec5.fg_actual_kg)    : "";
    const sec5Units = sec5?.fg_actual_units != null ? String(sec5.fg_actual_units) : "";
    const sec5Loss  = sec5?.process_loss_kg != null ? String(sec5.process_loss_kg) : "";
    const sec5Remark = sec5?.process_loss_remark != null ? String(sec5.process_loss_remark) : "";
    if (!selectedBatch) {
      return { fgKg: sec5Kg, fgUnits: sec5Units, loss: sec5Loss, remark: sec5Remark };
    }
    // Primary source: the BatchRow (job_card_batch_v2 view). For closed
    // batches this is the canonical snapshot; for open batches it's
    // typically null until close.
    let fgKg = selectedBatch.fg_actual_kg != null ? String(selectedBatch.fg_actual_kg) : "";
    let fgUnits = selectedBatch.fg_actual_units != null ? String(selectedBatch.fg_actual_units) : "";
    let loss = selectedBatch.process_loss_kg != null ? String(selectedBatch.process_loss_kg) : "";
    // No batch-row column for the remark — it lives only on the output row,
    // recovered from detail.outputs below (batch-scoped, like `loss`).
    let remark = "";
    // Fallback: latest job_card_output_v2 row for THIS batch. Was
    // previously gated on `status === "open"` so closed batches with a
    // null BatchRow.process_loss_kg never recovered the value the output
    // detail row already had — symptom: form re-opens with an empty
    // Process Loss field even though the value persisted to DB. Two
    // scenarios make this necessary:
    //   (a) job_card_batch_v2 is a view over job_card_phase_v2 (migration
    //       036), and migration 038 (which extends the view with
    //       process_loss_kg / fg_actual_kg / fg_actual_units / etc.) may
    //       not be applied on every environment yet. The view then
    //       returns those columns as undefined.
    //   (b) close_batch was previously buggy on the sibling output INSERT
    //       (server_replica 9f14e47): output_v2.process_loss_kg defaulted
    //       to 0 even though batch_v2.process_loss_kg had the real value.
    //       Old closed rows still carry that divergence — the fallback
    //       now repairs the displayed value at read time without
    //       requiring a DB backfill.
    if (Array.isArray(detail.outputs)) {
      // Pick the latest output row (highest output_id) for THIS batch,
      // but fall back to null-batch rows when no batch-tagged row exists.
      // This mirrors matchesBatch() in outputAccounting.ts, which already
      // surfaces null-batch consumption/byproduct/balance rows under the
      // selected batch. Without the null-batch fallback here, FG Actual /
      // Units / Process Loss blanked on reload for legacy / pre-batch-
      // tagged output rows (~20% of prod output rows carry batch_id=NULL)
      // while every OTHER section still showed — the exact "some fields
      // blank, some filled" symptom. Exact-batch rows always win over a
      // null-batch fallback so a real per-batch value is never masked.
      let exact: Record<string, unknown> | null = null;
      let exactId = -Infinity;
      let nullBatch: Record<string, unknown> | null = null;
      let nullBatchId = -Infinity;
      for (const o of detail.outputs) {
        const row = o as Record<string, unknown>;
        const bid = row.batch_id;
        const oid = Number(row.output_id ?? 0);
        if (bid != null && Number(bid) === selectedBatch.batch_id) {
          if (oid > exactId) { exact = row; exactId = oid; }
        } else if (bid == null) {
          if (oid > nullBatchId) { nullBatch = row; nullBatchId = oid; }
        }
      }
      const latest = exact ?? nullBatch;
      if (latest) {
        if (!fgKg    && latest.output_qty_kg    != null) fgKg    = String(latest.output_qty_kg);
        if (!fgUnits && latest.output_qty_units != null) fgUnits = String(latest.output_qty_units);
        if (!loss    && latest.process_loss_kg  != null) loss    = String(latest.process_loss_kg);
        if (!remark  && latest.process_loss_remark != null) remark = String(latest.process_loss_remark);
      }
    }
    return { fgKg, fgUnits, loss, remark };
  }, [
    selectedBatch,
    detail.outputs,
    detail.section_5_output,
  ]);
  const fgKgFromServer    = batchScopedDefaults.fgKg;
  const fgUnitsFromServer = batchScopedDefaults.fgUnits;
  const lossFromServer    = batchScopedDefaults.loss;
  const remarkFromServer  = batchScopedDefaults.remark;

  // Calculated figures (lib/job-card-calculated) apply only where the form can
  // be saved: an open batch, unlocked, started, by someone who may edit. A
  // closed batch shows what it saved, admin override included.
  const calcApplies = batchIsOpen && !lock.isLocked && !isLifecycleLocked(detail.status) && canEditAccounting;
  // FG from the batch's boxes, when it has any; null means FG kg is typed.
  const boxFg = useMemo(
    () => (calcApplies ? boxedFg(boxRollup, selectedBatchId) : null),
    [calcApplies, boxRollup, selectedBatchId],
  );

  const [fgActualUnitsTyped, setFgActualUnits] = useState(fgUnitsFromServer);
  const [fgActualKgTyped,    setFgActualKg]    = useState(fgKgFromServer);
  // What the form holds: the box total once there are boxes — not typed a
  // second time — and the units from it when the SKU has a unit weight (the
  // same kg → units rule onChangeFgActualKg applies to a typed figure).
  const boxUnitWt = Number(detail.section_1_product?.net_wt_per_unit_kg ?? 0);
  const fgActualKg = useMemo(
    () => (boxFg ? qtyText(boxFg.kg) : fgActualKgTyped),
    [boxFg, fgActualKgTyped],
  );
  const fgActualUnits = useMemo(
    () => (boxFg && boxUnitWt > 0 ? String(Math.round(boxFg.kg / boxUnitWt)) : fgActualUnitsTyped),
    [boxFg, boxUnitWt, fgActualUnitsTyped],
  );
  const [processLoss,   setProcessLoss]   = useState(lossFromServer);
  const [processLossRemark, setProcessLossRemark] = useState(remarkFromServer);

  // formDirty guards the auto-poll / focus-refetch path: the page-level
  // window-focus listener + 60s visibility poll re-fetch the JC detail
  // for fresh lock-state. Each fetch rebuilds the *FromServer memos
  // below, which previously fired the resync effects and clobbered any
  // input the operator was mid-typing. The dirty flag lets us skip the
  // form-state portion of the resync while still letting the rest of
  // the page (lock banner, status badges, sign-offs, header KVs) update.
  //
  // useRef instead of useState — we don't want re-renders, we want a
  // read-during-effect sentinel. Cleared at the END of every successful
  // save handler, just before onReload() fires.
  const formDirty = useRef(false);
  const markDirty = useCallback(() => { formDirty.current = true; }, []);

  // Stage 3: switching batches is a deliberate user action that
  // *should* override the form-dirty guard.  If the operator has
  // unsaved typing, confirm before discarding.  Clearing formDirty
  // before setSelectedBatchId lets the existing resync useEffect
  // refresh the form to the new batch's persisted state.
  const changeBatch = useCallback((nextId: number | null) => {
    if (nextId === selectedBatchId) return;
    if (formDirty.current) {
      const ok = window.confirm(
        "You have unsaved changes on this batch. Discard and switch?",
      );
      if (!ok) return;
    }
    formDirty.current = false;
    setSelectedBatchId(nextId);
  }, [selectedBatchId]);

  // ── Admin override (closed-batch editing) ─────────────────────────
  // A closed batch is normally read-only.  Admins can flip this flag
  // to re-edit the output snapshot in-place; the save POSTs an
  // `admin_override: true` body which the server validates against
  // the caller's role before writing.  Reset whenever the operator
  // navigates to a different batch (so the override doesn't silently
  // leak across batches).
  const isAdmin = useIsAdmin();
  const [adminOverride, setAdminOverride] = useState(false);
  useEffect(() => {
    setAdminOverride(false);
    // R10 — switching batches resets BOTH dirty flags so an unrelated
    // batch's pending edits don't leak into the next one's save body.
    //
    // CRITICAL: formDirty.current must also be cleared here, not just
    // by the changeBatch dropdown handler. The auto-pick effect at
    // line ~2450 (which fires when a new batch is opened or the
    // batches array reshuffles) also mutates selectedBatchId — without
    // this reset, the form-state resync effects further down would see
    // formDirty=true and SKIP, leaving the previous batch's typed
    // values in scope. The next "Save Batch" click would then write
    // those stale values into the newly-selected batch_id, silently
    // corrupting per-batch data. dirtyMaskRef + formDirty MUST be
    // cleared together; the resync effects re-seed every visible field
    // from the server snapshot for the new batch.
    dirtyMaskRef.current.clear();
    formDirty.current = false;
  }, [selectedBatchId]);

  // ── Open / Close batch actions (moved up from BatchBand) ──────────
  // Buttons live alongside the selector in the Batch Context panel so
  // the operator's eye doesn't have to jump between sections.  The
  // legacy BatchBand inside AccountingSummaryCard keeps the history
  // table; its inline buttons hide when these are visible.
  const [batchActionBusy, setBatchActionBusy] = useState(false);
  const [batchActionMsg, setBatchActionMsg] = useState<
    { kind: "ok" | "err"; msg: string } | null
  >(null);
  // Open Batch takes no name on any stage: every batch is identified by its
  // auto-generated 8-digit code. (Packing stages used to demand a typed name;
  // nothing downstream — box labels, QR, reports — reads it, and its required
  // input sat inside the Accounting form, so it blocked saving the figures of
  // an already-open batch.) A name can still be added later with Rename.
  const doOpenBatch = useCallback(async () => {
    // Confirm before creating — a new batch is not trivially undoable. On a
    // completed card (an admin's missed batch) it says Close JC now waits for it.
    if (!window.confirm(openBatchConfirm(detail.status, ""))) return;
    setBatchActionMsg(null);
    setBatchActionBusy(true);
    try {
      const res = await apiFetch(
        `/api/v1/production/job-cards-v2/${detail.job_card_id}/batches/open`,
        { method: "POST", body: JSON.stringify({}) },
      );
      if (!res.ok) {
        throw new Error(
          await readApiErrorMessage(res, `HTTP ${res.status}`),
        );
      }
      setBatchActionMsg({ kind: "ok", msg: "Batch opened." });
      // R10 — explicit refresh; the [detail.job_card_id]-only batches
      // effect won't pick up the new batch otherwise. Run both: the
      // parent reload refreshes the JC detail (consumption_lines etc.
      // for the new batch_id appear) and refetchBatches updates the
      // selector + per-batch summary list.
      await refetchBatches();
      reloadAll();
    } catch (e) {
      setBatchActionMsg({ kind: "err", msg: friendlyJobCardError(e) });
    } finally {
      setBatchActionBusy(false);
    }
  }, [detail.job_card_id, detail.status, reloadAll, refetchBatches]);

  // 072: rename a batch (so a batch — including legacy ones — can be given the
  // free-text name shown in the batch table). Acts on the passed row. A name is
  // optional: blank clears it and the batch shows as its 8-digit code again
  // (the rename route treats blank as "clear").
  const doRenameBatch = useCallback(async (batch: BatchRow) => {
    const input = window.prompt("Batch name (leave blank to show the 8-digit code):", batch.batch_label ?? "");
    if (input === null) return; // cancelled
    const label = input.trim();
    setBatchActionMsg(null);
    setBatchActionBusy(true);
    try {
      const res = await apiFetch(
        `/api/v1/production/job-cards-v2/${detail.job_card_id}/batches/${batch.batch_id}/rename`,
        { method: "POST", body: JSON.stringify({ batch_label: label }) },
      );
      if (!res.ok) throw new Error(await readApiErrorMessage(res, `HTTP ${res.status}`));
      setBatchActionMsg({ kind: "ok", msg: "Batch renamed." });
      await refetchBatches();
    } catch (e) {
      setBatchActionMsg({ kind: "err", msg: friendlyJobCardError(e) });
    } finally {
      setBatchActionBusy(false);
    }
  }, [detail.job_card_id, refetchBatches]);

  // Cancel an open batch that has nothing on it — opened by mistake, or the
  // missed batch an admin opened on a completed card turned out not to be
  // needed: Close JC is refused while any batch is open. The server cancels
  // only an empty batch (no output, dispatch, shift or boxes) and says why
  // otherwise; its sentence is shown as is.
  const doCancelBatch = useCallback(async (batch: BatchRow) => {
    if (!window.confirm(cancelBatchConfirm(batchLabel(batch)))) return;
    setBatchActionMsg(null);
    setBatchActionBusy(true);
    try {
      const res = await apiFetch(
        `/api/v1/production/job-cards-v2/${detail.job_card_id}/batches/${batch.batch_id}/cancel`,
        { method: "POST", body: JSON.stringify({}) },
      );
      if (!res.ok) throw new Error(await readApiErrorMessage(res, `HTTP ${res.status}`));
      // A 200 still says `error` when nothing was cancelled (older server).
      const body = await res.json().catch(() => null);
      if (body?.error) throw new Error(body.message ?? `Batch ${batchLabel(batch)} was not cancelled.`);
      setBatchActionMsg({ kind: "ok", msg: `Batch ${batchLabel(batch)} cancelled.` });
      // The batch list, and the card around it.
      await refetchBatches();
      reloadAll();
    } catch (e) {
      setBatchActionMsg({ kind: "err", msg: friendlyJobCardError(e) });
    } finally {
      setBatchActionBusy(false);
    }
  }, [detail.job_card_id, refetchBatches, reloadAll]);

  // Re-sync on detail reload. Skipped when the operator has unsaved
  // input (formDirty.current === true) so an auto-poll doesn't wipe the
  // form mid-entry. Save handlers reset formDirty before reload, so a
  // post-save reload resyncs cleanly.
  useEffect(() => {
    if (formDirty.current) return;
    queueMicrotask(() => {
      setFgActualKg(fgKgFromServer);
      setFgActualUnits(fgUnitsFromServer);
      setProcessLoss(lossFromServer);
      setProcessLossRemark(remarkFromServer);
    });
  }, [fgKgFromServer, fgUnitsFromServer, lossFromServer, remarkFromServer]);

  // EGA hydration — R10 per-batch scoped (was JC-level via
  // detail.accounting.extra_give_away_qty, which leaked Batch 1's
  // closure EGA into Batch 2's form when the operator opened a fresh
  // batch). Order:
  //   1. Closed batch: BatchRow snapshot (set on close).
  //   2. Open batch: the consolidated balance_materials row tagged
  //      with THIS batch_id and balance_type='extra_given'.
  //   3. Freshly-opened batch / no batch: empty.
  // Legacy JC-level fallback only when no batch is selected at all
  // (pre-batch JCs that never opened a batch row).
  const egaFromServer = useMemo(() => {
    if (selectedBatch?.extra_give_away_qty != null) {
      const v = Number(selectedBatch.extra_give_away_qty);
      if (Number.isFinite(v) && v > 0) return String(v);
    }
    if (selectedBatch != null) {
      const fromBal = (detail.balance_materials ?? []).find((b) => {
        if (b.balance_type !== "extra_given") return false;
        const bid = (b as Record<string, unknown>).batch_id;
        return bid != null && Number(bid) === selectedBatch.batch_id;
      });
      if (fromBal && fromBal.qty_kg != null && Number(fromBal.qty_kg) > 0) {
        return String(fromBal.qty_kg);
      }
      return "";
    }
    // Legacy fallback — pre-batch JCs only.
    const fromAcct = detail.accounting?.extra_give_away_qty;
    if (fromAcct != null && fromAcct !== "" && Number(fromAcct) > 0) {
      return String(fromAcct);
    }
    const fromBalLegacy = (detail.balance_materials ?? []).find(
      (b) => b.balance_type === "extra_given",
    );
    if (fromBalLegacy && fromBalLegacy.qty_kg != null && Number(fromBalLegacy.qty_kg) > 0) {
      return String(fromBalLegacy.qty_kg);
    }
    return "";
  }, [selectedBatch, detail.accounting?.extra_give_away_qty, detail.balance_materials]);
  const [extraGiveawayQty, setExtraGiveawayQty] = useState(egaFromServer);
  // Partial dispatch on completion. Deliberately NOT seeded from the server:
  // it is a per-completion decision, not a stored attribute of the batch, and
  // pre-filling last time's number is how an operator dispatches the wrong
  // quantity without noticing. Blank = send everything (the legacy default).
  const [dispatchQtyKg, setDispatchQtyKg] = useState("");
  // Admin override for the balance gate. The server ignores it for non-admins,
  // but without a control here the completion_blocked message told the operator
  // to "ask an admin to override" while offering no way for the admin to do it
  // -- the checkbox that used to carry this lived in the deleted close modal.
  // Not sticky: it resets on every render of a fresh form, so an override is a
  // deliberate act per completion rather than a mode someone leaves switched on.
  const [allowUnbalanced, setAllowUnbalanced] = useState(false);
  // The override is for admins and floor managers (useHasRole counts admins),
  // and only with a reason the server records on the card's Remarks.
  const canOverrideBalance = useHasRole("floor_manager");
  const [overrideReason, setOverrideReason] = useState("");
  // Marks a dirty section like every other tracked input. Without this, a save
  // where the dispatch qty is the ONLY thing the operator changed is rejected
  // as "Nothing changed" and the typed value is silently discarded -- and it
  // appears to work intermittently, because nudging any other field lets it
  // through.
  const onChangeDispatchQty = useCallback((v: string) => {
    setDispatchQtyKg(v);
    markSectionDirty("dispatch_qty");
  }, [markSectionDirty]);
  useEffect(() => {
    if (formDirty.current) return;
    queueMicrotask(() => {
      setExtraGiveawayQty(egaFromServer);
    });
  }, [egaFromServer]);

  // Per-line inputs re-hydrated from the saved detail, the same way the scalar
  // FG fields above are. Without this, a successful save followed by onReload()
  // left these inputs blank even though the values persisted — the operator
  // saw their Material Consumption / Balance / Rejection entries vanish on the
  // refresh. Derived with useMemo so the re-sync effect below only fires when
  // the server data actually changes (a fresh detail fetch), not per keystroke.
  // One consumption qty per BOM article (actual_consumed_qty); empty ⇒ not
  // recorded. One balance qty per BOM article (returned rows; defaults to 0 on
  // save when blank). Rejection rows = off-grade byproducts + control_sample.
  const consumptionFromServer = useMemo(
    () => consumptionStateFromDetail(detail.consumption_lines, selectedBatchId, articles),
    [detail.consumption_lines, selectedBatchId, articles],
  );
  // C3-MED-7 — track which keys have a saved consumption row on the
  // server so the VarianceChip can stay quiet when the operator has
  // typed nothing AND nothing's persisted yet (avoids the "BOM X kg ·
  // actual —" hint screaming on a fresh JC that hasn't started).
  const hasSavedConsumptionByKey = useMemo<Record<string, boolean>>(() => {
    const out: Record<string, boolean> = {};
    for (const k of Object.keys(consumptionFromServer)) {
      out[k] = consumptionFromServer[k]?.trim() !== "";
    }
    return out;
  }, [consumptionFromServer]);
  const balanceFromServer = useMemo(
    () => balanceStateFromDetail(detail.balance_materials, selectedBatchId, articles),
    [detail.balance_materials, selectedBatchId, articles],
  );
  const rejectionsFromServer = useMemo(
    () => rejectionsFromDetail(detail.byproducts, detail.balance_materials, selectedBatchId),
    [detail.byproducts, detail.balance_materials, selectedBatchId],
  );

  const [consumptionTyped, setConsumption] = useState<Record<string, string>>(consumptionFromServer);

  // ── Qty consumed, calculated from the scans (lib/job-card-calculated) ────
  // A scanned RM line shows the scanned quantity — less what this card's other
  // live batches already recorded for it — instead of an input to retype it.
  // Edit turns it back into an input; "Use scanned" undoes that. A figure saved
  // earlier that differs is the operator's own and stays an input. The choice
  // is kept per batch ("<batch>|<line>"), so another batch starts afresh.
  const [consMode, setConsMode] = useState<Record<string, "calc" | "typed">>({});
  const modeKey = (key: string) => `${selectedBatchId}|${key}`;
  const calcConsByKey = useMemo<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    if (!calcApplies) return out;
    // Another live batch of this card: its consumption came out of the same
    // scanned boxes. Null-batch (legacy) rows show under the selected batch.
    const liveOtherBatch = (bid: unknown) => {
      if (bid == null || Number(bid) === selectedBatchId) return false;
      const b = batches.find((x) => x.batch_id === Number(bid));
      return !b || b.status !== "cancelled";
    };
    for (const a of visibleRmArticles) {
      const issue = scanMatch.matched.get(a.material_sku_name.trim());
      if (!issue) continue;
      let other = 0;
      for (const l of detail.consumption_lines ?? []) {
        if (!liveOtherBatch((l as Record<string, unknown>).batch_id)) continue;
        const same = a.bom_line_id != null && l.bom_line_id != null
          ? Number(l.bom_line_id) === a.bom_line_id
          : (l.material_sku_name ?? "").trim() === a.material_sku_name.trim();
        if (same) other += num(String(l.actual_consumed_qty ?? 0));
      }
      const v = calculatedConsumption({
        scannedKg: issue.net_weight,
        uom: a.uom,
        isPm: (a.item_type || "").toUpperCase() === "PM",
        otherBatchesKg: other,
      });
      if (v != null) out[a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`] = v;
    }
    return out;
  }, [calcApplies, visibleRmArticles, scanMatch, detail.consumption_lines, selectedBatchId, batches]);
  const autoConsKeys = useMemo(() => {
    const out = new Set<string>();
    for (const [k, v] of Object.entries(calcConsByKey)) {
      const mode = consMode[`${selectedBatchId}|${k}`];
      if (mode === "calc" || (mode !== "typed" && followsCalculation(consumptionFromServer[k], v, false))) {
        out.add(k);
      }
    }
    return out;
  }, [calcConsByKey, consMode, consumptionFromServer, selectedBatchId]);
  // What the form holds — every reader below (summary, variance, save) sees
  // the calculated figures exactly as if they had been typed.
  const consumption = useMemo(() => {
    if (autoConsKeys.size === 0) return consumptionTyped;
    const out = { ...consumptionTyped };
    for (const k of autoConsKeys) out[k] = qtyText(calcConsByKey[k]);
    return out;
  }, [consumptionTyped, autoConsKeys, calcConsByKey]);
  const editCalculatedLine = (key: string) => {
    // The input starts at the calculated figure, ready to adjust.
    setConsumption((c) => ({ ...c, [key]: qtyText(calcConsByKey[key]) }));
    setConsMode((m) => ({ ...m, [modeKey(key)]: "typed" }));
  };
  const restoreCalculatedLine = (key: string) => {
    markSectionDirty("consumption");
    setConsMode((m) => ({ ...m, [modeKey(key)]: "calc" }));
  };

  const [balance, setBalance] = useState<Record<string, string>>(balanceFromServer);
  // Operator-stated: keep an empty Off-Grade row visible by default so
  // the operator doesn't have to click "+ Add another" to start entering
  // a single off-grade record. If server-side rows exist, use those;
  // otherwise seed one blank row.
  const [rejections, setRejections] = useState<RejectionRow[]>(
    rejectionsFromServer.length > 0 ? rejectionsFromServer : [BLANK_REJECTION_ROW()],
  );
  // What the inputs were last seeded with from the server — the baseline for
  // "clearing a figure saves 0". Not the live memos: those move on every poll
  // while the form is dirty, and would zero a figure saved elsewhere meanwhile.
  const seededConsumptionRef = useRef<Record<string, string>>(consumptionFromServer);
  const seededRejectionsRef = useRef<RejectionRow[]>(rejectionsFromServer);

  // Additives — data-keeping rows that DO NOT participate in the
  // conservation identity. Server-side rows arrive on detail.additives
  // (added by jc_additives_v2). Default-seed a single blank row so the
  // operator can start typing without clicking "+ Add another".
  const additivesFromServer = useMemo<AdditiveRow[]>(
    () => additivesFromDetail(detail.additives, selectedBatchId),
    [detail.additives, selectedBatchId],
  );
  const [additives, setAdditives] = useState<AdditiveRow[]>(
    additivesFromServer.length > 0 ? additivesFromServer : [BLANK_ADDITIVE_ROW()],
  );

  // R10/C6 — dedicated QC Sample input. Wire value is always kg; the
  // displayUnit toggle is state-only and flips between kg ↔ g for the
  // input field. Saved as a byproducts row category='control_sample' on
  // submit (matches the backend save path unchanged).
  const controlSampleFromServer = useMemo(
    () => controlSampleFromDetail(detail.byproducts, detail.balance_materials, selectedBatchId),
    [detail.byproducts, detail.balance_materials, selectedBatchId],
  );
  const [controlSampleKg, setControlSampleKg] = useState<string>(controlSampleFromServer);
  const [qcSampleDisplayUnit, setQcSampleDisplayUnit] = useState<"kg" | "g">("kg");

  // R11/C7 — PM Variance categories (pm_torn etc.). Each maps to a
  // byproducts row with category=pm_* and uom=<chosen pcs uom>. Filtered
  // out of the generic rejections list by rejectionsFromDetail.
  const pmVarianceFromServer = useMemo(
    () => pmVarianceFromDetail(detail.byproducts, "PCS", selectedBatchId),
    [detail.byproducts, selectedBatchId],
  );
  const [pmVariance, setPmVariance] = useState<PmVarianceState>(pmVarianceFromServer);

  // Re-sync on detail reload. Deferred past the effect body so the
  // react-hooks/set-state-in-effect rule doesn't fire on the cascading
  // setStates (matches the FG-field effect above).
  useEffect(() => {
    // Same dirty-guard as the FG state effect above — skip the resync
    // when the operator is mid-entry so the auto-poll doesn't wipe
    // typed-but-unsaved consumption / off-grade / control-sample / PM
    // variance values.
    if (formDirty.current) return;
    queueMicrotask(() => {
      seededConsumptionRef.current = consumptionFromServer;
      setConsumption(consumptionFromServer);
      setBalance(balanceFromServer);
      // Keep the default-blank-row behaviour on reload too — if the
      // server has nothing for off-grade, surface a single empty row.
      seededRejectionsRef.current = rejectionsFromServer;
      setRejections(
        rejectionsFromServer.length > 0
          ? rejectionsFromServer
          : [BLANK_REJECTION_ROW()],
      );
      setControlSampleKg(controlSampleFromServer);
      setPmVariance(pmVarianceFromServer);
      setAdditives(
        additivesFromServer.length > 0
          ? additivesFromServer
          : [BLANK_ADDITIVE_ROW()],
      );
    });
  }, [
    consumptionFromServer, balanceFromServer, rejectionsFromServer,
    controlSampleFromServer, pmVarianceFromServer, additivesFromServer,
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err" | "warn"; msg: string } | null>(null);
  // C3-H3 — server-canonical R9 row, populated after a successful save by
  // re-fetching GET /accounting. Preferred over detail.accounting (which
  // comes from the broader JC detail payload) when present because it
  // reflects post-save server math without waiting for the page-level
  // refetch to round-trip. Reset whenever the JC payload changes so a
  // navigation between JCs doesn't carry stale numbers across.
  const [serverAccounting, setServerAccounting] = useState<NonNullable<JobCardDetail["accounting"]> | null>(null);
  useEffect(() => {
    queueMicrotask(() => setServerAccounting(null));
  }, [detail.job_card_id]);
  const effectiveAccounting = serverAccounting ?? detail.accounting ?? null;

  // Helpers ─────────────────────────────────────────────────────────────────
  const expectedUnits = detail.section_1_product?.expected_units ?? null;
  const expectedKg    = detail.section_1_product?.batch_size_kg ?? null;
  const netWtPerUnit  = detail.section_1_product?.net_wt_per_unit_kg ?? null;

  // R10 — remaining FG to produce, net of what already-closed batches
  // booked. Once batch 1 closes with 500 kg of a 1000 kg JC, batch 2
  // should see "Remaining 500 kg" not 1000. Clamped at 0 so an
  // over-produced JC doesn't render a negative number.
  //
  // In "Remaining" mode (a batch has already closed) ALSO subtract the
  // currently-open batch's typed FG Actual, so Remaining drops LIVE as the
  // operator enters output instead of only after the batch is closed. The
  // open batch is NOT in closedProduced* (only closed batches are), so no
  // double-count; when it closes, its qty moves into closedProduced* and
  // batchIsOpen goes false — the displayed number is unchanged across the
  // transition. Skipped in "Expected" mode (no batch closed yet): that
  // figure is the batch target, not a running remainder, so it must stay
  // put as output is typed.
  const remainingExpectedKg = useMemo(() => {
    if (expectedKg == null) return null;
    const openTyped = batchIsOpen && batchRollup.closedCount > 0 ? num(fgActualKg) : 0;
    return Math.max(0, Number(expectedKg) - batchRollup.closedProducedKg - openTyped);
  }, [expectedKg, batchRollup.closedProducedKg, batchRollup.closedCount, batchIsOpen, fgActualKg]);
  const remainingExpectedUnits = useMemo(() => {
    if (expectedUnits == null) return null;
    const openTyped = batchIsOpen && batchRollup.closedCount > 0 ? num(fgActualUnits) : 0;
    return Math.max(0, Number(expectedUnits) - batchRollup.closedProducedUnits - openTyped);
  }, [expectedUnits, batchRollup.closedProducedUnits, batchRollup.closedCount, batchIsOpen, fgActualUnits]);

  // RM Issued (kg): sum of rm_indents.issued_qty. Stages 2+ stay at 0
  // because RM is only issued on stage 1 — same accounting as the Android.
  const rmIssuedKg = useMemo(() => {
    return (detail.rm_indents ?? []).reduce((acc, r) => acc + num(String(r.issued_qty ?? 0)), 0);
  }, [detail.rm_indents]);

  // R10 — RM-only consumption total from the operator's typed Output &
  // Accounting form. Mirrors the rmConsumptionSum derivation inside
  // onSubmit + the batch summary card; lifted here so the
  // Batch Context panel's Close Batch modal can pre-fill RM consumed
  // instead of leaving it blank. PM articles excluded because they
  // don't convert into FG mass (same rule as the Accounting Summary).
  const rmConsumedTypedKg = useMemo(() => {
    const byKey = new Map<string, typeof articles[number]>();
    for (const a of articles) {
      const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
      byKey.set(key, a);
    }
    const isRmKey = (k: string) => {
      const a = byKey.get(k);
      return a ? (a.item_type || "").toUpperCase() !== "PM" : true;
    };
    return Object.entries(consumption).reduce(
      (s, [k, v]) => s + (isRmKey(k) ? num(v) : 0),
      0,
    );
  }, [articles, consumption]);

  // Per-BOM-line prescribed qty for the variance chip (qty only — no
  // cost). Mirrors the server computation in
  // server_replica/app/modules/production/services/jc_accounting_v2.py
  // (resolve_bom_multiplier + multiplier × quantity_per_unit).
  //
  // Multiplier source: FG ACTUAL output (live as the operator types),
  // falling back to FG planned/expected when no actual is entered yet.
  // Variance is meaningful against the qty you ACTUALLY produced — "for
  // that output, BOM says you should have used X, you used Y".
  //
  // Units-vs-kg basis: all_sku.uom is the per-unit kg of the FG SKU.
  // When uom != 1.000 (per-piece SKU, e.g. 500 gm pouch with uom = 0.5),
  // bom_line.quantity_per_unit is interpreted as 'per FG unit' and the
  // multiplier is FG units. When uom == 1.000 (1 piece = 1 kg) or uom is
  // missing, units and kg are numerically equal, so either yields the
  // same prescribed qty; we use kg as the back-compat default.
  const bomPrescribedByKey = useMemo<Record<string, number | null>>(() => {
    const out: Record<string, number | null> = {};
    const skuUom = netWtPerUnit != null ? Number(netWtPerUnit) : null;
    const plannedKg = num(String(detail.planned_qty_kg ?? 0));
    const plannedUnits =
      expectedUnits != null
        ? Number(expectedUnits)
        : skuUom != null && skuUom > 0
        ? plannedKg / skuUom
        : null;
    // Prefer actual FG output when the operator has entered/saved any;
    // fall back to planned when fresh.
    const actualKg    = num(fgActualKg);
    const actualUnits = num(fgActualUnits);
    const effKg    = actualKg    > 0 ? actualKg    : plannedKg;
    const effUnits = actualUnits > 0 ? actualUnits : plannedUnits;
    // uom != 1 AND we have a units value → per-FG-unit basis. Else fall
    // back to per-kg-of-FG basis.
    const usesUnits =
      skuUom != null
      && skuUom > 0
      && Math.abs(skuUom - 1.0) > 1e-9
      && effUnits != null
      && effUnits > 0;
    const multiplier = usesUnits ? (effUnits as number) : effKg;
    for (const bl of detail.bom_lines ?? []) {
      const key = bl.bom_line_id != null ? `b${bl.bom_line_id}` : `n${bl.material_sku_name}`;
      const qpu = bl.quantity_per_unit != null ? Number(bl.quantity_per_unit) : null;
      if (qpu == null || !Number.isFinite(qpu) || multiplier <= 0) {
        out[key] = null;
        continue;
      }
      out[key] = qpu * multiplier;
    }
    return out;
  }, [
    detail.bom_lines,
    detail.planned_qty_kg,
    netWtPerUnit,
    expectedUnits,
    fgActualKg,
    fgActualUnits,
  ]);

  // Auto-fill kg when the operator enters units (Android: autoCalcFgActualKg).
  function onChangeUnits(v: string) {
    markDirty();
    markSectionDirty("output_qty");
    setFgActualUnits(v);
    if (netWtPerUnit && netWtPerUnit > 0) {
      const u = parseInt(v, 10);
      if (Number.isFinite(u)) setFgActualKg((u * netWtPerUnit).toFixed(2));
    }
  }
  // R10 — bidirectional FG kg ↔ FG units auto-calc. The units → kg
  // direction lives in onChangeUnits above; this is the mirror image
  // (operator types kg, units back-fill via kg / netWtPerUnit, rounded
  // to the nearest whole unit). Mirrors Android's autoCalcFgActualUnits.
  // No-op when netWtPerUnit is missing or zero (per-piece SKUs without
  // a configured unit weight just stay manual).
  const onChangeFgActualKg = useCallback((v: string) => {
    markSectionDirty("output_qty");
    setFgActualKg(v);
    if (netWtPerUnit && netWtPerUnit > 0) {
      const kg = parseFloat(v);
      if (Number.isFinite(kg)) {
        setFgActualUnits(String(Math.round(kg / netWtPerUnit)));
      }
    }
  }, [markSectionDirty, netWtPerUnit]);
  const onChangeProcessLoss = useCallback((v: string) => {
    markSectionDirty("output_qty");
    setProcessLoss(v);
  }, [markSectionDirty]);
  const onChangeProcessLossRemark = useCallback((v: string) => {
    markSectionDirty("output_qty");
    setProcessLossRemark(v);
  }, [markSectionDirty]);

  // Operator-stated: Process Loss % should read off FG Actual Kg, not
  // rm_issued + carried_in. The previous total-input denominator went to
  // "—" whenever the JC had no RM indent (common when testing), which the
  // operator read as "the field isn't calculating". Anchoring on the FG
  // output gives a meaningful loss % the moment the operator records FG
  // qty, regardless of upstream indent state.
  const processLossPct = useMemo(() => {
    const pl = num(processLoss);
    const fgKg = num(fgActualKg);
    if (fgKg <= 0 || !pl) return null;
    return (pl / fgKg) * 100;
  }, [processLoss, fgActualKg]);

  // ── Accounting Summary rows, one per RM/PM ───────────────────────────────
  // Off-grade excludes wastage and control_sample, matching the offgradeTotal
  // scalar (see the rejection bucketing above); control_sample is a BYPRODUCT
  // category, not a balance_type, so it comes off the rejection rows too.
  // Balance Material is the `balance` map, which the save path writes as
  // balance_type='returned' — one entry per BOM article.
  // Rejection rows match on bom_line_id when both sides have one, else on the
  // material name, because a line pulled in at this stage can lack a BOM id.
  const materialSummaryRows = useMemo<MaterialSummaryRow[]>(() => {
    const sum = (rows: RejectionRow[]) => rows.reduce((acc, r) => acc + num(r.qty), 0);
    return visibleArticles.map((a) => {
      // Inlined rather than calling articleKey(): that helper is re-created
      // every render, which would make this memo's deps change every time and
      // defeat the memo entirely. Same expression the consumption grid uses.
      const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
      const mine = rejections.filter((r) =>
        r.bomLineId != null && a.bom_line_id != null
          ? r.bomLineId === a.bom_line_id
          : (r.materialName || "") === a.material_sku_name);
      return {
        key,
        name: a.material_sku_name,
        itemType: a.item_type,
        uom: a.uom,
        consumed: num(consumption[key] ?? ""),
        balance: num(balance[key] ?? ""),
        offgrade: sum(mine.filter((r) => r.category !== "control_sample"
                                      && r.category !== "wastage")),
        ctrlSample: sum(mine.filter((r) => r.category === "control_sample")),
      };
    });
  }, [visibleArticles, consumption, balance, rejections]);

  // Additive rows, listed under the RM/PM block. "_other" means the operator
  // typed a name into custom_name instead of picking from the dropdown.
  const additiveSummaryRows = useMemo<AdditiveSummaryRow[]>(
    () => additives
      .map((a, i) => ({
        key: `add${i}`,
        name: (a.sku_name === "_other" ? a.custom_name : a.sku_name) || "(unnamed additive)",
        qty: num(a.qty),
      }))
      .filter((r) => r.qty > 0 || r.name !== "(unnamed additive)"),
    [additives],
  );
  // Accounting Summary computed totals ─────────────────────────────────────
  // C3-H3 — rewrites the live preview to byte-for-byte match the server
  // formulas in jc_accounting_v2.save_accounting:
  //
  //   total_input        = rm_issued_kg + carried_in_kg     (NOT rm alone)
  //   process_loss_pct   = process_loss / total_input * 100
  //   ega_loss_pct       = ega_loss / total_input * 100     (from /accounting)
  //   invisible_loss_pct = process_loss_pct + ega_loss_pct
  //   total_loss_pct     = (process + ega + rejection + offgrade) / total_input * 100
  //                        (NOTE: NO wastage, NO balance, NO control_sample)
  //
  // Balance-tolerance also comes from the server now (C3-CRIT-2): the
  // backend exposes accounting.allowed_balance_tolerance_pct (BOM-header
  // setting, default 0.001 = 0.1 %). The hardcoded 0.5 % the previous
  // implementation used was wrong by 5×. BALANCE_TOLERANCE_KG (50 g)
  // remains the absolute floor for very small batches.
  //
  // Two-phase rendering:
  //   1. Before a save, the preview reproduces these formulas locally
  //      (operator sees a faithful estimate as they type).
  //   2. After a save, AccountingTab refetches GET /accounting and we
  //      prefer the server's authoritative R9 row whenever it's present
  //      in detail.accounting.
  // Server stores tolerance as a fraction (0.001 = 0.1 %); the designed 0.1 %
  // when the backend hasn't surfaced it yet. %-units for the summary display.
  const allowedToleranceFrac = toleranceFraction(effectiveAccounting?.allowed_balance_tolerance_pct);
  const allowedTolerancePctUnits = allowedToleranceFrac * 100;

  const carriedInKg = num(String(effectiveAccounting?.carried_in_kg ?? detail.carried_qty_kg ?? 0));
  const egaLossPctFromServer =
    effectiveAccounting?.ega_loss_pct != null ? num(String(effectiveAccounting.ega_loss_pct)) : 0;

  const summary = useMemo(() => {
    // R10/C6 — control_sample is no longer a rejection category; it has its
    // own input. Wastage is still a rejection-category bucket.
    const rejTotal = rejections.reduce(
      (acc, r) => acc + (r.category !== "wastage" ? num(r.qty) : 0),
      0,
    );
    const ctrlSample = num(controlSampleKg);
    const wastageTotal = rejections.reduce(
      (acc, r) => acc + (r.category === "wastage" ? num(r.qty) : 0),
      0,
    );
    const offgradeTotal = rejTotal; // off-grade = non-control, non-wastage rejections
    const fgOutKg = num(fgActualKg);
    const rawProcessLoss = num(processLoss);
    // Operator-stated: wastage rolls into Process Loss as a display
    // aggregate. Storage stays split (wastage_qty + process_loss_qty
    // remain separate columns server-side for the conservation
    // identity), but the summary card shows a single combined number.
    const lossKg = rawProcessLoss + wastageTotal;

    // total_input — the conservation denominator. Canonical source is
    // (rm_issued + carried_in) per the server. But operators frequently
    // skip the indent flow and type consumption directly into the
    // Material Consumption grid, leaving rm_issued = 0 → the previous
    // code surfaced "—" for Is Balanced and Balance Difference.
    //
    // Fallback: when canonical input is 0, sum the typed RM consumption
    // as the stand-in. Operator-stated rule: PM rows are packaging —
    // they don't convert into FG mass, so they MUST NOT count toward
    // the conservation identity. Only item_type='rm' lines are summed.
    const articleByKey = new Map<string, typeof articles[number]>();
    for (const a of articles) {
      const key = a.bom_line_id != null
        ? `b${a.bom_line_id}`
        : `n${a.material_sku_name}`;
      articleByKey.set(key, a);
    }
    const isRmKey = (key: string) => {
      const a = articleByKey.get(key);
      // Defensive: when an article isn't found in the BOM catalog,
      // treat as RM (older JCs may carry off-BOM rows). PM-tagged rows
      // are the only ones explicitly excluded.
      if (!a) return true;
      return (a.item_type || "").toUpperCase() !== "PM";
    };
    // Returned-to-store kg total: RM only. PM (pcs) is packaging — it never
    // enters the kg balance; PM returns are surfaced separately, per article.
    const balTotal = Object.entries(balance).reduce(
      (acc, [key, v]) => acc + (isRmKey(key) ? num(v) : 0),
      0,
    );
    const rmConsumptionTotal = Object.entries(consumption).reduce(
      (acc, [key, v]) => acc + (isRmKey(key) ? num(v) : 0),
      0,
    );
    const canonicalInput = rmIssuedKg + carriedInKg;
    const totalInput = canonicalInput > 0 ? canonicalInput : rmConsumptionTotal;
    const inputBasis: "indent" | "consumption" | "none" =
      canonicalInput > 0 ? "indent" : rmConsumptionTotal > 0 ? "consumption" : "none";

    // EGA — operator's typed value is the truth source while the
    // accounting summary row remains absent (PUT /accounting/summary
    // isn't wired into Save Output yet, so server-side ega_loss_pct is
    // NULL on most JCs). Fall back to the server projection only when
    // the operator hasn't typed an EGA yet.
    const egaTypedKg = num(extraGiveawayQty);
    const egaAbsKg =
      egaTypedKg > 0
        ? egaTypedKg
        : (egaLossPctFromServer > 0 && totalInput > 0
            ? (egaLossPctFromServer / 100) * totalInput
            : 0);

    // Conservation identity. EGA was previously missing from the
    // output side, so a JC with EGA = 3 kg silently looked "balanced"
    // even when the typed-but-unsaved EGA value exceeded the 0.1 %
    // tolerance. Adding it here closes the gap. Raw process_loss +
    // wastage still tracked separately so the math matches the server
    // byte-for-byte; the display aggregate (`lossKg`) doesn't
    // double-count.
    const totalAccounted = fgOutKg + rawProcessLoss + balTotal + offgradeTotal + ctrlSample + wastageTotal + egaAbsKg;
    const balanceDiff = totalInput > 0 ? totalInput - totalAccounted : null;
    const balanceDiffPct = balanceDiff != null && totalInput > 0
      ? Math.abs(balanceDiff / totalInput) * 100
      : null;
    // The server's rule (job-card-balance.ts) — the 50 g floor it used to
    // add passed small batches the server then refused.
    const isBalanced = isWithinBalance(balanceDiff, totalInput, allowedToleranceFrac);
    const allowedKg = balanceDiff != null ? allowedDifferenceKg(totalInput, allowedToleranceFrac) : null;

    // Loss percentages anchor on FG Actual Kg (operator rule).
    // egaAbsKg above is the truth source — used by both the % strip
    // numerators and the conservation identity, so the two are
    // self-consistent.
    const lossDenom = fgOutKg;
    // lossKg already includes wastage (rolled into Process Loss above),
    // so the loss-pct numerators just reuse it directly. Off-grade is
    // counted ONCE in total_loss_pct (rejection / off-grade are the
    // same operational bucket). "Other Loss" is retired entirely.
    const pct = (n: number) => lossDenom > 0 ? (n / lossDenom) * 100 : null;
    const localProcessLossPct = pct(lossKg);
    const localInvisibleLossPct = lossDenom > 0
      ? ((lossKg + egaAbsKg) / lossDenom) * 100
      : null;
    const localTotalLossPct = lossDenom > 0
      ? ((lossKg + egaAbsKg + offgradeTotal) / lossDenom) * 100
      : null;

    // R10 / Bug 1 fix — the LIVE preview for the currently-selected batch
    // must NOT mix sources. Previously kg buckets were recomputed from
    // form state but percentages and balance signals preferred the
    // server-stored `effectiveAccounting` row. That row was JC-level
    // (one per JC before migration 049 — and even after 049, the form
    // state can diverge from any saved batch's row while the operator
    // is typing). Mixing produced the screenshot's "Process Loss 0.00 kg
    // | 6.00%" — kg from live state, % from a stale prior save with a
    // different process_loss number.
    //
    // The live `summary` now derives EVERY field from local state. The
    // SummaryCard's per-batch collapsibles for *other* batches still read
    // from the persisted server snapshot via computeBatchSummary, which
    // is internally consistent. The total roll-up sums per-batch
    // snapshots + the live summary for the selected batch, so it stays
    // accurate too.
    const localEgaLossPct = lossDenom > 0 && egaAbsKg > 0
      ? (egaAbsKg / lossDenom) * 100
      : null;

    // Additives qty (data-keeping bucket). Set further below once the
    // additives state hook exists; default to 0 here so the SummaryCard
    // can render even on fresh JCs that haven't recorded any additives.
    const additivesKgTotal = additives.reduce((acc, a) => acc + num(a.qty), 0);

    return {
      // RM consumed surfaces operator's typed RM total (excludes PM) —
      // used by the qty strip "RM Consumed" KV and as the conservation
      // input when the canonical indent flow was skipped.
      rmConsumedKg: canonicalInput > 0 ? canonicalInput : rmConsumptionTotal,
      fgOutKg,
      // EGA qty — surfaced explicitly in the summary so the operator
      // sees the kg value alongside the EGA Loss % strip below.
      egaKg: egaAbsKg,
      additivesKg: additivesKgTotal,
      lossKg, balTotal, offgradeTotal, ctrlSample,
      // R9 percentages — derived from the SAME local state as the kg
      // buckets above so kg/% always agree. (Bug 1 fix: previously these
      // preferred server-stored values, producing kg-vs-% mismatches when
      // the operator's typed state diverged from the last persisted save.)
      processLossPct:   localProcessLossPct,
      egaLossPct:       localEgaLossPct,
      invisibleLossPct: localInvisibleLossPct,
      totalLossPct:     localTotalLossPct,
      offgradePct:      pct(offgradeTotal),
      balanceDiff,
      balanceDiffPct,
      isBalanced,
      tolerancePct:     allowedTolerancePctUnits,
      allowedKg,
      inputBasis,
    };
  }, [
    fgActualKg, processLoss, balance, rejections, controlSampleKg, rmIssuedKg,
    carriedInKg, egaLossPctFromServer, allowedToleranceFrac, allowedTolerancePctUnits, effectiveAccounting,
    consumption, extraGiveawayQty, additives,
  ]);

  // R10 — Per-batch accounting summaries.  computeBatchSummary
  // sources each batch's metrics from the persisted detail arrays
  // (consumption_lines / balance_materials / byproducts / additives)
  // filtered by batch_id, plus the BatchRow's stored snapshot fields
  // (fg_actual_kg, process_loss_kg, control_sample_kg, is_balanced,
  // balance_difference_qty).  For the currently-selected batch we
  // substitute the LIVE in-component `summary` (which folds in the
  // operator's typed-but-unsaved edits) so the per-batch card + the
  // total roll-up reflect what's about to be saved, not the stale
  // server snapshot.
  const perBatchSummaries = useMemo(
    () => batches.map((b) => ({
      batch: b,
      summary: b.batch_id === selectedBatchId
        ? summary
        : computeBatchSummary(b, detail, articles),
    })),
    [batches, selectedBatchId, summary, detail, articles],
  );
  // Roll-up: sum mass buckets across batches and re-derive percentages
  // + the global is_balanced from the aggregate denominators.
  const totalSummary = useMemo<SummaryCardData>(() => {
    let rmConsumedKg = 0, fgOutKg = 0, egaKg = 0, additivesKg = 0;
    let lossKg = 0, balTotal = 0, offgradeTotal = 0, ctrlSample = 0;
    let totalInput = 0;
    for (const { batch, summary: s } of perBatchSummaries) {
      rmConsumedKg  += s.rmConsumedKg;
      fgOutKg       += s.fgOutKg;
      egaKg         += s.egaKg;
      additivesKg   += s.additivesKg;
      lossKg        += s.lossKg;
      balTotal      += s.balTotal;
      offgradeTotal += s.offgradeTotal;
      ctrlSample    += s.ctrlSample;
      const claimed = num(String(batch.input_qty_kg ?? 0));
      totalInput += claimed > 0 ? claimed : s.rmConsumedKg;
    }
    const totalAccounted =
      fgOutKg + lossKg + balTotal + offgradeTotal + ctrlSample + egaKg;
    const balanceDiff = totalInput > 0 ? totalInput - totalAccounted : null;
    const balanceDiffPct = balanceDiff != null && totalInput > 0
      ? Math.abs(balanceDiff / totalInput) * 100
      : null;
    const isBalanced = isWithinBalance(balanceDiff, totalInput, allowedToleranceFrac);
    const denom = fgOutKg;
    const pct = (n: number) => denom > 0 ? (n / denom) * 100 : null;
    return {
      rmConsumedKg, fgOutKg, egaKg, additivesKg,
      lossKg, balTotal, offgradeTotal, ctrlSample,
      processLossPct: pct(lossKg),
      egaLossPct: denom > 0 && egaKg > 0 ? (egaKg / denom) * 100 : null,
      invisibleLossPct: denom > 0 ? ((lossKg + egaKg) / denom) * 100 : null,
      totalLossPct: denom > 0 ? ((lossKg + egaKg + offgradeTotal) / denom) * 100 : null,
      offgradePct: pct(offgradeTotal),
      balanceDiff,
      balanceDiffPct,
      isBalanced,
      tolerancePct: allowedTolerancePctUnits,
      allowedKg: balanceDiff != null ? allowedDifferenceKg(totalInput, allowedToleranceFrac) : null,
      inputBasis: totalInput > 0 ? "indent" : "none",
    };
  }, [perBatchSummaries, allowedToleranceFrac, allowedTolerancePctUnits]);

  // Off-Grade row mutators ─────────────────────────────────────────────────
  // markDirty() guards the auto-poll resync; markSectionDirty("byproducts")
  // flags the section for diff-on-save inclusion. Off-grade rows persist
  // into job_card_byproducts_v2 via the "byproducts" payload key.
  function addRejection() {
    markDirty();
    markSectionDirty("byproducts");
    setRejections((rs) => [...rs, BLANK_REJECTION_ROW()]);
  }
  function updateRejection(i: number, patch: Partial<RejectionRow>) {
    markDirty();
    markSectionDirty("byproducts");
    setRejections((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }
  function removeRejection(i: number) {
    markDirty();
    markSectionDirty("byproducts");
    setRejections((rs) => rs.filter((_, j) => j !== i));
  }

  // Additive row mutators ──────────────────────────────────────────────────
  function addAdditive() {
    markDirty();
    markSectionDirty("additives");
    setAdditives((as) => [...as, BLANK_ADDITIVE_ROW()]);
  }
  function updateAdditive(i: number, patch: Partial<AdditiveRow>) {
    markDirty();
    markSectionDirty("additives");
    setAdditives((as) => as.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  }
  function removeAdditive(i: number) {
    markDirty();
    markSectionDirty("additives");
    setAdditives((as) => as.filter((_, j) => j !== i));
  }

  // Additive dropdown options — a FIXED list of the canonical additive
  // categories (per ops: the dropdown must show ONLY these). No dynamic
  // /sku-lookup expansion — off-catalog names go through the "Others"
  // free-text path below.
  const additiveOptions: readonly string[] = ADDITIVE_CATEGORIES;

  // Submit ─────────────────────────────────────────────────────────────────
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    // Stage 3 guard: refuse to submit when no open batch is selected.
    // Admin override (closed batch + checkbox toggled) bypasses this
    // check — the POST body's admin_override flag tells the server to
    // accept the save against a closed batch.  Server still validates
    // the caller is admin before honouring it.
    if (selectedBatchId == null) {
      setFeedback({
        kind: "err",
        msg: "Pick a batch before saving output.",
      });
      return;
    }
    if (!batchIsOpen && !adminOverrideActive) {
      setFeedback({
        kind: "err",
        msg: "Open a batch (or enable admin override) before saving output.",
      });
      return;
    }

    // A calculated figure (Qty consumed from the scans, FG kg from the boxes)
    // was never typed, so nothing marked its section changed: save it like a
    // typed one when it differs from what the server has.
    const differs = (a: string | undefined, b: string | undefined) =>
      Math.abs(num(a ?? "") - num(b ?? "")) > 0.0005 || ((a ?? "").trim() === "") !== ((b ?? "").trim() === "");
    if ([...autoConsKeys].some((k) => differs(consumption[k], seededConsumptionRef.current[k]))) {
      markSectionDirty("consumption");
    }
    if (boxFg && differs(fgActualKg, fgKgFromServer)) markSectionDirty("output_qty");

    // null vs 0 distinction:
    //   - blank input → null (operator hasn't recorded yet)
    //   - typed "0"   → 0 (legitimate zero-output batch)
    // The previous `num(fgActualKg) || null` dropped a legitimate 0
    // because `0 || null` is null. Check the string for emptiness first.
    const body: Record<string, unknown> = {
      // Stage 3: tag this save with the selected batch so the server
      // routes every row (consumption / byproducts / balance /
      // additives) to that batch_id.  When omitted, server falls back
      // to its single-open-batch default; explicit beats default.
      batch_id:          selectedBatchId,
      // Admin override flag — only set when the picked batch is closed
      // AND the operator has checked the override box AND they're an
      // admin.  Server gates on user.is_admin before honouring it.
      ...(adminOverrideActive ? { admin_override: true } : {}),
      fg_actual_kg:      fgActualKg.trim()    === "" ? null : num(fgActualKg),
      fg_actual_units:   fgActualUnits.trim() === "" ? null : parseInt(fgActualUnits, 10),
      fg_expected_kg:    expectedKg,
      fg_expected_units: expectedUnits,
      // Match the null-on-blank convention used by fg_actual_kg above.
      // Previously this defaulted to 0 when the field was blank, but the
      // backend's has_output_payload guard treats `process_loss_kg is not
      // None` as a signal that the operator wants to insert an output
      // row — so sending 0 forced record_output() to fire even when the
      // operator was only saving consumption / off-grade rows. With FG
      // Actual Kg also blank, record_output then returned missing_qty
      // and the whole save 400'd. Sending null lets has_output_payload
      // skip the output row and persist just the consumption / byproducts
      // the operator actually typed.
      process_loss_kg:   processLoss.trim()   === "" ? null : num(processLoss),
      // Free-text note on the output row explaining the process loss. Rides
      // the same /outputs save as process_loss_kg; null when blank.
      process_loss_remark: processLossRemark.trim() === "" ? null : processLossRemark.trim(),
    };

    // Per-line consumption — split RM vs PM by article.item_type.
    const rmCons: Array<Record<string, unknown>> = [];
    const pmCons: Array<Record<string, unknown>> = [];
    for (const a of articles) {
      const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
      const v = num(consumption[key]);
      if (v <= 0) continue;
      // Slice 4: carry the row's own input_kind so an SFG/WIP opening-input
      // line is persisted as input_kind='SFG'/'WIP' (not 'RM'). The /outputs
      // handler defaults the bucket kind but honours this per-entry override, so
      // the SFG#### consumption is correctly typed + kept out of RM variance.
      const entry = { bom_line_id: a.bom_line_id, material_sku_name: a.material_sku_name, consumed_qty: v, uom: a.uom, input_kind: a.item_type };
      // Case-insensitive PM test, consistent with every mass-balance predicate
      // (lines ~427/3184/3381/3947). SFG/FG fall on the non-PM (rm_consumed)
      // canonical-input side — same bucket as RM, but now self-labelled.
      if ((a.item_type || "").toUpperCase() === "PM") pmCons.push(entry); else rmCons.push(entry);
    }
    // Clearing a saved figure saves 0 (W3-CRIT-2 pattern, extended to every
    // article): otherwise the old value stays on the server and the article can
    // never be removed from the job card's BOM.
    for (const k of clearedConsumptionKeys(seededConsumptionRef.current, consumption)) {
      const a = articles.find((x) => (x.bom_line_id != null ? `b${x.bom_line_id}` : `n${x.material_sku_name}`) === k);
      if (!a) continue;
      const entry = { bom_line_id: a.bom_line_id, material_sku_name: a.material_sku_name, consumed_qty: 0, uom: a.uom, input_kind: a.item_type };
      if ((a.item_type || "").toUpperCase() === "PM") pmCons.push(entry); else rmCons.push(entry);
    }
    body.rm_consumed = rmCons;
    body.pm_consumed = pmCons;

    // Rejections → byproducts. R10/C6: control_sample is no longer carried
    // here; it's recorded via the dedicated QC Sample input and pushed below
    // as a single byproducts row category='control_sample'. R11/C7: pm_*
    // categories aren't in this list either — they ship from `pmVariance`.
    //
    // W3-MED-8 — wire-field note: the byproducts row's quantity field is
    // ALWAYS `qty_kg` on the wire, regardless of the row's UoM (which can
    // be 'kg', 'PCS', 'NOS', 'ROLL', 'SETS', 'BUNDLE'). The name is a
    // historical artefact (the table originally only held kg-denominated
    // wastage/control_sample rows). The server stores the raw quantity
    // and treats `uom` as the unit; it does NOT convert via density or
    // pack size. Do not rename this field client-side — the server
    // schema is what callers must match.
    const byproducts: Array<Record<string, unknown>> = [];
    const balanceMaterials: Array<Record<string, unknown>> = [];
    for (const r of rejections) {
      const q = num(r.qty);
      if (!r.category || q <= 0) continue;
      // Migration 034 — persist the article picked in the dropdown so
      // the row round-trips on reload. material_name is what the unique
      // index keys off (NULL collapsed to ''); bom_line_id is the FK
      // when available. Both nullable: a rejection without a chosen
      // article still saves cleanly.
      byproducts.push({
        category:      r.category,
        qty_kg:        q,
        remarks:       r.remarks || null,
        material_name: r.materialName || null,
        bom_line_id:   r.bomLineId ?? null,
      });
    }
    // Off-grade rows the operator removed, zeroed or re-pointed: save their old
    // (category, article) as 0 so they really clear.
    for (const r of clearedRejections(seededRejectionsRef.current, rejections)) {
      byproducts.push({
        category: r.category, qty_kg: 0, remarks: r.remarks || null,
        material_name: r.materialName || null, bom_line_id: r.bomLineId ?? null,
      });
    }

    // R10/C6 — control sample byproduct row. Submitted only when > 0; a 0
    // input clears the previous row (server replace-style write).
    //
    // W3-CRIT-2 — additionally, if the operator CLEARED a previously-saved
    // control_sample (server had a value, the input now reads empty or 0),
    // emit an explicit zero row so save_byproducts upserts qty_kg=0 instead
    // of leaving the stale row on the server. The previous code only
    // pushed a row when > 0, so a clear was silently dropped.
    const ctrlSampleKg = num(controlSampleKg);
    const prevCtrlKg = num(controlSampleFromServer);
    if (ctrlSampleKg > 0) {
      byproducts.push({ category: "control_sample", qty_kg: ctrlSampleKg, uom: "kg", remarks: null });
    } else if (prevCtrlKg > 0) {
      byproducts.push({ category: "control_sample", qty_kg: 0, uom: "kg", remarks: null });
    }

    // R11/C7 — PM variance rows. Each pm_* category becomes a byproducts row
    // tagged with the chosen pcs UoM. Only emitted on packing stages.
    //
    // W3-CRIT-2 — same clear-semantics as control_sample: if a pm_* row had
    // a prior saved value and the operator has cleared it (qty <= 0), emit
    // qty_kg=0 so save_byproducts upserts the zero instead of orphaning the
    // server row. Without this the row stays on the JC forever once typed.
    if (pmBearingStage) {
      for (const cat of PM_VARIANCE_CATEGORIES) {
        const row = pmVariance[cat.key];
        const q = row ? num(row.qty) : 0;
        const prevRow = pmVarianceFromServer[cat.key];
        const prevQ = prevRow ? num(prevRow.qty) : 0;
        const uom = row?.uom || prevRow?.uom || "PCS";
        if (q > 0) {
          byproducts.push({ category: cat.key, qty_kg: q, uom, remarks: null });
        } else if (prevQ > 0) {
          byproducts.push({ category: cat.key, qty_kg: 0, uom, remarks: null });
        }
      }
    }

    body.byproducts = byproducts;

    // Balance materials: one entry per BOM article (empty → 0), balance_type="returned".
    for (const a of articles) {
      const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
      const v = balance[key]?.trim() === "" ? 0 : num(balance[key]);
      balanceMaterials.push({ bom_line_id: a.bom_line_id, balance_type: "returned", material_name: a.material_sku_name, qty_kg: v, remarks: null });
    }

    // Extra giveaway (EGA) — R11/C7: packing stages only. Mirrors the
    // backend's is_packing_stage gate at job_card_v2.py:107.
    //
    // Per-article attribution is unknowable post-run, so EGA submits a
    // single consolidated row with the sentinel material_name the server
    // recognises (job_card_v2.EGA_CONSOLIDATED_SENTINEL). bom_line_id
    // stays null. The packing-stage gate is the only check the server
    // runs for this row; the per-material item_type gate is skipped.
    if (pmBearingStage) {
      const extraKg = num(extraGiveawayQty);
      if (extraKg > 0) {
        balanceMaterials.push({
          bom_line_id: null,
          balance_type: "extra_given",
          material_name: "CONSOLIDATED",
          qty_kg: extraKg,
          remarks: null,
        });
      }
    }
    // `balance_materials` is a first-class field on the v2 outputs endpoint
    // (RecordOutputV2Request at server_replica/app/modules/production/
    // router.py:5248) — persisted to job_card_balance_material_v2 via
    // replace_balance_materials (router.py:5391-5402). The Android
    // OutputV2Request model is the one that's incomplete; the web sends
    // what the server actually expects, not what Android's Retrofit class
    // happens to declare.
    body.balance_materials = balanceMaterials;

    // Additives — data-keeping rows.  Server route persists each row to
    // job_card_additive_consumption_v2 and the GET /accounting response
    // surfaces a rolled-up total alongside the rest of the summary.
    // Drop blank rows so we don't write empty placeholders.
    body.additives = additives
      .filter((a) => num(a.qty) > 0 && (a.sku_name || a.custom_name))
      .map((a) => ({
        sku_name: a.sku_name === "_other" ? null : a.sku_name || null,
        material_name: a.sku_name === "_other"
          ? (a.custom_name || null)
          : null,
        qty_kg: num(a.qty),
        remarks: a.remarks || null,
      }));

    // R10 — Edit Batch diff-on-save: prune sections the operator didn't
    // touch so unchanged data on the server is preserved untouched.
    // First-save (no batchHasData yet) sends everything as before.
    // The backend now treats an omitted section as "leave alone" — see
    // server_replica/app/modules/production/router.py RecordOutputV2Request
    // None-defaults and the matching `is not None` guards.
    if (batchHasData) {
      const dirty = dirtyMaskRef.current;
      if (!dirty.has("output_qty")) {
        // Only strip the SERVER-DERIVED fields. fg_expected_* come from the
        // JC plan, not from operator input, so omitting them is safe (the
        // backend already has the planned values).
        delete body.fg_expected_kg;
        delete body.fg_expected_units;
        // fg_actual_kg, fg_actual_units, process_loss_kg are OPERATOR-VISIBLE
        // scalars rendered in the form. Previously stripped here when
        // output_qty wasn't dirty — but the displayed value can drift from
        // what the server stored (e.g. operator opened the batch, didn't
        // re-type process_loss, edited only consumption). The backend's
        // `is not None` gate then leaves the stale row alone, so the
        // refreshed UI shows the still-old persisted value and the
        // operator's intent is silently lost. Always sending these three
        // scalars costs ~3 floats per save and removes the silent-drop
        // class entirely.
      }
      if (!dirty.has("consumption")) {
        delete body.rm_consumed;
        delete body.pm_consumed;
      }
      // Wire-side: control_sample is persisted as a byproducts row
      // (category='control_sample'), so a dirty control_sample needs the
      // byproducts payload included too — and vice versa. Include the
      // section only when neither key is dirty AND we drop it.
      if (!dirty.has("byproducts") && !dirty.has("control_sample")) {
        delete body.byproducts;
      }
      if (!dirty.has("balance")) {
        delete body.balance_materials;
      }
      if (!dirty.has("additives")) {
        delete body.additives;
      }
      const hasAnyChange =
        dirty.has("output_qty")     || dirty.has("consumption")
        || dirty.has("byproducts")  || dirty.has("balance")
        || dirty.has("additives")   || dirty.has("control_sample")
        || dirty.has("dispatch_qty");
      // Completing the batch is now a reason to save in itself. Saving is the
      // ONLY way to complete since the Close Batch button was removed, so
      // refusing an unchanged save on a still-open batch would strand it with
      // no path to completion at all — and that is reachable through ordinary
      // use: whoever fills the form may lack overview/complete, or the first
      // save's completion may have been blocked as unbalanced. Either way the
      // dirty mask is cleared afterwards, so the supervisor who CAN complete
      // arrives to a form with nothing dirty.
      const canStillComplete = batchIsOpen && canCompleteBatch;
      if (!hasAnyChange && !canStillComplete) {
        setFeedback({ kind: "err", msg: "Nothing changed — edit a field before saving." });
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/outputs`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || (data && (data as { error?: string }).error)) {
        const msg = (data && ((data as { message?: string }).message || (data as { error?: string }).error)) || `HTTP ${res.status}`;
        throw new Error(String(msg));
      }
      // The server saves a boxed batch's FG from its boxes (fg_from_boxes) and
      // says so when that wasn't the figure sent — e.g. a box added meanwhile.
      const boxesNote = (data?.fg_from_boxes as { message?: string } | undefined)?.message;
      setFeedback(boxesNote ? { kind: "warn", msg: `Output saved. ${boxesNote}` } : { kind: "ok", msg: "Output saved." });
      // ── Persist the accounting summary row ────────────────────────
      // Without this, job_card_accounting_v2 stays NULL on every JC
      // and the /complete endpoint's R9 balance check returns
      // {error: 'no_accounting'} → 400 when the operator hits Complete.
      // Building the body from the same local state the SummaryCard
      // uses keeps server-saved is_balanced / balance_diff_kg /
      // *_loss_pct in lockstep with the live preview.
      //
      // total_input_qty rule mirrors the SummaryCard: canonical
      // rm_issued + carried_in when present, else RM-only consumption
      // sum (PM rows excluded — they don't convert into FG mass).
      try {
        // Recompute the same totals the summary card derives so the
        // server-saved row matches what the operator saw before hitting
        // Save. Order matches the AccountingSummaryRequest schema in
        // router.py (AccountingSummaryRequest at ~5185).
        const fgKg = num(fgActualKg);
        const _articleByKey = new Map<string, typeof articles[number]>();
        for (const a of articles) {
          const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
          _articleByKey.set(key, a);
        }
        const _isRmKey = (k: string) => {
          const a = _articleByKey.get(k);
          return a ? (a.item_type || "").toUpperCase() !== "PM" : true;
        };
        const rmConsumptionSum = Object.entries(consumption)
          .reduce((s, [k, v]) => s + (_isRmKey(k) ? num(v) : 0), 0);
        const carriedInVal = num(String(effectiveAccounting?.carried_in_kg ?? detail.carried_qty_kg ?? 0));
        const canonical = rmIssuedKg + carriedInVal;
        const totalInputForSave = canonical > 0 ? canonical : rmConsumptionSum;
        const offgradeForSave = rejections.reduce(
          (acc, r) => acc + (r.category && r.category !== "wastage" ? num(r.qty) : 0),
          0,
        );
        const wastageForSave = rejections.reduce(
          (acc, r) => acc + (r.category === "wastage" ? num(r.qty) : 0),
          0,
        );
        // RM only — PM (pcs) returns are packaging, kept out of the kg
        // balance_material_qty. They still persist as balance_materials rows
        // (saved per article below) and show in the PM returns section.
        const balForSave = Object.entries(balance).reduce((a, [k, v]) => a + (_isRmKey(k) ? num(v) : 0), 0);
        const fgUnitsVal = fgActualUnits.trim() === "" ? null : parseInt(fgActualUnits, 10);
        // Guard against the silent zero-input class of bugs: when
        // total_input_qty is 0 AND any output-side field is non-zero
        // (FG actual / process loss / EGA / balance / byproducts / sample),
        // the IS_BALANCED math will declare the batch unbalanced for the
        // wrong reason — the operator never filled RM Issued / per-line
        // consumption. Surface a non-blocking warning so they know to go
        // back and fill RM, without blocking the save itself (the output
        // row + sibling consumption are already persisted by the prior
        // POST /outputs call, and re-saving will refresh the summary).
        const outputSideTotal =
          fgKg + num(processLoss) + num(extraGiveawayQty)
          + balForSave + offgradeForSave + wastageForSave + num(controlSampleKg);
        if (totalInputForSave <= 0 && outputSideTotal > 0) {
          setFeedback({
            kind: "err",
            msg: "Output saved, but no RM Issued / consumption was filled — the IS_BALANCED summary will show as unbalanced until you record the input quantity.",
          });
        }
        const summaryBody: Record<string, unknown> = {
          total_input_qty:      totalInputForSave,
          input_uom:            "KGS",
          output_qty:           fgKg,
          output_uom:           "KGS",
          output_qty_units:     fgUnitsVal != null && Number.isFinite(fgUnitsVal) ? fgUnitsVal : null,
          process_loss_qty:     num(processLoss),
          extra_give_away_qty:  num(extraGiveawayQty),
          balance_material_qty: balForSave,
          offgrade_total_qty:   offgradeForSave,
          rejection_qty:        0,  // off-grade and rejection are one bucket per operator policy
          wastage_qty:          wastageForSave,
          control_sample_qty:   num(controlSampleKg),
          // Migration 049 — tag the summary row with the picked batch so
          // multiple batches on the same JC each persist their own
          // IS_BALANCED / percentages instead of stomping a single
          // JC-level row. Older servers ignore the unknown field.
          batch_id:             selectedBatchId,
        };
        const sumRes = await apiFetch(
          `/api/v1/production/job-cards-v2/${detail.job_card_id}/accounting/summary`,
          {
            method: "PUT",
            body: JSON.stringify(summaryBody),
          },
        );
        if (sumRes.ok) {
          const sumJson = (await sumRes.json().catch(() => null)) as
            | Record<string, unknown>
            | null;
          // Server envelope varies across the v2 history: some routes
          // return {saved: row}, some return {row}, some return the row
          // directly. Pick whichever shape is present; non-null means
          // accounting.* is now populated for /complete's balance gate.
          const accFromSummary =
            (sumJson && typeof sumJson === "object" && sumJson.saved && typeof sumJson.saved === "object"
              ? (sumJson.saved as NonNullable<JobCardDetail["accounting"]>)
              : null)
            ?? (sumJson && typeof sumJson === "object" && sumJson.row && typeof sumJson.row === "object"
              ? (sumJson.row as NonNullable<JobCardDetail["accounting"]>)
              : null)
            ?? (sumJson as NonNullable<JobCardDetail["accounting"]> | null);
          if (accFromSummary) setServerAccounting(accFromSummary);

          // ── Complete the batch ────────────────────────────────────
          // Saving the output is the last step, so this is where the
          // batch is completed — the Close Batch button is gone.
          //
          // It runs HERE, after the accounting summary, and not in the
          // /outputs call above, because the summary POST is what
          // computes the AUTHORITATIVE is_balanced (the R9 conservation
          // identity, server-side, against the BOM's own tolerance).
          // Sending the client's guess with the first call would gate
          // completion on a number the server had not yet agreed with.
          //
          // A second POST to the same endpoint carrying only the
          // completion fields: `has_output_payload` is true (produced
          // qty is required by close_batch) so the output row is
          // re-upserted with identical values — cheap, and it keeps one
          // endpoint responsible for the whole thing.
          // `balance_difference_qty` -- NOT balance_diff_kg. That name exists
          // in the codebase only as an amendment audit-payload key; the
          // accounting row's own column, which this endpoint returns, is
          // balance_difference_qty. Reading the wrong key is silent: it yields
          // undefined, so every completion posted a null difference, the batch
          // row kept NULL (close_batch COALESCEs it), and the operator was
          // never told how far off an unbalanced batch actually was.
          const accForClose = accFromSummary as
            | { is_balanced?: boolean | null;
                balance_difference_qty?: number | string | null }
            | null;
          if (batchIsOpen && canCompleteBatch && selectedBatchId != null
              && num(fgActualKg) > 0) {
            try {
              const cRes = await apiFetch(
                `/api/v1/production/job-cards-v2/${detail.job_card_id}/outputs`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    batch_id: selectedBatchId,
                    complete_batch: true,
                    output_qty_kg: num(fgActualKg),
                    output_qty_units: fgActualUnits.trim() === ""
                      ? null : parseInt(fgActualUnits, 10),
                    rm_consumed_kg: rmConsumedTypedKg > 0 ? rmConsumedTypedKg : 0,
                    extra_give_away_qty: num(extraGiveawayQty) || 0,
                    is_balanced: accForClose?.is_balanced ?? null,
                    allow_unbalanced: allowUnbalanced,
                    override_reason: allowUnbalanced ? overrideReason : null,
                    balance_difference_qty: accForClose?.balance_difference_qty != null
                      ? Number(accForClose.balance_difference_qty) : null,
                    // Omitted (null) means "dispatch the whole produced qty" —
                    // close_batch's own default. Only send a number when the
                    // operator actually typed one, so a blank field never
                    // silently becomes a 0 kg dispatch that strands the next
                    // stage waiting for material that never moves.
                    dispatch_qty_kg: dispatchQtyKg.trim() === ""
                      ? null : num(dispatchQtyKg),
                  }),
                },
              );
              const cJson = (await cRes.json().catch(() => null)) as
                | { completed?: boolean;
                    completion_blocked?: { message?: string } }
                | null;
              if (cRes.ok && cJson?.completed) {
                // The server records the override (and the reason) only when the
                // saved accounting really doesn't balance — the same verdict as
                // accForClose.is_balanced from this save.
                setFeedback({
                  kind: "ok",
                  msg: allowUnbalanced && accForClose?.is_balanced !== true
                    ? "Output saved and batch completed although it doesn't balance. Your reason is recorded in Remarks."
                    : "Output saved and batch completed.",
                });
                // An override is a deliberate act per completion, not a mode.
                setAllowUnbalanced(false);
                setOverrideReason("");
                await refetchBatches();
              } else if (cRes.ok && cJson?.completion_blocked) {
                // Saved but NOT completed — the batch is unbalanced. This
                // is deliberately not an error: the operator's figures are
                // safely stored, the batch simply stays open.
                setFeedback({
                  kind: "err",
                  msg: cJson.completion_blocked.message
                    || "Output saved, but the batch was not completed: its accounting is unbalanced.",
                });
              } else if (!cRes.ok) {
                const m = (cJson as { message?: string } | null)?.message
                  || `HTTP ${cRes.status}`;
                setFeedback({
                  kind: "err",
                  msg: `Output saved, but completing the batch failed (${m}).`,
                });
              }
            } catch (err) {
              setFeedback({
                kind: "err",
                msg: `Output saved, but completing the batch threw: ${friendlyApiError(err)}`,
              });
            }
          } else {
            // Completion wasn't tried, so the batch stays open — say so and
            // why. It used to read just "Output saved." (Kept after a zero-
            // input warning rather than replacing it.)
            const note = savedButOpenNote({
              batchOpen: batchIsOpen, completionAttempted: false,
              canComplete: canCompleteBatch, fgKg: num(fgActualKg),
            });
            if (note) {
              setFeedback((f) => (f && f.kind === "err"
                ? { kind: "err", msg: `${f.msg} ${note}` }
                : { kind: "warn", msg: note }));
            }
          }
        } else {
          // Surface the failure instead of swallowing — without this,
          // /complete will still 400 with "no_accounting" and the
          // operator has no idea why their save "succeeded" but
          // Complete still fails.
          let msg = `HTTP ${sumRes.status}`;
          try {
            const j = await sumRes.json();
            msg = (j && (j.message || j.detail || j.error)) || msg;
          } catch { /* non-JSON */ }
          console.warn("[save-output] /accounting/summary failed:", msg, summaryBody);
          setFeedback({
            kind: "err",
            msg: `Output saved, but the accounting summary save failed (${msg}). Complete will be blocked — please retry Save Output.`,
          });
        }
      } catch (err) {
        console.warn("[save-output] /accounting/summary threw:", err);
        setFeedback({
          kind: "err",
          msg: `Output saved, but the accounting summary call threw: ${friendlyApiError(err)}. Complete will be blocked.`,
        });
      }
      // C3-H3 — backup GET /accounting in case the summary PUT above
      // failed (older server, non-2xx, etc.). Skipped silently on
      // failure; the live preview keeps rendering.
      //
      // Pass the selected batch so consumption / byproducts come back
      // scoped to it instead of pooled across every batch on this JC.
      // The accounting summary row itself is JC-level so it's unaffected
      // by the filter — but limiting consumption / byproducts here keeps
      // the response payload focused and matches the frontend's
      // matchesBatch() filter semantics.
      try {
        const accQs = selectedBatchId != null ? `?batch_id=${selectedBatchId}` : "";
        const accRes = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/accounting${accQs}`);
        if (accRes.ok) {
          const accJson = (await accRes.json().catch(() => null)) as
            | NonNullable<JobCardDetail["accounting"]>
            | null;
          if (accJson) setServerAccounting(accJson);
        }
      } catch {
        /* preview keeps rendering — non-fatal */
      }
      // Clear the dirty guard BEFORE onReload so the upcoming detail
      // fetch resyncs the form state from the server (operator's edits
      // are now persisted, the server response is canonical).
      formDirty.current = false;
      // R10 — reset the section dirty mask too; future edits start fresh
      // and the Edit Batch button correctly reflects "no pending changes"
      // until the operator types again.
      dirtyMaskRef.current.clear();
      // Refresh the batches array BEFORE onReload so the BatchRow snapshot
      // (fg_actual_kg, fg_actual_units, process_loss_kg, batchHasData
      // derivation, the "EDIT BATCH" submit label) reflects the values
      // we just saved. Mirrors doOpenBatch (~line 2902) and the
      // the batch completion step; the omission here let the
      // selector stay stale and made subsequent edits look like fresh
      // saves on a batch that already had data.
      await refetchBatches();
      // reloadAll, not onReload: the saved consumption is read against the
      // SCANNED quantity now, so the scan rollup has to be re-read too.
      reloadAll();
    } catch (err) {
      setFeedback({ kind: "err", msg: friendlyJobCardError(err) });
    } finally {
      setSubmitting(false);
    }
  }

  // R11/C7 — EGA only renders on packing stages. PM Variance block also
  // gated on packing-stage detection (PM stocks are only consumed there).
  // EGA is now consolidated (no per-article picker), so the rmArticles
  // memo that previously filtered for the dropdown is gone.
  // C3: any operational input is disabled when locked. We compute this
  // OR with submitting so the save-in-flight state still wins (you can't
  // edit mid-flight either).
  // Stage 3: also disabled when no batch is selected or the selected
  // batch isn't open — closed/cancelled batches are read-only views
  // of their persisted accounting state.  Admin override flips a
  // closed batch back to editable so admins can correct mistakes
  // post-close (the save POSTs admin_override=true and the server
  // gates that against the caller's role).
  const noBatchPicked = selectedBatchId == null;
  const adminOverrideActive = adminOverride && isAdmin && !!selectedBatch && !batchIsOpen;
  const formGatedByBatch = noBatchPicked || (!batchIsOpen && !adminOverrideActive);
  // R10 — Lifecycle gate: every field stays read-only until the operator
  // clicks START (status flips to in_progress). Admin override does NOT
  // bypass this — the override is for closed-batch edits, not pre-start.
  const lifecycleLocked = isLifecycleLocked(detail.status);
  // !canEditAccounting folds in the accounting/edit gate: the whole Output &
  // Accounting form (inputs + the FormFooter submit) becomes read-only for
  // roles that can view but not edit accounting.
  const inputsDisabled = submitting || lock.isLocked || formGatedByBatch || lifecycleLocked || !canEditAccounting;
  // R10 — Has the selected batch ever been saved? Used to label the submit
  // button as "Save Batch" (first save) vs "Edit Batch" (subsequent edits).
  // produced_qty_kg is the canonical "Save Output ran" signal — set by the
  // /outputs endpoint, untouched by open_batch (open_batch only sets
  // input_qty_kg, so checking input_qty_kg would mislabel a freshly-opened
  // batch as already-saved).
  const batchHasData = !!selectedBatch && (
    selectedBatch.produced_qty_kg != null ||
    selectedBatch.fg_actual_kg    != null
  );
  // R10 — submit-button label state machine:
  //   has data           → EDIT BATCH    (subsequent edit save)
  //   batch open, no data → SAVE BATCH   (first save of this batch)
  //   else                → SAVE OUTPUT  (legacy / disabled fallback when
  //                                       no editable batch exists)
  const submitLabel = batchHasData
    ? "EDIT BATCH"
    : (batchIsOpen || adminOverrideActive) ? "SAVE BATCH" : "SAVE OUTPUT";
  // C3-MED-1 — stable banner id for inputs to point aria-describedby at.
  const bannerId = lockBannerId(detail.job_card_id);
  const describedBy = inputsDisabled && lock.isLocked ? bannerId : undefined;
  // Material Consumption lines — derived ONCE here and rendered twice below
  // (table at md+, cards under it). buildConsumptionRow holds the per-row
  // computation; consQtyInput / consVariance hold the controls, so the two
  // layouts cannot drift on what was issued, which baseline applies, or what
  // an edit does.
  const consumptionRows = visibleArticles.map((a) => buildConsumptionRow(a, {
    matchedIssues: scanMatch.matched,
    bomPrescribedByKey,
    addedArticleKeys,
    scansDenied,
    multiBatch: liveBatchCount > 1,
  }));
  const smallBtnCls =
    "h-7 max-md:h-9 px-2 text-[11px] font-semibold rounded-[2px] border border-[var(--aws-border-strong)] "
    + "bg-white hover:border-[#2c5fa8] hover:text-[#2c5fa8] disabled:opacity-50";
  const consQtyInput = (r: ConsumptionRow, widthCls: string) => {
    const calc = calcConsByKey[r.key];
    // Calculated from the scans: shown, not typed again. Edit makes it an input.
    if (calc != null && autoConsKeys.has(r.key)) {
      return (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className="tabular-nums text-[13px] font-semibold text-[var(--text-primary)]"
            aria-label={`Quantity consumed, ${r.article.material_sku_name}: ${qtyText(calc)} ${r.article.uom}, from the scans`}
          >
            {qtyText(calc)} <span className="font-normal text-[11px] text-[var(--text-muted)]">{r.article.uom}</span>
          </span>
          <span className="text-[10px] text-[var(--text-muted)]" title="Scanned on the Raw Material tab, less what this card's other batches recorded">
            from scans
          </span>
          <button
            type="button"
            onClick={() => editCalculatedLine(r.key)}
            disabled={inputsDisabled}
            className={smallBtnCls}
            aria-label={`Edit quantity consumed, ${r.article.material_sku_name}`}
          >
            Edit
          </button>
        </span>
      );
    }
    return (
      <span className="block">
        <input
          type="number" step="any" placeholder={`Qty (${r.article.uom})`}
          className={`${inputCls} ${widthCls}${consRed(r.article.material_sku_name) ? " bg-[#fbeced]" : ""}`}
          value={consumption[r.key] ?? ""}
          onChange={(e) => { markSectionDirty("consumption"); setConsumption((c) => ({ ...c, [r.key]: e.target.value })); }}
          onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
          disabled={inputsDisabled}
          aria-disabled={inputsDisabled}
          aria-label={`Quantity consumed, ${r.article.material_sku_name}`}
          aria-describedby={describedBy}
        />
        {calc != null && !inputsDisabled ? (
          <button
            type="button"
            onClick={() => restoreCalculatedLine(r.key)}
            className="mt-1 block text-[11px] text-[var(--aws-link)] hover:underline"
          >
            Use scanned ({qtyText(calc)} {r.article.uom})
          </button>
        ) : null}
      </span>
    );
  };
  // Batch list lines — derived ONCE here and rendered twice below (table at
  // md+, cards under it). batchRowActions holds the three controls so their
  // onClick / disabled / title live in one place and the two layouts cannot
  // drift on which batch is loaded or what a button does; the caller only
  // chooses the size (28 px in the table, 36 px on a phone).
  const batchNumCell = (v: number | string | null | undefined) =>
    v == null || v === "" ? "—" : fmtNum(Number(v));
  const batchListRows = [...batches]
    .sort((a, b) => b.batch_number - a.batch_number)
    .map((b) => ({
      b,
      isLoaded: b.batch_id === selectedBatchId,
      canManage: detail.status !== "completed" || isAdmin,
      // An open batch with no output on it (lib/job-card-batch): Close JC waits
      // while it is open, so whoever may close the card may cancel it.
      cancellable: canCancelBatch && detail.status !== "closed" && detail.status !== "cancelled"
        && cancelBatchOffered(b, {
        hasOutputRows: outputBatchIds.has(b.batch_id),
        boxes: boxedFg(boxRollup, b.batch_id)?.boxes,
      }),
      busy: batchActionBusy || submitting || lock.isLocked || lifecycleLocked,
      statusColor: b.status === "open"
        ? "bg-[#eaf6ed] text-[#1d8102]"
        : b.status === "closed" ? "bg-[#eef2f8] text-[#33507a]" : "bg-[#f4eaea] text-[#8a3d3d]",
    }));
  const batchStatusPill = (r: (typeof batchListRows)[number]) => (
    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${r.statusColor}`}>{r.b.status}</span>
  );
  const batchLoadedMark = (r: (typeof batchListRows)[number]) =>
    r.isLoaded ? <span className="ml-1 text-[10px] font-normal text-[var(--aws-link)]">· loaded</span> : null;
  const batchRowActions = (r: (typeof batchListRows)[number], sizeCls: string) => (
    <>
      <button
        type="button"
        onClick={() => changeBatch(r.b.batch_id)}
        disabled={r.isLoaded || submitting || lock.isLocked}
        title={r.isLoaded ? "Already loaded" : "Load this batch's data"}
        className={`${sizeCls} text-[11px] font-semibold rounded-[2px] border border-[var(--aws-border-strong)] bg-white hover:border-[#2c5fa8] hover:text-[#2c5fa8] disabled:opacity-50 disabled:cursor-not-allowed`}
      >
        {r.isLoaded ? "Loaded" : "Load"}
      </button>
      {/* The per-row "Close" button is gone with the rest of the Close Batch
          flow: a batch is completed by saving its output, which is the last
          step. Load the batch, fill the form, Save — the completion rides
          along in the same transaction. */}
      {r.canManage ? (
        <button
          type="button"
          onClick={() => void doRenameBatch(r.b)}
          disabled={r.busy}
          title="Rename this batch"
          className={`${sizeCls} text-[11px] rounded-[2px] border border-transparent text-[var(--aws-link)] hover:underline disabled:opacity-50 disabled:cursor-not-allowed`}
        >
          Rename
        </button>
      ) : null}
      {r.cancellable ? (
        <button
          type="button"
          onClick={() => void doCancelBatch(r.b)}
          // Not held back before START: an empty batch can go at any time.
          disabled={batchActionBusy || submitting || lock.isLocked}
          title="Cancel this batch — it has no output. Close JC waits while a batch is open."
          className={`${sizeCls} text-[11px] rounded-[2px] border border-transparent text-[var(--aws-error)] hover:underline disabled:opacity-50 disabled:cursor-not-allowed`}
        >
          Cancel batch
        </button>
      ) : null}
      {isProducerStage ? (
        <button
          type="button"
          onClick={() => onJumpToBoxes(r.b.batch_id)}
          title="Open this batch's box section in Boxes printing"
          className={`${sizeCls} text-[11px] font-semibold rounded-[2px] border border-[var(--aws-border-strong)] bg-white hover:border-[#2c5fa8] hover:text-[#2c5fa8]`}
        >
          Print QR
        </button>
      ) : null}
    </>
  );
  const consVariance = (r: ConsumptionRow) => (
    // A line calculated from the scans can't differ from them: no chip. (On a
    // card with several batches the baseline is the BOM, which still can.)
    autoConsKeys.has(r.key) && r.baseline.source === "scanned" ? null : <VarianceChip
      materialName={r.article.material_sku_name}
      baseline={r.baseline}
      actualQty={num(consumption[r.key] ?? "")}
      uom={r.article.uom}
      hasSavedConsumption={!!hasSavedConsumptionByKey[r.key]}
      plannedKg={num(String(detail.planned_qty_kg ?? 0))}
    />
  );

  return (
    <form
      onSubmit={onSubmit}
      // Catch-all dirty marker — every input/select/textarea inside the
      // form bubbles its native `input` event up here. Setting one ref
      // covers FG fields, consumption, balance, off-grade, control
      // sample, PM variance, EGA, process loss — no need to thread
      // markDirty() into 20+ individual onChange handlers.
      onInput={markDirty}
    >
      {/* C3 lock banner — explains why the form is read-only. Renders only
          when `lock.isLocked`; invisible otherwise. The CTA runs the same
          force-unlock flow as the OverflowMenu (C3-H1). */}
      <LockBanner
        isLocked={lock.isLocked}
        lockedReason={lock.lockedReason}
        status={lock.status}
        jcId={detail.job_card_id}
        onForceUnlockClick={() => void runForceUnlockJc(
          detail.job_card_id,
          onReload,
        )}
        onRequestUnlockClick={() => void runRequestOfHead(detail.job_card_id, "force_unlock", onReload)}
      />
      {/* ── Stage 3: batch context selector ──────────────────────────────
          Shown above FG Output so the form's "what am I editing" is
          unambiguous.  Picks the active batch (form rebinds to it
          on change).  When no batch is selected / picked batch is
          closed, the entire form below is read-only and Save Output
          is disabled with a clear message. */}
      <Panel title="Batch context">
        {/* Stage 3 final: across-batches rollup strip.  Sums the per-
            batch summary columns so the operator sees the JC's total
            throughput without leaving the form. */}
        {batches.length > 0 ? (
          <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-3 sm:gap-x-4 gap-y-2 mb-3 pb-3 border-b border-[var(--aws-border)]">
            <KV
              label={
                <span className="block leading-tight">
                  Batches
                  <span className="block text-[8px] normal-case font-normal text-[var(--text-muted)] tracking-normal mt-0">
                    {batchRollup.openCount} open · {batchRollup.closedCount} closed
                    {batchRollup.cancelledCount > 0 ? ` · ${batchRollup.cancelledCount} cancelled` : ""}
                  </span>
                </span>
              }
              value={<span><strong>{batchRollup.total}</strong></span>}
            />
            <KV
              label="Total Produced"
              value={<span><span>{fmtNum(batchRollup.producedTotal)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>}
            />
            <KV
              label="Total Input"
              value={<span><span>{fmtNum(batchRollup.inputTotal)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>}
            />
            <KV
              label="Process Loss"
              value={<span><span>{fmtNum(batchRollup.processLossTotal)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>}
            />
            <KV
              label="EGA"
              value={<span><span>{fmtNum(batchRollup.egaTotal)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>}
            />
            <KV
              label="QC Sample"
              value={<span><span>{fmtNum(batchRollup.controlSampleTotal)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>}
            />
          </dl>
        ) : null}
        {/* Open a new batch — no name needed on any stage; the batch gets its
            auto-generated 8-digit code. Hidden when the role lacks
            overview/start (batch-open), and where
            the server refuses one (lib/job-card-batch): before the card is
            assigned, on a closed or cancelled card, and on a completed card
            for anyone but an admin adding a missed batch. */}
        {openBatchOffered(detail.status, isAdmin) && canStartBatch ? (
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] sm:w-[110px]">
              New batch
            </label>
            <button
              type="button"
              onClick={() => void doOpenBatch()}
              disabled={batchActionBusy || submitting || lock.isLocked || lifecycleLocked}
              title={lifecycleLocked ? "Start the job card first" : undefined}
              className="h-7 max-sm:h-9 px-3 text-[11px] font-semibold rounded-[2px] border bg-[var(--aws-orange)] border-[var(--aws-orange-active)] text-white hover:bg-[var(--aws-orange-hover)] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {batchActionBusy ? "…" : "Open Batch"}
            </button>
          </div>
        ) : null}

        {/* Batch list — open + closed (+ cancelled), each row with Load then
            Close actions. Load hydrates the form with that batch's data
            (replaces the old "Recording for" dropdown); Close closes an open
            batch. Rename kept as a tertiary action. */}
        {batchesLoading && batches.length === 0 ? (
          <div className="text-[12px] text-[var(--text-muted)] italic mb-2">loading batches…</div>
        ) : batches.length === 0 ? (
          <div className="text-[12px] text-[var(--text-secondary)] mb-2">
            {openBatchOffered(detail.status, isAdmin) && canStartBatch ? (
              <>No batches yet — click <strong>Open Batch</strong> to create the first one.</>
            ) : "No batches yet."}
          </div>
        ) : (
          /* Two layouts, ONE data source (batchListRows above).

             md and up keeps the eight-column table — a batch only reads
             correctly with its figures side by side.

             Below md those eight columns put Load, the control that unlocks
             every field under it, six columns off the right edge, so each
             batch becomes a card instead. `hidden md:block` / `md:hidden`
             keep exactly one layout in the accessibility tree, so no button
             is announced — or tabbed through — twice. */
          <>
            <div className="hidden md:block overflow-x-auto rounded-[2px] border border-[var(--aws-border)] bg-white mb-2">
              <table className="w-full text-[12px] border-collapse">
                <caption className="sr-only">Batches on this job card, with the figures saved against each.</caption>
                <thead className="bg-[var(--surface-subtle)]">
                  <tr className="border-b border-[var(--aws-border)]">
                    {["Batch", "Status", "Produced (kg)", "Input (kg)", "Process Loss (kg)", "Opened", "Closed", "Actions"].map((h) => (
                      <th key={h} className="px-2 py-1 text-left text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)] whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {batchListRows.map((r) => (
                    <tr key={r.b.batch_id} className={`border-b border-[var(--aws-border)] last:border-b-0 ${r.isLoaded ? "bg-[#eaf0fb]" : ""}`}>
                      <td className="px-2 py-1 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                        {batchLabel(r.b)}{batchLoadedMark(r)}
                      </td>
                      <td className="px-2 py-1">
                        {batchStatusPill(r)}
                      </td>
                      <td className="px-2 py-1 font-mono">{batchNumCell(r.b.produced_qty_kg)}</td>
                      <td className="px-2 py-1 font-mono">{batchNumCell(r.b.input_qty_kg)}</td>
                      <td className="px-2 py-1 font-mono">{batchNumCell(r.b.process_loss_kg)}</td>
                      <td className="px-2 py-1 whitespace-nowrap text-[var(--text-secondary)]">{r.b.opened_at_ist || "—"}</td>
                      <td className="px-2 py-1 whitespace-nowrap text-[var(--text-secondary)]">{r.b.closed_at_ist || "—"}</td>
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-1.5">
                          {batchRowActions(r, "h-7 px-2")}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phone: one card per batch, Load first in the tab order and a
                full-size tap target. The list carries the structure the table
                gets from its caption and headers — a named list, each card
                named after the batch it is for (Tailwind's preflight strips
                list semantics, hence the explicit roles). */}
            <ul
              role="list"
              className="md:hidden space-y-2 mb-2"
              aria-label="Batches on this job card"
            >
              {batchListRows.map((r, i) => (
                <li
                  key={r.b.batch_id}
                  role="listitem"
                  aria-labelledby={`jc-batch-card-${i}`}
                  className={`rounded-[2px] border border-[var(--aws-border)] px-3 py-2.5 ${r.isLoaded ? "bg-[#eaf0fb]" : "bg-white"}`}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span
                      id={`jc-batch-card-${i}`}
                      className="min-w-0 text-[13px] font-semibold text-[var(--text-primary)] break-words"
                      title={batchLabel(r.b)}
                    >
                      {batchLabel(r.b)}{batchLoadedMark(r)}
                    </span>
                    {batchStatusPill(r)}
                  </div>
                  <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Produced (kg)</dt>
                      <dd className="font-mono">{batchNumCell(r.b.produced_qty_kg)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Input (kg)</dt>
                      <dd className="font-mono">{batchNumCell(r.b.input_qty_kg)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Process Loss (kg)</dt>
                      <dd className="font-mono">{batchNumCell(r.b.process_loss_kg)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Opened</dt>
                      <dd className="text-[var(--text-secondary)] break-words">{r.b.opened_at_ist || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">Closed</dt>
                      <dd className="text-[var(--text-secondary)] break-words">{r.b.closed_at_ist || "—"}</dd>
                    </div>
                  </dl>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {batchRowActions(r, "h-9 px-3")}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        {batchActionMsg ? (
          <div
            role="status"
            className={[
              "text-[12px] px-2 py-1.5 rounded border mb-2",
              batchActionMsg.kind === "ok"
                ? "bg-[#eaf6ed] border-[#b6dbb1] text-[#1d8102]"
                : "bg-[#fdf3f1] border-[#f0c7be] text-[#b1361e]",
            ].join(" ")}
          >
            {batchActionMsg.msg}
          </div>
        ) : null}
        {/* Status banners — closed batch with admin override toggle for
            admins, plain warning for non-admins.  When admin override is
            on, the form below becomes editable and Save Output posts
            admin_override=true. */}
        {selectedBatch && !batchIsOpen ? (
          isAdmin ? (
            <div
              role="status"
              className="text-[12px] px-2 py-1.5 rounded border bg-[#fff7e6] border-[#f0d099] text-[#8a5e10] flex flex-col sm:flex-row sm:items-center gap-2"
            >
              <span className="flex-1">
                {batchLabel(selectedBatch)} is {selectedBatch.status}.{" "}
                {adminOverrideActive ? (
                  <strong>Admin override active</strong>
                ) : (
                  <>Editing is disabled by default.</>
                )}
              </span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={adminOverride}
                  onChange={(e) => setAdminOverride(e.target.checked)}
                  className="accent-[var(--aws-orange)]"
                />
                <span className="text-[11px] font-semibold">
                  Admin override — edit closed batch
                </span>
              </label>
            </div>
          ) : (
            <div
              role="status"
              className="text-[12px] px-2 py-1.5 rounded border bg-[#fff7e6] border-[#f0d099] text-[#8a5e10]"
            >
              {batchLabel(selectedBatch)} is {selectedBatch.status}. The form below is read-only — only admins can edit closed batches.
            </div>
          )
        ) : selectedBatch == null && batches.length > 0 ? (
          <div
            role="status"
            className="text-[12px] px-2 py-1.5 rounded border bg-[#fff7e6] border-[#f0d099] text-[#8a5e10]"
          >
            Load a batch from the table above to view or record its output.
          </div>
        ) : null}
      </Panel>

      {/* ── FG Output ───────────────────────────────────────────────────── */}
      <Panel title="FG Output">
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 mb-4">
          {/* R10 — once one or more batches have closed, the Expected
              labels surface what's still owed to the JC (planned minus
              already-produced) instead of the JC-level total, so the
              operator targeting batch N+1 sees the right ceiling. The
              backend body still POSTs the JC-level expected via
              `fg_expected_kg` / `fg_expected_units` (server-side
              accounting math unchanged). */}
          <KV
            label={batchRollup.closedCount > 0 ? "FG Remaining Units" : "FG Expected Units"}
            value={remainingExpectedUnits != null ? String(remainingExpectedUnits) : "—"}
          />
          <KV
            label={batchRollup.closedCount > 0 ? "FG Remaining Kg" : "FG Expected Kg"}
            value={remainingExpectedKg != null ? fmtKg(remainingExpectedKg) : "—"}
          />
          <KV label="RM Issued (kg)"    value={fmtKg(rmIssuedKg)} />
        </dl>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          {boxFg && boxUnitWt > 0 ? (
            <CalculatedFigure label="FG Actual Units" value={fgActualUnits} note="from the boxes' weight" />
          ) : (
            <FormNumber label="FG Actual Units" value={fgActualUnits} onChange={onChangeUnits} disabled={inputsDisabled} highlight={acctRed("output_qty_units")} />
          )}
          {boxFg ? (
            // The boxes on Boxes printing ARE the batch's output: their total is
            // FG kg, not a second figure to type and keep within ±0.5 kg of them.
            <CalculatedFigure
              label="FG Actual Kg"
              value={`${qtyText(boxFg.kg)} kg`}
              note={`from ${boxFg.boxes} ${boxFg.boxes === 1 ? "box" : "boxes"} on Boxes printing — change a box's weight there`}
            />
          ) : (
            <FormNumber label="FG Actual Kg"    value={fgActualKg}    onChange={onChangeFgActualKg}    disabled={inputsDisabled} highlight={acctRed("output_qty")} />
          )}
        </div>
        {isProducerStage && calcApplies && !boxFg && selectedBatchId != null ? (
          <p className="-mt-2 mb-4 text-[11px] text-[var(--text-muted)]">
            FG kg follows this batch&apos;s boxes once it has any — box it before or after you
            save; boxes added after the save raise FG out of the process loss.{" "}
            <button
              type="button"
              onClick={() => onJumpToBoxes(selectedBatchId)}
              className="text-[var(--aws-link)] font-semibold hover:underline"
            >
              Open Boxes printing
            </button>
          </p>
        ) : null}

        {/* SFG output + process loss per process (and per raw material where the
            process keeps materials apart). Its totals fill Process Loss and —
            when the last step makes this card's output and no boxes do — FG
            Actual Kg; the page's own Save stores them as before. */}
        <OutputBreakdown
          jcId={detail.job_card_id}
          batchId={selectedBatchId}
          disabled={inputsDisabled}
          fgFromBoxes={!!boxFg}
          reloadKey={detail}
          onApplied={(totals) => {
            onChangeProcessLoss(String(totals.loss_kg));
            if (totals.fg_kg != null && !boxFg) onChangeFgActualKg(String(totals.fg_kg));
          }}
        />

        {/* Slice 5: SFG inventory picker — only on a consuming stage (this JC
            doesn't produce SFG) that has an SFG#### to issue (chain input_code
            or an SFG bom_line). Lists the WIP batches its upstream stage made. */}
        {(() => {
          const isProducer = ["SFG", "WIP"].includes((detail.output_kind ?? "").toUpperCase());
          if (isProducer) return null;
          const sfgArticle = articles.find((a) => a.item_type === "SFG" || a.item_type === "WIP");
          const sfgCode = detail.input_code || sfgArticle?.material_sku_name || null;
          if (!sfgCode) return null;
          const sfgKey = sfgArticle
            ? (sfgArticle.bom_line_id != null ? `b${sfgArticle.bom_line_id}` : `n${sfgArticle.material_sku_name}`)
            : null;
          return (
            <div className="mb-4">
              <SfgInventoryPicker
                sfgCode={sfgCode}
                displayName={packingName(sfgCode)}
                entity={detail.entity}
                onUse={sfgKey ? (qty) => { markSectionDirty("consumption"); setConsumption((c) => ({ ...c, [sfgKey]: String(qty) })); } : undefined}
              />
            </div>
          );
        })()}

        {/* Carried-in SFG — the opening input of every stage after the first.
            READ-ONLY by design: carried_in_kg already enters the conservation
            identity as (rm_issued + carried_in) — see the summary memo above
            and jc_accounting_v2.save_accounting. Re-entering it as a
            consumption row would double-count it (Slice-5 review #4). */}
        {hasCarriedIn ? (
          <div className="mb-4 px-3 py-2 rounded border border-[var(--border-subtle,#e4e6eb)] bg-[var(--bg-subtle,#fafbfc)]">
            <div className="text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
              Carried in from previous stage
            </div>
            <div className="text-[13px] text-[var(--text-primary)] mt-0.5">
              {/* Distinguish "nothing has arrived yet" from a real zero — a bare
                  0.00 kg on an unstarted stage reads as a broken calculation. */}
              {carriedInKg > 0 ? fmtKg(carriedInKg) : (
                <span className="text-[var(--text-muted)] italic">
                  Awaiting dispatch from the previous stage
                </span>
              )}
              {detail.input_code ? (
                <span className="text-[11px] text-[var(--text-success)] font-medium ml-2" title={`SFG ${detail.input_code}`}>
                  {packingName(detail.input_code)}
                </span>
              ) : null}
            </div>
            {carriedInKg > 0 ? (
              <div className="text-[11px] text-[var(--text-muted)] italic mt-0.5">
                Counted as this stage&apos;s opening input — do not re-enter it below.
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Material Consumption — one row per BOM article consumed at THIS stage */}
        <SubsectionLabel>Material Consumption</SubsectionLabel>
        {pmViaTerminalOnly && visiblePmArticles.length > 0 ? (
          <p className="text-[11px] text-[var(--aws-warning,#8a5e10)] italic mb-2">
            Packaging material is listed here because this is the final stage of
            the chain — its process name ({detail.process_name || "—"}) doesn&apos;t
            identify it as a packing step. Rename the route step if that&apos;s wrong.
          </p>
        ) : null}
        {articles.length === 0 ? (
          <EmptyHint>No BOM articles attached to this job card.</EmptyHint>
        ) : visibleArticles.length === 0 ? (
          <EmptyHint>
            {hasCarriedIn
              ? `This stage runs on the ${packingName(detail.input_code) || "SFG"} carried in above — no raw material is consumed here by default. Add one below if this stage does consume it.`
              : "No material from this BOM is consumed at this stage."}
          </EmptyHint>
        ) : (
          /* Two layouts, ONE data source (consumptionRows above).

             md and up keeps the table: the scanned figure only means something
             read against the quantity beside it, and a div-grid cannot express
             that pairing to a screen reader.

             Below md the same five columns forced sideways scrolling on a
             phone, so each material becomes a card instead. `hidden md:block`
             / `md:hidden` keep exactly one of the two in the DOM's
             accessibility tree, so the quantity inputs are never announced —
             or tabbed through — twice. */
          <div className="mb-4">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <caption className="sr-only">
                  Material consumption for this stage: scanned quantity issued, and the quantity consumed.
                </caption>
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-[var(--text-muted)] border-b border-[#e5e7eb]">
                    <th scope="col" className="py-1.5 pr-3 font-medium">Material</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium whitespace-nowrap">Issued (scanned)</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium whitespace-nowrap">Qty consumed</th>
                    <th scope="col" className="py-1.5 pr-3 font-medium">UoM</th>
                    <th scope="col" className="py-1.5 font-medium">Variance</th>
                  </tr>
                </thead>
                <tbody>
                  {consumptionRows.map((r) => (
                    <tr key={r.key} className="border-b border-[#f1f1f1] align-top">
                      <th scope="row" className="py-2 pr-3 font-normal text-left max-w-[260px]">
                        <ConsumptionMaterialLabel row={r} className="block truncate text-[var(--text-primary)]" />
                      </th>
                      <td className="py-2 pr-3 whitespace-nowrap text-[12px]">
                        <ConsumptionIssuedText row={r} />
                      </td>
                      <td className="py-2 pr-3">
                        {consQtyInput(r, "w-[120px]")}
                      </td>
                      <td className="py-2 pr-3 text-[11px] text-[var(--text-muted)]">{r.article.uom}</td>
                      <td className="py-2">
                        {consVariance(r)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phone: one card per material, nothing off-screen sideways. The
                list carries the accessible structure the table gets from its
                caption and th/scope — a named list, each card labelled by the
                material it is for. */}
            <ul
              role="list"
              className="md:hidden space-y-2"
              aria-label="Material consumption for this stage"
            >
              {consumptionRows.map((r, i) => (
                <li
                  key={r.key}
                  role="listitem"
                  aria-labelledby={`jc-cons-card-${i}`}
                  className="rounded border border-[#e5e7eb] px-3 py-2.5"
                >
                  <ConsumptionMaterialLabel
                    id={`jc-cons-card-${i}`}
                    row={r}
                    className="block text-[13px] text-[var(--text-primary)] break-words"
                  />
                  <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    Issued <ConsumptionIssuedText row={r} />
                  </div>
                  {autoConsKeys.has(r.key) ? (
                    // Calculated: no input to label — a <label> here would
                    // turn a tap on its text into a tap on Edit.
                    <div className="mt-2">
                      <span className="block text-[11px] uppercase tracking-wide text-[var(--text-muted)] mb-0.5">
                        Quantity consumed
                      </span>
                      {consQtyInput(r, "w-full")}
                    </div>
                  ) : (
                    <label className="block mt-2">
                      <span className="block text-[11px] uppercase tracking-wide text-[var(--text-muted)] mb-0.5">
                        {/* Visible text is a prefix of the input's aria-label
                            ("Quantity consumed, <material>") so speech input
                            matches what is on screen — WCAG 2.5.3. The unit is
                            aria-hidden; the accessible name must stay identical
                            to the table's. */}
                        Quantity consumed<span aria-hidden="true"> ({r.article.uom})</span>
                      </span>
                      {consQtyInput(r, "w-full")}
                    </label>
                  )}
                  {/* empty:hidden — VarianceChip renders nothing on an untouched
                      line, and a bare margin would leave a gap under the input. */}
                  <div className="mt-1.5 empty:hidden">{consVariance(r)}</div>
                </li>
              ))}
            </ul>

            {/* Scanned, but nothing on this BOM claims it. Listed rather than
                dropped: a mistyped or free-text article would otherwise leave
                its line reading "—", which looks identical to "never scanned". */}
            {scanMatch.unmatched.length > 0 ? (
              <div className="mt-2 pt-2 border-t border-dashed border-[#d9d9d9]">
                <p className="text-[11px] text-[var(--aws-warning,#8a5e10)] mb-1">
                  Scanned but not on this BOM — check the article name on the scan if a line above reads “—”.
                </p>
                <ul className="text-[12px] text-[var(--text-muted)] space-y-0.5">
                  {scanMatch.unmatched.map((u) => (
                    <li key={u.article}>
                      <span className="text-[var(--text-primary)]">{u.article}</span>
                      {" · "}{fmtKg(u.net_weight)}{" · "}{u.boxes} {u.boxes === 1 ? "box" : "boxes"}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}

        {/* Pull a BOM material into THIS stage.
            The default flow is derived, not configured: stage 1 opens on RM,
            every later stage runs on the SFG carried in above. This selector is
            the exception path — when a later stage really does add a raw
            material to that SFG (producing SFG2), the operator picks it here
            instead of the whole BOM being listed on every card "just in case",
            which is what let PM get booked against Sorting.

            PM is deliberately NOT offered on a non-packing stage: that is the
            hole this work closed. On a packing stage its PM is already listed,
            so nothing is lost. */}
        {addableArticles.length > 0 ? (
          <div className="mb-4">
            <div className="grid grid-cols-12 gap-2 items-center">
              <select
                className={`${inputCls} col-span-12 sm:col-span-7`}
                value=""
                onChange={(e) => {
                  const k = e.target.value;
                  if (!k) return;
                  markSectionDirty("consumption");
                  setAddedArticleKeys((prev) => new Set(prev).add(k));
                }}
                disabled={inputsDisabled}
                aria-disabled={inputsDisabled}
                aria-describedby={describedBy}
                aria-label="Add a raw material from the BOM to this stage"
              >
                <option value="">+ Use another BOM material at this stage…</option>
                {addableArticles.map((a) => {
                  const k = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
                  return (
                    <option key={k} value={k}>
                      {a.material_sku_name} ({a.item_type})
                    </option>
                  );
                })}
              </select>
              <span className="col-span-12 sm:col-span-5 text-[11px] text-[var(--text-muted)] italic">
                Adds it to the grid above. Enter a quantity and save to keep it.
              </span>
            </div>
          </div>
        ) : null}

        {/* Additives — data-keeping consumption for fully-consumed
            seasoning (Salt, Sugar, Citric Acid, Oils, etc.).  Optional;
            does NOT participate in the conservation identity. Rows
            persist to job_card_additive_consumption_v2 via the same
            POST /outputs body. */}
        <SubsectionLabel>
          Additives
          <span className="block sm:inline ml-0 sm:ml-2 text-[10px] font-normal text-[var(--text-muted)] normal-case tracking-normal">
            data-keeping · not counted in balance
          </span>
        </SubsectionLabel>
        <div className="space-y-2 mb-4">
          {additives.map((a, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-start">
              <select
                className={`${inputCls} col-span-12 sm:col-span-4`}
                value={a.sku_name}
                onChange={(e) => updateAdditive(i, {
                  sku_name: e.target.value,
                  // Drop any custom_name the moment the operator picks
                  // a real SKU so we never persist mismatched values.
                  custom_name: e.target.value === "_other" ? a.custom_name : "",
                })}
                disabled={inputsDisabled}
                aria-disabled={inputsDisabled}
                aria-describedby={describedBy}
              >
                <option value="">— Select additive —</option>
                {additiveOptions.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
                <option value="_other">Others (free-text)</option>
              </select>
              {a.sku_name === "_other" ? (
                // Global-SKU typeahead — searches all_sku via the same
                // /sku-lookup endpoint the category dropdown uses, but
                // unconstrained to the additive category list so the
                // operator can attach any registered material.  Free-
                // typed text is still preserved as a fallback for off-
                // catalog names.
                <AdditiveOtherPicker
                  value={a.custom_name}
                  onChange={(v) => updateAdditive(i, { custom_name: v })}
                  disabled={inputsDisabled}
                  className="col-span-12 sm:col-span-3"
                />
              ) : (
                <div className="hidden sm:block sm:col-span-3" />
              )}
              <input
                type="number"
                step="any"
                placeholder="Qty (kg)"
                className={`${inputCls} col-span-6 sm:col-span-2`}
                value={a.qty}
                onChange={(e) => updateAdditive(i, { qty: e.target.value })}
                onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                disabled={inputsDisabled}
                aria-disabled={inputsDisabled}
                aria-describedby={describedBy}
              />
              <input
                type="text"
                placeholder="Remarks (optional)"
                className={`${inputCls} col-span-4 sm:col-span-2`}
                value={a.remarks}
                onChange={(e) => updateAdditive(i, { remarks: e.target.value })}
                disabled={inputsDisabled}
                aria-disabled={inputsDisabled}
                aria-describedby={describedBy}
              />
              <button
                type="button"
                onClick={() => removeAdditive(i)}
                disabled={inputsDisabled}
                aria-label="Remove additive row"
                // col-span-1 was an 18 px tap target flush against Remarks, so
                // a mis-tap deleted the row. Two tracks below sm, taken back
                // from Remarks; sm and up unchanged.
                className="col-span-2 sm:col-span-1 inline-flex items-center justify-center h-9 text-[var(--aws-error)] disabled:opacity-30"
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addAdditive}
            disabled={inputsDisabled}
            className="text-[11px] text-[var(--aws-link)] hover:underline disabled:opacity-50 disabled:cursor-not-allowed"
          >
            + Add another
          </button>
        </div>

        {/* Off-Grade — dynamic rows. A blank row is always seeded so the
            operator can enter a single off-grade record without first
            clicking "+ Add another". */}
        <SubsectionLabel>Off-Grade</SubsectionLabel>
        {rejections.length === 0 ? (
          <EmptyHint>No off-grade entries. Click + Add another to record one.</EmptyHint>
        ) : (
          <div className="space-y-2 mb-2">
            {rejections.map((r, i) => (
              <div key={i} className="grid grid-cols-12 gap-2 items-start">
                <select
                  className={`${inputCls} col-span-12 sm:col-span-3`}
                  value={r.category}
                  onChange={(e) => updateRejection(i, { category: e.target.value })}
                  disabled={inputsDisabled}
                  aria-disabled={inputsDisabled}
                  aria-describedby={describedBy}
                >
                  {REJECTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {(() => {
                  const selectedValue =
                    r.bomLineId != null
                      ? `b${r.bomLineId}`
                      : (r.materialName ? `n${r.materialName}` : "");
                  // Defensive: if the saved row carries an article that
                  // no longer appears in the BOM catalog (a BOM
                  // revision dropped it, or the row was saved on a
                  // different BOM version), render an extra synthetic
                  // option so the dropdown still surfaces the saved
                  // value instead of silently falling back to
                  // "— Article —" and losing the attribution on the
                  // next save.
                  const hasSelectedInCatalog =
                    selectedValue === "" ||
                    articles.some(
                      (a) =>
                        (a.bom_line_id != null
                          ? `b${a.bom_line_id}`
                          : `n${a.material_sku_name}`) === selectedValue,
                    );
                  return (
                    <select
                      className={`${inputCls} col-span-12 sm:col-span-4`}
                      value={selectedValue}
                      onChange={(e) => {
                        const v = e.target.value;
                        const a = articles.find(
                          (x) =>
                            (x.bom_line_id != null
                              ? `b${x.bom_line_id}`
                              : `n${x.material_sku_name}`) === v,
                        );
                        updateRejection(i, {
                          bomLineId: a?.bom_line_id ?? null,
                          materialName: a?.material_sku_name ?? "",
                        });
                      }}
                      disabled={inputsDisabled}
                      aria-disabled={inputsDisabled}
                      aria-describedby={describedBy}
                    >
                      <option value="">— Article —</option>
                      {!hasSelectedInCatalog && r.materialName ? (
                        <option value={selectedValue}>
                          {r.materialName} (saved — not in current BOM)
                        </option>
                      ) : null}
                      {articles.map((a) => {
                        const v = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
                        return <option key={v} value={v}>{a.material_sku_name}</option>;
                      })}
                    </select>
                  );
                })()}
                <input
                  type="number" step="any" placeholder="Qty (kg)"
                  className={`${inputCls} col-span-6 sm:col-span-2`}
                  value={r.qty}
                  onChange={(e) => updateRejection(i, { qty: e.target.value })}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  disabled={inputsDisabled}
                  aria-disabled={inputsDisabled}
                  aria-describedby={describedBy}
                />
                <input
                  type="text" placeholder="Remarks"
                  className={`${inputCls} col-span-4 sm:col-span-2`}
                  value={r.remarks}
                  onChange={(e) => updateRejection(i, { remarks: e.target.value })}
                  disabled={inputsDisabled}
                  aria-disabled={inputsDisabled}
                  aria-describedby={describedBy}
                />
                <button
                  type="button"
                  onClick={() => removeRejection(i)}
                  disabled={inputsDisabled}
                  aria-disabled={inputsDisabled}
                  aria-describedby={describedBy}
                  className="col-span-2 sm:col-span-1 h-9 md:h-8 text-[12px] text-[var(--aws-error)] hover:underline disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Remove row"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={addRejection}
          disabled={inputsDisabled}
          aria-disabled={inputsDisabled}
          aria-describedby={describedBy}
          className="text-[12px] text-[var(--aws-link)] hover:underline mb-4 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          + Add another
        </button>

        {/* Process Loss + computed % */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
          <FormNumber label="Process Loss (kg)" value={processLoss} onChange={onChangeProcessLoss} disabled={inputsDisabled} highlight={acctRed("process_loss_qty")} />
          <div>
            <FormLabel>Process Loss %</FormLabel>
            <div className={`${inputCls} bg-[var(--surface-subtle)] flex items-center`}>
              {processLossPct != null ? `${processLossPct.toFixed(2)}%` : "—"}
            </div>
          </div>
        </div>
        <div className="mt-3">
          <FormText
            label="Process Loss Remark"
            value={processLossRemark}
            onChange={onChangeProcessLossRemark}
            disabled={inputsDisabled}
            placeholder="Reason / note for the process loss (optional)"
          />
        </div>

        {/* Extra Giveaway (EGA) — R11/C7: packing stages only.
            Consolidated capture (operator-stated): per-RM attribution is
            unknowable post-run, so the dropdown is removed and the qty
            posts as a single sentinel row to the server. */}
        {pmBearingStage ? (
          <>
            <SubsectionLabel className="mt-4">Extra Giveaway (EGA)</SubsectionLabel>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormNumber label="Qty (kg)" value={extraGiveawayQty} onChange={setExtraGiveawayQty} disabled={inputsDisabled} highlight={acctRed("extra_give_away_qty")} />
            </div>
            <p className="mt-1 text-[10px] text-[var(--text-muted)] italic">
              Consolidated across RM articles — per-material attribution isn&apos;t captured.
            </p>
          </>
        ) : (
          <p className="mt-4 text-[11px] text-[var(--text-muted)] italic">
            EGA only on packing stages.
          </p>
        )}

        {/* Dispatch to the next stage.
            This field is the decision the removed Close Batch modal used to
            carry. Completing a batch auto-dispatches downstream, and if the
            operator has no say the FULL produced qty always flows on — which
            is the legacy default, not always the truth. Blank keeps that
            default; a number sends only that much and leaves the remainder at
            this stage for a later batch or an explicit dispatch.
            Only shown when there IS a downstream JC to dispatch to. */}
        {detail.next_job_card_id ? (
          <>
            <SubsectionLabel className="mt-4">Dispatch to next stage</SubsectionLabel>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormNumber
                label="Qty (kg) — blank = all"
                value={dispatchQtyKg}
                onChange={onChangeDispatchQty}
                disabled={inputsDisabled}
              />
            </div>
            <p className="mt-1 text-[10px] text-[var(--text-muted)] italic">
              Applied when the batch is completed on save. Leave blank to send
              the whole produced quantity to the next stage.
            </p>
          </>
        ) : null}

        {/* Balance override for admins and floor managers. Rendered regardless
            of the current balance state so it is discoverable before the save
            that gets blocked, rather than only after. Needs a reason, which
            the server records on the card's Remarks. */}
        {canOverrideBalance ? (
          <div className="mt-3">
            <label className="flex items-start gap-2 text-[11px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                className="accent-[var(--aws-orange)] w-4 h-4 mt-0.5 disabled:opacity-50 disabled:cursor-not-allowed"
                checked={allowUnbalanced}
                onChange={(e) => setAllowUnbalanced(e.target.checked)}
                disabled={inputsDisabled}
              />
              <span>
                Complete even if it doesn&apos;t balance
                <span className="block text-[10px] text-[var(--text-muted)] italic">
                  Admins and floor managers. The batch closes and dispatches
                  downstream; your reason and how far off it was are recorded in
                  the job card&apos;s Remarks.
                </span>
              </span>
            </label>
            {allowUnbalanced ? (
              <label className="mt-2 block">
                <span className="block text-[11px] font-semibold text-[var(--text-primary)] mb-1">
                  Reason <span className="text-[var(--aws-error)]">*</span>
                </span>
                <input
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  disabled={inputsDisabled}
                  placeholder={`Why it can be completed anyway (at least ${MIN_REASON_LEN} characters)`}
                  className="w-full h-9 px-2 text-[16px] sm:text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e] disabled:opacity-50"
                />
                {overrideReason.trim() !== "" && cleanReason(overrideReason) == null ? (
                  <span className="block mt-1 text-[10px] text-[var(--aws-error)]">
                    At least {MIN_REASON_LEN} characters.
                  </span>
                ) : null}
              </label>
            ) : null}
          </div>
        ) : null}
      </Panel>

      {/* ── Balance Material ────────────────────────────────────────────── */}
      <Panel title="Balance Material">
        {/* R10/C6 — QC Sample subsection. Wire value is always kg; the
            g↔kg toggle is state-only (the input displays × 1000 in g mode).
            Persisted on save as a byproducts row category='control_sample'. */}
        <SubsectionLabel>QC Sample</SubsectionLabel>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <div>
            <FormLabel>Control Sample ({qcSampleDisplayUnit})</FormLabel>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="any"
                placeholder="0"
                className={inputCls}
                value={
                  // Display raw typed value in kg mode (the source of
                  // truth IS kg). Reformatting on every keystroke broke
                  // entry of values like 0.5 — toFixed(3) jumped to 0.500
                  // mid-typing and stranded the cursor. In g mode we still
                  // show integer grams (state is held as kg, so multiply
                  // by 1000 and round to integer for display).
                  //
                  // Round-trip integrity is preserved by parseFloat in
                  // onChange; we never persist the formatted view.
                  controlSampleKg === ""
                    ? ""
                    : qcSampleDisplayUnit === "kg"
                      ? controlSampleKg
                      : String(Math.round(num(controlSampleKg) * 1000))
                }
                onChange={(e) => {
                  const v = e.target.value;
                  markSectionDirty("control_sample");
                  if (v.trim() === "") {
                    setControlSampleKg("");
                    return;
                  }
                  const n = parseFloat(v);
                  if (!Number.isFinite(n)) return;
                  setControlSampleKg(
                    qcSampleDisplayUnit === "kg" ? v : String(n / 1000),
                  );
                }}
                onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                disabled={inputsDisabled}
                aria-disabled={inputsDisabled}
                aria-describedby={describedBy}
              />
              <button
                type="button"
                onClick={() =>
                  setQcSampleDisplayUnit((u) => (u === "kg" ? "g" : "kg"))
                }
                disabled={inputsDisabled}
                aria-disabled={inputsDisabled}
                aria-describedby={describedBy}
                title={`Toggle display unit (currently ${qcSampleDisplayUnit})`}
                className="h-8 px-2 rounded-[2px] text-[11px] font-semibold border border-[var(--aws-border-strong)] bg-white hover:bg-[var(--surface-subtle)] disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
              >
                g↔kg
              </button>
            </div>
            <p className="mt-1 text-[10px] text-[var(--text-muted)] italic">
              Saved as kg{qcSampleDisplayUnit === "g" && controlSampleKg !== "" ? ` — wire value ${num(controlSampleKg)} kg` : ""}.
            </p>
          </div>
        </div>

        <SubsectionLabel>Returned to store</SubsectionLabel>
        {articles.length === 0 ? (
          <EmptyHint>No BOM articles attached to this job card.</EmptyHint>
        ) : (
          <div className="space-y-2">
            {visibleRmArticles.map((a) => {
              const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
              return (
                <div key={key} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-6 sm:col-span-8 text-[13px] text-[var(--text-primary)] break-words md:truncate" title={a.material_sku_name}>
                    {a.material_sku_name} <span className={`text-[11px] ${a.item_type === "SFG" || a.item_type === "WIP" ? "text-[var(--text-success)] font-medium" : "text-[var(--text-muted)]"}`}>({a.item_type})</span>
                  </div>
                  <input
                    type="number" step="any" placeholder="0"
                    className={`${inputCls} col-span-4 sm:col-span-3`}
                    value={balance[key] ?? ""}
                    onChange={(e) => { markSectionDirty("balance"); setBalance((b) => ({ ...b, [key]: e.target.value })); }}
                    onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                    disabled={inputsDisabled}
                    aria-disabled={inputsDisabled}
                    aria-describedby={describedBy}
                  />
                  {/* One 12th of a 304 px panel is an 18 px track, and "ROLL"
                      does not fit in it — the unit was overflowing and being
                      clipped, so the operator could not tell pieces from
                      rolls. Two tracks below sm; sm and up unchanged. */}
                  <span className="col-span-2 sm:col-span-1 text-[11px] text-[var(--text-muted)] max-md:truncate" title={a.uom}>{a.uom}</span>
                </div>
              );
            })}
            {visibleRmArticles.length === 0 ? (
              <EmptyHint>
                {pmBearingStage
                  ? "No raw-material articles — see the PM section below."
                  : "No raw-material articles. This BOM carries packaging material only, which is returned on the packing / cartoning stage."}
              </EmptyHint>
            ) : null}
          </div>
        )}

        {/* PM returned to store — separate per-article accounting, in the item's
            own unit (pcs/roll/…). Packaging material never enters the kg
            mass-balance above; each PM article is counted on its own. */}
        {visiblePmArticles.length > 0 ? (
          <>
            <SubsectionLabel>Returned to store — PM (per article)</SubsectionLabel>
            <p className="text-[11px] text-[var(--text-muted)] italic mb-2">
              Packaging material is counted per article in its own unit — kept out of the kg balance.
            </p>
            <div className="space-y-2">
              {visiblePmArticles.map((a) => {
                const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
                return (
                  <div key={key} className="grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-6 sm:col-span-8 text-[13px] text-[var(--text-primary)] break-words md:truncate" title={a.material_sku_name}>
                      {a.material_sku_name} <span className="text-[11px] text-[var(--text-muted)]">(PM)</span>
                    </div>
                    <input
                      type="number" step="any" placeholder="0"
                      className={`${inputCls} col-span-4 sm:col-span-3`}
                      value={balance[key] ?? ""}
                      onChange={(e) => { markSectionDirty("balance"); setBalance((b) => ({ ...b, [key]: e.target.value })); }}
                      onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                      disabled={inputsDisabled}
                      aria-disabled={inputsDisabled}
                      aria-describedby={describedBy}
                    />
                    <span className="col-span-2 sm:col-span-1 text-[11px] text-[var(--text-muted)] max-md:truncate" title={a.uom}>{a.uom}</span>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </Panel>

      {/* ── PM Variance (R11/C7) — packing stages only ──────────────────── */}
      {pmBearingStage ? (
        <Panel title="PM Variance">
          <p className="text-[11px] text-[var(--text-muted)] italic mb-3">
            Packaging material variance categories. Each is recorded as a
            byproducts row with the chosen unit (no kg — PM is always counted).
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {PM_VARIANCE_CATEGORIES.map((cat) => {
              const row = pmVariance[cat.key] ?? { qty: "", uom: "PCS" };
              return (
                <div key={cat.key}>
                  <FormLabel>{cat.label}</FormLabel>
                  <input
                    type="number"
                    step="any"
                    placeholder="0"
                    className={`${inputCls} mb-1`}
                    value={row.qty}
                    onChange={(e) =>
                      setPmVariance((s) => ({
                        ...s,
                        [cat.key]: { qty: e.target.value, uom: row.uom },
                      }))
                    }
                    onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                    disabled={inputsDisabled}
                    aria-disabled={inputsDisabled}
                    aria-describedby={describedBy}
                  />
                  <select
                    className={inputCls}
                    value={row.uom}
                    onChange={(e) =>
                      setPmVariance((s) => ({
                        ...s,
                        [cat.key]: { qty: row.qty, uom: e.target.value },
                      }))
                    }
                    disabled={inputsDisabled}
                    aria-disabled={inputsDisabled}
                    aria-describedby={describedBy}
                  >
                    {PM_VARIANCE_UOMS.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </Panel>
      ) : null}

      {/* ── Accounting Summary ──────────────────────────────────────────── */}
      <AccountingSummaryCard
        summary={summary}
        materialRows={materialSummaryRows}
        additiveRows={additiveSummaryRows}
        perBatchSummaries={perBatchSummaries}
        totalSummary={totalSummary}
        selectedBatchId={selectedBatchId}
        detail={detail}
        onReload={reloadAll}
      />

      <FormFooter
        feedback={feedback}
        submitting={submitting}
        submitLabel={submitLabel}
        // C3-MED-6 — disable on lock OR submit. FormFooter ORs with
        // `submitting` internally too but passing the merged flag keeps
        // the aria-describedby story consistent with the inputs above.
        disabled={inputsDisabled}
        // The separate "Close Batch" button is GONE. Saving the output is
        // now the last step and is what completes the batch — see the
        // completion call at the end of the save handler, which posts
        // complete_batch to the same /outputs endpoint once the
        // accounting summary has established the authoritative
        // is_balanced. One action, one transaction, no way to record a
        // batch's output and then forget to close it.
      />
    </form>
  );
}

// R11/C7 — `isFinalStageJc` was retired; EGA now keys on the PM-bearing
// stage check (`isPmStageJc`) so non-final packing stages also accept
// extra-giveaway entries, and final non-packing stages don't.

// ── C5: Accounting Summary card + variance chip ──────────────────────────
//
// SummaryCard mirrors the server's R9 persisted summary row (process_loss_pct,
// invisible_loss_pct, total_loss_pct, other_loss_pct, rejection / off-grade
// pct, balance_difference qty + %, is_balanced). When unbalanced beyond the
// 0.5 % tolerance, a red banner urges the operator to resolve before closing.
//
// Responsive: single column on mobile (< sm), two columns at sm:, three at lg:.
// Status banner spans the full grid on every viewport.

/** One RM/PM line of the Accounting Summary table.
 *
 *  Only these four measures exist per material; everything else on the summary
 *  (FG output, process loss, EGA, the percentages, the balance verdict) is a
 *  batch-level scalar and is rowspan'd across the rows rather than repeated,
 *  which also avoids implying a PM line contributed to a mass loss it is
 *  explicitly excluded from (see SummaryCardData.rmConsumedKg).
 *
 *  `uom` is the BOM article's own unit, so a pouch reads in pcs and a raw
 *  material in kg. Balance Material only became unit-aware with migration 094 —
 *  before that the column was qty_kg with no unit recorded. */
type MaterialSummaryRow = {
  key: string;
  name: string;
  itemType: string;
  uom: string;
  /** consumed / returned / off-grade / control-sample, in `uom` units. */
  consumed: number;
  balance: number;
  offgrade: number;
  ctrlSample: number;
};

/** An additive line in the Accounting Summary table.
 *
 *  Additives are neither RM nor PM — they are a separate list with no BOM
 *  article — so they get their own rows beneath the material block rather than
 *  being folded into one. They carry no unit in the form (AdditiveRow has only
 *  `qty`, written to qty_kg), so they read in kg until the UI captures one;
 *  migration 094 gives the column somewhere to put it. They are also excluded
 *  from the conservation identity by design, hence the marker in the header. */
type AdditiveSummaryRow = { key: string; name: string; qty: number };

type SummaryCardData = {
  /** RM consumption mass (kg). Prefers canonical (rm_issued +
   *  carried_in) when the indent flow ran; falls back to sum of typed
   *  RM consumption_lines when the operator entered values directly.
   *  PM rows are NEVER counted — they're packaging, not RM-to-FG mass.
   *  Drives the "RM Consumed" KV and the balance-difference denominator. */
  rmConsumedKg: number;
  fgOutKg: number;
  /** EGA qty (kg).  Operator's typed value when present, otherwise
   *  reconstructed from the server's ega_loss_pct × total_input fallback.
   *  Mirrors the egaAbsKg value used by the conservation identity so the
   *  card and the balance check stay in lock-step. */
  egaKg: number;
  /** Additives consumption total (kg).  Display-only — flagged in the
   *  summary as a "data-keeping" loss bucket that does NOT feed the
   *  conservation identity (additives are 100 % consumed by intent, so
   *  they would otherwise create artificial imbalance). */
  additivesKg: number;
  lossKg: number;
  balTotal: number;
  offgradeTotal: number;
  ctrlSample: number;
  processLossPct: number | null;
  /** EGA Loss % anchored on FG output. Server emits ega_loss_pct
   *  against total_input; we prefer the server value when present,
   *  otherwise reconstruct on FG-output basis to match the rest of
   *  the local preview. */
  egaLossPct: number | null;
  invisibleLossPct: number | null;
  totalLossPct: number | null;
  offgradePct: number | null;
  balanceDiff: number | null;
  balanceDiffPct: number | null;
  isBalanced: boolean | null;
  /** Closure tolerance (%-units). Server stores 0.001 = 0.1 %; we
   *  surface it as a number like 0.10 so the SummaryCard can render
   *  "Tolerance: 0.10 %" alongside Is Balanced. */
  tolerancePct: number;
  /** How far off (kg) still counts as balanced for this input — the
   *  server's rule (job-card-balance.ts); null when there's no difference
   *  to judge. Shown beside "Not balanced" so the gap is plain. */
  allowedKg: number | null;
  /** Which input source the balance check is using. "indent" =
   *  canonical rm_issued + carried_in. "consumption" = operator-typed
   *  sum of RM consumption_lines (fallback when no indent). "none" =
   *  insufficient data, balance check skipped. */
  inputBasis: "indent" | "consumption" | "none";
};

// Deterministic DD Mon YYYY for a batch_date ('YYYY-MM-DD' string). Avoids
// locale/timezone-dependent Date formatting. Returns "—" when absent.
const _BATCH_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtBatchDate(d: string | null | undefined): string {
  if (!d) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d));
  if (!m) return String(d);
  const mi = parseInt(m[2], 10) - 1;
  return mi >= 0 && mi <= 11 ? `${m[3]} ${_BATCH_MONTHS[mi]} ${m[1]}` : String(d);
}

// R10 — KV grid + percentages strip extracted from AccountingSummaryCard
// so the TOTAL roll-up and each per-batch collapsible can share the same
// layout. Pure presentational — `summary` is the only input.
// Accounting Summary as a table: one row per RM/PM, with the batch-level
// measures rowspan'd down the side.
//
// WHY ROWSPAN RATHER THAN REPEATING THE VALUE
// Only four of these measures exist per material — consumed, returned
// (balance), off-grade and control sample. FG output, process loss, EGA, the
// additive total, the five percentages and the balance verdict are properties of
// the BATCH. Repeating a batch figure on every material row would read as though
// each material contributed that amount, which is wrong in general and
// especially wrong for PM: packaging is explicitly excluded from the mass
// balance (SummaryCardData.rmConsumedKg). A spanned cell says "this belongs to
// the batch, not the row" without a word of explanation.
//
// Rows after the first legitimately contain FEWER <td>s — the spanned cells from
// row 0 already occupy those grid slots. That is how rowspan works; it is not a
// missing cell.
function SummaryTable({ summary, rows, additives }:
                      { summary: SummaryCardData; rows: MaterialSummaryRow[];
                        additives: AdditiveSummaryRow[] }) {
  // Batch-level cells span BOTH blocks — the RM/PM rows and the additive rows
  // beneath them — because they describe the batch, not any one line.
  const n = rows.length + additives.length;
  const th = "py-1.5 px-2 font-medium text-left whitespace-nowrap";
  const td = "py-1.5 px-2 whitespace-nowrap align-top";
  // Sixteen nowrap columns never fold into a phone, so below md this renders
  // cards instead (the phone block below); the table is md and up. The pinned
  // Material column (`sticky md:static`) is a leftover of the phone scroller
  // and does nothing from md up. The separator is a box-shadow rather than a
  // border because borders on a border-collapse table belong to the table,
  // not the cell, and scroll away with it.
  // No background here on purpose: the caller supplies it, because an
  // additive row is #fcfcfd and a "bg-white" baked in would win over it
  // (Tailwind resolves two background utilities by stylesheet order, where
  // the named colour lands after the arbitrary one).
  const pinned = "sticky md:static left-0 shadow-[1px_0_0_0_var(--aws-border)] md:shadow-none";
  // A fixed track below md so the pinned pane cannot change width mid-scroll;
  // from md up the column sizes itself exactly as before (max 220px).
  const pinTrack = "w-[150px] min-w-[150px] max-w-[150px] md:w-auto md:min-w-0 md:max-w-[220px]";
  const spanCell = "py-1.5 px-2 whitespace-nowrap align-top bg-[var(--aws-bg-tint,#fbfbfb)] border-l border-[#ededed]";
  const qty = (v: number, uom: string) => (
    <span>
      {fmtNum(v)}
      <span className="text-[10px] text-[var(--text-muted)] ml-1">{uom || "—"}</span>
    </span>
  );
  const kg = (v: number) => (
    <span>
      {fmtNum(v)}<span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span>
    </span>
  );
  return (
    <div className="mb-3">
      {/* Phone: the batch's figures as a grid, then one card per material with
          the four figures that are its own — sixteen columns scrolled sideways
          on a 360 px screen (2026-10-26). md and up keep the table below. */}
      <div className="md:hidden space-y-3">
        <SummaryGrid summary={summary} />
        <ul role="list" className="space-y-2" aria-label="Accounting summary per material">
          {rows.map((m) => (
            <li key={m.key} role="listitem" className="rounded border border-[#e5e7eb] px-3 py-2">
              <div className="text-[13px] text-[var(--text-primary)] break-words">
                {m.name}{" "}
                <span className={`text-[10px] ${m.itemType === "SFG" || m.itemType === "WIP" ? "text-[var(--text-success)] font-medium" : "text-[var(--text-muted)]"}`}>
                  ({m.itemType})
                </span>
              </div>
              <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                {([["Consumed", m.consumed], ["Returned", m.balance], ["Off-grade", m.offgrade], ["Control sample", m.ctrlSample]] as const)
                  .map(([label, v]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">{label}</dt>
                      <dd className="tabular-nums text-[var(--text-primary)]">{qty(v, m.uom)}</dd>
                    </div>
                  ))}
              </dl>
            </li>
          ))}
          {additives.map((a) => (
            <li key={a.key} role="listitem" className="rounded border border-[#e5e7eb] bg-[#fcfcfd] px-3 py-2 flex items-baseline justify-between gap-3">
              <span className="text-[13px] text-[var(--text-primary)] break-words">
                {a.name} <span className="text-[10px] text-[var(--text-muted)]">(Additive, data only)</span>
              </span>
              <span className="shrink-0 tabular-nums text-[12px]">{kg(a.qty)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-[12px] border-collapse">
          <caption className="sr-only">
            Accounting summary. One row per raw and packaging material; batch-level
            figures span all rows.
          </caption>
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-[var(--text-muted)] border-b border-[var(--aws-border)]">
              <th scope="col" className={`${th} ${pinned} ${pinTrack} z-20 bg-white`}>Material</th>
              <th scope="col" className={th}>RM Consumed</th>
              <th scope="col" className={th}>FG Output</th>
              <th scope="col" className={th}>Process Loss</th>
              <th scope="col" className={th}>Extra Giveaway (EGA)</th>
              <th scope="col" className={th}>Balance Material</th>
              <th scope="col" className={th}>Off-grade Total</th>
              <th scope="col" className={th}>Control Sample</th>
              <th scope="col" className={th}>Additives</th>
              <th scope="col" className={th}>Process Loss %</th>
              <th scope="col" className={th}>EGA Loss %</th>
              <th scope="col" className={th}>PL+EGA Loss %</th>
              <th scope="col" className={th}>Off-grade %</th>
              <th scope="col" className={th}>Total Loss %</th>
              <th scope="col" className={th}>Is Balanced</th>
              <th scope="col" className={th}>Balance Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m, i) => (
              <tr key={m.key} className="border-b border-[#f2f2f2]">
                <th scope="row" className={`py-1.5 px-2 font-normal text-left ${pinned} ${pinTrack} z-10 bg-white`}>
                  <span className="block truncate text-[var(--text-primary)]" title={m.name}>
                    {m.name}{" "}
                    <span className={`text-[10px] ${m.itemType === "SFG" || m.itemType === "WIP" ? "text-[var(--text-success)] font-medium" : "text-[var(--text-muted)]"}`}>
                      ({m.itemType})
                    </span>
                  </span>
                </th>
                <td className={td}>{qty(m.consumed, m.uom)}</td>
                {i === 0 ? <td className={spanCell} rowSpan={n}>{kg(summary.fgOutKg)}</td> : null}
                {i === 0 ? <td className={spanCell} rowSpan={n}>{kg(summary.lossKg)}</td> : null}
                {i === 0 ? <td className={spanCell} rowSpan={n}>{kg(summary.egaKg)}</td> : null}
                <td className={td}>{qty(m.balance, m.uom)}</td>
                <td className={td}>{qty(m.offgrade, m.uom)}</td>
                <td className={td}>{qty(m.ctrlSample, m.uom)}</td>
                {/* per-row now: each additive has its own row beneath */}
                <td className={td}><span className="text-[var(--text-muted)]">—</span></td>
                {i === 0 ? <td className={spanCell} rowSpan={n}>{lossPctChip(summary.processLossPct, 1.5)}</td> : null}
                {i === 0 ? <td className={spanCell} rowSpan={n}>{lossPctChip(summary.egaLossPct, 1.0)}</td> : null}
                {i === 0 ? <td className={spanCell} rowSpan={n}>{lossPctChip(summary.invisibleLossPct, 2.5)}</td> : null}
                {i === 0 ? <td className={spanCell} rowSpan={n}>{lossPctChip(summary.offgradePct, 1.0)}</td> : null}
                {i === 0 ? <td className={spanCell} rowSpan={n}>{lossPctChip(summary.totalLossPct, 3.0)}</td> : null}
                {i === 0 ? (
                  <td className={spanCell} rowSpan={n}>
                    {summary.isBalanced == null ? (
                      <span className="text-[var(--text-muted)]">—</span>
                    ) : (
                      <span className={summary.isBalanced ? "text-[#1d8102] font-semibold" : "text-[#b1361e] font-semibold"}>
                        {summary.isBalanced ? "✓ Balanced" : "✗ Not balanced"}
                      </span>
                    )}
                    {summary.isBalanced === false && summary.balanceDiff != null && summary.allowedKg != null ? (
                      <span className="block text-[10px] font-normal text-[#b1361e] mt-0.5">
                        Off by {Math.abs(summary.balanceDiff).toFixed(3)} kg · {summary.allowedKg.toFixed(3)} kg allowed
                      </span>
                    ) : null}
                  </td>
                ) : null}
                {i === 0 ? (
                  <td className={spanCell} rowSpan={n}>
                    {summary.balanceDiff == null ? (
                      <span className="text-[var(--text-muted)]">—</span>
                    ) : (
                      <span className={summary.isBalanced === false ? "text-[#b1361e] font-semibold" : ""}>
                        {kg(summary.balanceDiff)}
                        {summary.balanceDiffPct != null ? (
                          <span className="text-[10px] text-[var(--text-muted)] ml-1">
                            ({fmtNum(summary.balanceDiffPct)}%)
                          </span>
                        ) : null}
                      </span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
            {additives.map((a) => (
              <tr key={a.key} className="border-b border-[#f2f2f2] bg-[#fcfcfd]">
                <th scope="row" className={`py-1.5 px-2 font-normal text-left ${pinned} ${pinTrack} z-10 bg-[#fcfcfd]`}>
                  <span className="block truncate text-[var(--text-primary)]" title={a.name}>
                    {a.name} <span className="text-[10px] text-[var(--text-muted)]">(Additive)</span>
                  </span>
                </th>
                {/* An additive is not consumed from the BOM, returned, rejected
                    or sampled — those columns have no meaning on this row. */}
                <td className={td}><span className="text-[var(--text-muted)]">—</span></td>
                <td className={td}><span className="text-[var(--text-muted)]">—</span></td>
                <td className={td}><span className="text-[var(--text-muted)]">—</span></td>
                <td className={td}><span className="text-[var(--text-muted)]">—</span></td>
                <td className={td} title="Data only — not part of the conservation identity.">
                  {kg(a.qty)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {additives.length > 0 ? (
        <p className="mt-1 text-[10px] text-[var(--text-muted)]">
          Additives are recorded for data only and sit outside the balance
          check. The form captures no unit for them yet, so they read in kg.
        </p>
      ) : null}
    </div>
  );
}

function SummaryGrid({ summary, materialRows, additiveRows }:
                     { summary: SummaryCardData; materialRows?: MaterialSummaryRow[];
                       additiveRows?: AdditiveSummaryRow[] }) {
  // Per-material table when the breakdown is available (the TOTAL roll-up);
  // the KV layout below still serves each per-batch collapsible, whose
  // per-material state does not exist in the form.
  if (materialRows && materialRows.length > 0) {
    return <SummaryTable summary={summary} rows={materialRows}
                         additives={additiveRows ?? []} />;
  }
  return (
    <>
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8 gap-x-3 sm:gap-x-4 gap-y-3 mb-3">
        <KV label="RM Consumed"
            value={<span><span>{fmtNum(summary.rmConsumedKg)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>} />
        <KV label="FG Output"
            value={<span><span>{fmtNum(summary.fgOutKg)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>} />
        <KV
          label={
            <span className="block leading-tight">
              Process Loss
              <span className="block text-[8px] normal-case font-normal text-[var(--text-muted)] tracking-normal mt-0">
                incl. wastage
              </span>
            </span>
          }
          value={<span><span>{fmtNum(summary.lossKg)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>}
        />
        <KV label="Extra Giveaway (EGA)"
            value={<span><span>{fmtNum(summary.egaKg)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>} />
        <KV label="Balance Material"
            value={<span><span>{fmtNum(summary.balTotal)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>} />
        <KV label="Off-grade Total"
            value={<span><span>{fmtNum(summary.offgradeTotal)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>} />
        <KV label="Control Sample"
            value={<span><span>{fmtNum(summary.ctrlSample)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>} />
        <KV
          label={
            <span className="block leading-tight">
              Additives
              <span className="block text-[8px] normal-case font-normal text-[var(--text-muted)] tracking-normal mt-0">
                data only · not in balance
              </span>
            </span>
          }
          value={<span><span>{fmtNum(summary.additivesKg)}</span><span className="text-[10px] text-[var(--text-muted)] ml-1">kg</span></span>}
        />
      </dl>
      <dl className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-3 sm:gap-x-4 gap-y-3 pt-3 border-t border-[var(--aws-border)]">
        <KV label="Process Loss %"      value={lossPctChip(summary.processLossPct, 1.5)} />
        <KV label="EGA Loss %"          value={lossPctChip(summary.egaLossPct,     1.0)} />
        <KV label="PL+EGA Loss %"       value={lossPctChip(summary.invisibleLossPct, 2.5)} />
        <KV label="Off-grade %"         value={lossPctChip(summary.offgradePct,    1.0)} />
        <KV label="Total Loss %"        value={lossPctChip(summary.totalLossPct,   3.0)} />
      </dl>
    </>
  );
}

function AccountingSummaryCard({
  summary,
  materialRows,
  additiveRows,
  perBatchSummaries,
  totalSummary,
  selectedBatchId,
  detail,
  onReload,
}: {
  /** Live summary for the currently-selected batch (reflects unsaved
   *  form edits). Retained for backwards-compat with the legacy single-
   *  summary header chip; the new layout reads from totalSummary instead. */
  summary: SummaryCardData;
  /** One row per RM/PM for the summary table. Only the selected batch's
   *  per-material breakdown exists in form state, so the other batches'
   *  collapsibles fall back to the KV layout. */
  materialRows?: MaterialSummaryRow[];
  additiveRows?: AdditiveSummaryRow[];
  /** One entry per batch (selected batch's entry uses the live summary
   *  so unsaved edits surface in its collapsible). Drives the per-batch
   *  collapsible sections rendered below the TOTAL. */
  perBatchSummaries: { batch: BatchRow; summary: SummaryCardData }[];
  /** Sum across batches, recomputed from perBatchSummaries (so the
   *  selected batch's live edits also propagate into the total). */
  totalSummary: SummaryCardData;
  selectedBatchId: number | null;
  /** Full JC detail + reload — passed to the embedded BatchBand, which owns
   *  the batchwise table + Open/Close batch controls (moved here from the
   *  former top-of-page band) and the /batches open + close wiring. */
  detail: JobCardDetail;
  onReload: () => void;
}) {
  // R10 — header headlines now describe the TOTAL across batches so the
  // operator sees the JC-wide balance status. Per-batch is_balanced /
  // balance_difference stay inside each collapsible section.
  void summary;
  const unbalanced = totalSummary.isBalanced === false;
  const balanceDiffAbs = totalSummary.balanceDiff != null ? Math.abs(totalSummary.balanceDiff) : 0;

  // Render the headline IS BALANCED chip with a tick / cross glyph.
  // R10 — driven by totalSummary (across all batches), not the
  // previously-passed `summary` (which was selected-batch only).
  const renderBalancedChip = (s: SummaryCardData) =>
    s.isBalanced == null ? (
      <span className="text-[var(--text-muted)]">—</span>
    ) : s.isBalanced ? (
      <span className="inline-flex items-center gap-1 text-[var(--text-success)] font-semibold">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="currentColor">
          <path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" />
        </svg>
        Balanced
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-[var(--aws-error)] font-semibold">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="currentColor">
          <path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
        </svg>
        Not balanced
      </span>
    );

  const renderHeadlines = (s: SummaryCardData, unbalancedForHeader: boolean) => (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 sm:gap-x-4 gap-y-3 mb-3 pb-3 border-b border-[var(--aws-border)]">
      <KV label="Is Balanced" value={renderBalancedChip(s)} />
      <KV
        label="Balance Difference"
        value={
          s.balanceDiff == null
            ? (
              <span className="text-[var(--text-muted)] italic text-[11px]">
                no input recorded
              </span>
            )
            : (
              <span className={unbalancedForHeader ? "text-[var(--aws-error)] font-semibold" : ""}>
                {s.balanceDiff.toFixed(2)} kg
                {s.balanceDiffPct != null ? (
                  <span className="text-[var(--text-muted)] ml-1 font-normal">
                    ({s.balanceDiffPct.toFixed(2)}%)
                  </span>
                ) : null}
              </span>
            )
        }
      />
    </dl>
  );

  return (
    <Panel title="Accounting Summary">
      {unbalanced ? (
        <div
          role="alert"
          className={[
            "mb-3 rounded-md border px-3 py-2 sm:px-4 sm:py-3",
            "bg-[#fdf3f1] border-[#f0c7be] text-[#b1361e]",
            "text-[13px]",
          ].join(" ")}
        >
          <span className="font-semibold">
            Total unbalanced by {balanceDiffAbs.toFixed(2)} kg
          </span>
          {totalSummary.balanceDiffPct != null ? (
            <span className="ml-1">({totalSummary.balanceDiffPct.toFixed(2)}%)</span>
          ) : null}
          <span className="ml-1">— resolve before closing this job card.</span>
        </div>
      ) : null}

      {/* ── Batchwise output + controls (R13) — the batch status, Open/Close
          buttons, close modal, and the per-batch produced / RM / EGA table,
          moved here from the former top-of-page band. BatchBand owns the
          /batches fetch and the /batches/open + /batches/{id}/close wiring. */}
      <div className="mb-3 pb-3 border-b border-[var(--aws-border)]">
        <BatchBand detail={detail} onReload={onReload} />
      </div>

      {/* ── TOTAL roll-up (R10) — always visible, non-collapsible.
          Headlines (Is Balanced / Balance Difference) + the same KV grid
          + percentages strip used per batch below. The operator sees the
          JC-wide aggregate at a glance without expanding any batch. */}
      <div className="mb-3 pb-3 border-b border-[var(--aws-border)]">
        <div className="text-[10px] uppercase tracking-wide font-semibold text-[var(--text-muted)] mb-2">
          Total · across {perBatchSummaries.length}{" "}
          {perBatchSummaries.length === 1 ? "batch" : "batches"}
        </div>
        {renderHeadlines(totalSummary, unbalanced)}
        <SummaryGrid summary={totalSummary} materialRows={materialRows} additiveRows={additiveRows} />
      </div>

      {/* ── Per-batch collapsible sections (R10).  Each batch's saved
          metrics get their own card; the currently-selected batch
          starts expanded (so the operator sees the one they're editing),
          others start collapsed. Closed batches surface BatchRow
          snapshot values; the open batch surfaces the LIVE form state
          (substituted in perBatchSummaries upstream). */}
      {perBatchSummaries.map(({ batch, summary: bs }) => {
        const isSelected = batch.batch_id === selectedBatchId;
        const batchUnbalanced = bs.isBalanced === false;
        return (
          <details
            key={batch.batch_id}
            open={isSelected}
            className="mb-2 border border-[var(--aws-border)] rounded-md"
          >
            {/* Below md the three children wrap: the timestamps drop to
                their own line (order-last) so the batch name and the
                Balanced chip share the first one, instead of every child
                shrinking to min-content at once and pushing the chip past
                the panel edge, where it is clipped. Every class here is
                scoped below md, so md and up keeps the single nowrap line
                it has today — including the long-label overflow. */}
            <summary className="cursor-pointer select-none px-3 py-3 sm:py-2 text-[12px] font-semibold text-[var(--text-primary)] flex flex-wrap md:flex-nowrap items-center gap-x-2 gap-y-1 hover:bg-[var(--aws-bg-tint)]">
              <span className="max-md:min-w-0 max-md:break-words" title={batchLabel(batch)}>{batchLabel(batch)}</span>
              <span className="w-full order-last sm:order-none sm:w-auto text-[10px] font-normal text-[var(--text-muted)]">
                · {batch.status}
                {batch.opened_at_ist ? ` · opened ${batch.opened_at_ist}` : ""}
                {batch.closed_at_ist ? ` · closed ${batch.closed_at_ist}` : ""}
              </span>
              {bs.isBalanced != null ? (
                <span
                  className={[
                    "ml-auto max-md:shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded",
                    bs.isBalanced
                      ? "bg-[#eaf6ed] text-[#1d8102]"
                      : "bg-[#fdf3f1] text-[#b1361e]",
                  ].join(" ")}
                  title={!bs.isBalanced && bs.balanceDiff != null && bs.allowedKg != null
                    ? `Off by ${Math.abs(bs.balanceDiff).toFixed(3)} kg · ${bs.allowedKg.toFixed(3)} kg allowed`
                    : undefined}
                >
                  {bs.isBalanced
                    ? "Balanced"
                    : bs.balanceDiff != null
                      ? `Not balanced · off by ${Math.abs(bs.balanceDiff).toFixed(3)} kg`
                      : "Not balanced"}
                </span>
              ) : null}
            </summary>
            <div className="px-3 pb-3 pt-2 border-t border-[var(--aws-border)]">
              {renderHeadlines(bs, batchUnbalanced)}
              <SummaryGrid summary={bs} />
            </div>
          </details>
        );
      })}
    </Panel>
  );
}

// ── Additive "Others" picker — live typeahead against /sku-lookup ─────
//
// Mounted only when the additive row has sku_name === "_other". Lets
// the operator search the global all_sku catalog (not just the curated
// additive category list) so any registered material can be tracked.
// Free-typed text is still preserved if the operator wants an off-
// catalog name — the dropdown is a suggestion, not a constraint.
function AdditiveOtherPicker({
  value, onChange, disabled, className,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [opts, setOpts] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const q = value.trim();
    if (q.length < 2) {
      setOpts([]);
      setOpen(false);
      setActive(-1);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch(
          `/api/v1/so/sku-lookup?search=${encodeURIComponent(q)}`,
        );
        if (!res.ok) return;
        const j = (await res.json()) as {
          options?: { particulars?: string[] };
        };
        const list = (j.options?.particulars ?? [])
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .slice(0, 25);
        if (cancelled) return;
        setOpts(list);
        // Auto-open only when we actually have suggestions to show —
        // avoids an empty popover hanging around on a no-match query.
        setOpen(list.length > 0);
        setActive(-1);
      } catch {
        /* network blip — leave the dropdown alone; the typed text
           remains valid as a free-text custom material name. */
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [value]);

  function pick(name: string) {
    onChange(name);
    setOpen(false);
    setActive(-1);
  }

  return (
    <div className={`relative ${className ?? ""}`}>
      <input
        type="text"
        placeholder="Search SKU…"
        className={inputCls}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => {
          if (opts.length > 0) setOpen(true);
        }}
        onBlur={() => {
          // Delay close so a mousedown on an option still fires.  The
          // ref-stored timer is cleared on unmount so a fast-typing
          // operator doesn't keep the dropdown open after the picker
          // unmounts (sku_name flipped off "_other").
          blurTimer.current = setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={(e) => {
          if (!open || opts.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(opts.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === "Enter" && active >= 0) {
            e.preventDefault();
            pick(opts[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
            setActive(-1);
          }
        }}
        disabled={disabled}
        aria-disabled={disabled}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
      />
      {open && opts.length > 0 ? (
        <ul
          role="listbox"
          // Shorter on a phone: 224px of suggestions covers the field and
          // everything under it. The Panel around this row is overflow-x-clip
          // (not -hidden), so overflow-y stays visible and the list is no
          // longer cut off at the panel's bottom edge.
          className="absolute z-10 top-full left-0 right-0 mt-0.5 max-h-40 sm:max-h-56 overflow-y-auto bg-white border border-[var(--aws-border-strong)] rounded-[2px] shadow-lg text-[12px]"
        >
          {opts.map((o, idx) => (
            <li key={o}>
              <button
                type="button"
                role="option"
                aria-selected={idx === active}
                onMouseDown={(e) => {
                  // Pre-empt blur so the click lands before the
                  // 150 ms close timer fires above.
                  e.preventDefault();
                  if (blurTimer.current) clearTimeout(blurTimer.current);
                  pick(o);
                }}
                className={[
                  "w-full text-left px-2 py-1.5 hover:bg-[var(--surface-subtle)]",
                  idx === active ? "bg-[var(--surface-subtle)]" : "",
                ].join(" ")}
              >
                {o}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function pctOrDash(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(2)}%`;
}

// Threshold-aware loss-pct chip. Returns a coloured / bold span when
// the value exceeds `threshold`, plain text otherwise. Display-only —
// the /complete closure gate uses is_balanced, not these thresholds.
//
// Caller passes the threshold in %-units (e.g. 1.5 for "1.5 %"); rule
// is strict-greater-than so a value sitting AT the threshold stays
// neutral (e.g. exactly 1.50 % Process Loss is still in band).
function lossPctChip(
  v: number | null | undefined,
  threshold: number,
): React.ReactNode {
  if (v == null || !Number.isFinite(v)) {
    return <span className="text-[var(--text-muted)]">—</span>;
  }
  const over = v > threshold;
  return (
    <span
      className={over ? "text-[var(--aws-error)] font-semibold" : ""}
      title={over ? `Exceeds operator threshold of ${threshold.toFixed(2)} %` : undefined}
    >
      {v.toFixed(2)}%
    </span>
  );
}

// VarianceChip — small two-line block per consumption row showing the baseline vs
// actual. The baseline is what was SCANNED onto the floor for this material
// when there is a scanned kg figure, and the BOM-prescribed quantity otherwise
// (lib/scanRollup's varianceBaseline picks); the chip names whichever it used,
// so "+2 kg" is never ambiguous about what it is 2 kg over.
// Colour bands (asymmetric on purpose — see framework spec C3-H4):
//   |variance%| ≤ 5  → neutral grey  (within expected operating noise)
//   diff > 0 & ≤ 15  → amber          (over-consumed, worth a look)
//   diff > 0 & > 15  → red            (over-consumed, likely needs investigation)
//   diff < 0         → neutral grey   (under-consumption is informational only)
// Under-consumption is intentionally left neutral: the operator may have
// genuinely measured short (legitimate yield win, or pre-tare on the scale)
// and the variance chip is a QTY-only informational widget per the framework
// spec — it must NOT imply a quality / costing alarm. Costing concerns sit
// elsewhere (see memory: consumption-variance-staging). Qty-only — no
// currency. The tooltip below explains the asymmetric colour choice.
function VarianceChip({
  materialName, baseline, actualQty, uom, hasSavedConsumption, plannedKg,
}: {
  materialName: string;
  /** What to compare against, and where it came from (scanned / BOM). */
  baseline: VarianceBaseline;
  actualQty: number;
  uom: string;
  /** True when the server already has a consumption_lines row for this
   *  material. Used to suppress the "BOM X · actual —" hint on fresh JCs
   *  where the operator hasn't typed anything yet AND nothing's saved
   *  (C3-MED-7). */
  hasSavedConsumption: boolean;
  /** planned_qty_kg on the JC. When this is 0 / missing the server can't
   *  compute a prescribed qty either, so we surface a more specific hint
   *  than "no BOM variance available" (C3-MED-8). */
  plannedKg: number;
}) {
  const scanned = baseline.source === "scanned";
  // A scanned baseline is a weighed figure, so it's shown at scale precision
  // (3 dp, as everywhere else boxes are weighed); a BOM baseline is a
  // calculated one and keeps the 2 dp it has always had.
  const dp = scanned ? 3 : 2;
  const label = scanned ? "Scanned" : "BOM";
  const baselineQty = baseline.qty;
  // C3-MED-8 — distinguish the two reasons the chip can't show variance:
  //   (a) planned_qty_kg on the JC is missing / zero (BOM math has no
  //       multiplier)
  //   (b) the BOM line is missing quantity_per_unit altogether
  // The previous unified message hid an actionable signal — a missing
  // planned_qty is fixable from the SO / plan, but a missing BOM
  // quantity_per_unit needs a BOM amendment.
  // (Only ever reached with a BOM baseline: a scanned one is a positive
  // number by construction.)
  if (baselineQty == null || !Number.isFinite(baselineQty) || baselineQty <= 0) {
    const hint = plannedKg <= 0
      ? "planned qty missing"
      : "no BOM variance available";
    return (
      <span className="inline-block text-[10px] text-[var(--text-muted)] italic">
        {hint}
      </span>
    );
  }
  // C3-MED-7 — operator hasn't typed anything AND nothing's saved on the
  // server. Suppress the chip entirely; it would otherwise read "BOM X kg
  // · actual —" on every consumption row of a freshly-opened JC.
  if (!Number.isFinite(actualQty) || actualQty <= 0) {
    if (!hasSavedConsumption) return null;
    return (
      <span className="inline-block text-[10px] text-[var(--text-muted)] italic">
        {label} {baselineQty.toFixed(dp)} {uom} · actual —
      </span>
    );
  }
  const diff = actualQty - baselineQty;
  const pct = (diff / baselineQty) * 100;
  const sign = diff > 0 ? "+" : "";
  const absPct = Math.abs(pct);

  // Colour band — under-consumption (diff < 0) is always neutral. See the
  // tooltip below for the rationale.
  let cls = "bg-[#f4f4f4] border-[#d5dbdb] text-[var(--text-secondary)]";
  if (diff > 0 && absPct > 15) {
    cls = "bg-[#fdf3f1] border-[#f0c7be] text-[#b1361e]";
  } else if (diff > 0 && absPct > 5) {
    cls = "bg-[#fff4e5] border-[#f4d4a0] text-[#9a5b00]";
  }

  // C3-H4 — the asymmetric tooltip clarifies WHY under-consumption stays
  // neutral. Visible on hover + announced by AT (title is read after a
  // brief delay on most screen readers). Keeps the rule discoverable
  // without bloating the chip itself.
  const asymmetryNote = diff < 0
    ? " · under-consumption is informational only (no colour band)"
    : "";
  // Two stacked lines instead of a rounded-full pill: the pill wrapped into a
  // tall blob the moment the column narrowed, and the headline figure — how
  // far off, and by how much — was buried at the end of it. Now the headline
  // leads, on one unbreakable line, with the two quantities that produced it
  // sitting quietly underneath. Same colour bands, same tooltip, same
  // precision; only the shape changed.
  return (
    <span
      title={`${materialName} · ${label} ${baselineQty.toFixed(dp)} ${uom} · Actual ${actualQty.toFixed(dp)} ${uom}${asymmetryNote}`}
      className={[
        "inline-block max-w-full align-top rounded border px-1.5 py-1 leading-tight",
        cls,
      ].join(" ")}
    >
      <span className="block text-[11px] font-semibold tabular-nums whitespace-nowrap">
        {sign}{diff.toFixed(dp)} {uom} ({sign}{pct.toFixed(1)}%)
      </span>
      <span className="block text-[10px] tabular-nums">
        {label} {baselineQty.toFixed(dp)} → {actualQty.toFixed(dp)} {uom}
      </span>
    </span>
  );
}

// ── Material Consumption: one row model, two layouts ────────────────────────
// Accounting renders every consumed material twice — a table row at md and up,
// a card below it — because five columns and a phone do not fit. Everything
// both layouts read is derived here, once. Split this and the card and the
// table start disagreeing about what was issued or which baseline the variance
// is read against, which is precisely the bug nobody would notice.
type ConsumptionRow = {
  article: BatchSummaryArticle;
  /** Stable per-line key: the BOM line when there is one, else the name. */
  key: string;
  isPm: boolean;
  /** The scan rollup for this material, when a scanned box matched it. */
  issue: ArticleIssue | undefined;
  baseline: VarianceBaseline;
  /** Pulled into this stage on this card — earns the "added at this stage" badge. */
  isAdded: boolean;
  /** Why the Issued figure reads "—" (tooltip on the dash). */
  noIssueTitle: string;
  /** Colour for the "(TYPE)" suffix; SFG/WIP is the line carried in. */
  typeCls: string;
};

function buildConsumptionRow(
  a: BatchSummaryArticle,
  ctx: {
    matchedIssues: Map<string, ArticleIssue>;
    bomPrescribedByKey: Record<string, number | null>;
    addedArticleKeys: Set<string>;
    scansDenied: boolean;
    multiBatch: boolean;
  },
): ConsumptionRow {
  const key = a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`;
  const isPm = (a.item_type || "").toUpperCase() === "PM";
  const issue = isPm ? undefined : ctx.matchedIssues.get(a.material_sku_name.trim());
  // What the variance is read against: what was scanned onto the floor when
  // there is a scanned kg figure, the BOM's prescribed quantity otherwise. See
  // lib/scanRollup's varianceBaseline — this changes the COMPARISON only; every
  // balance figure on this tab still runs off the typed quantities. The scan
  // rollup is per job card while the grid is per batch, so a job card with more
  // than one live batch keeps the BOM baseline.
  const baseline = varianceBaseline(
    issue?.net_weight, ctx.bomPrescribedByKey[key] ?? null, a.uom, ctx.multiBatch,
  );
  return {
    article: a,
    key,
    isPm,
    issue,
    baseline,
    isAdded: ctx.addedArticleKeys.has(key),
    noIssueTitle: isPm
      ? "Packaging material is not box-scanned."
      : ctx.scansDenied
        ? "You do not have production/job_cards/material_scan:scan, so scanned quantities cannot be shown."
        : "No scanned box matched this material.",
    typeCls: a.item_type === "SFG" || a.item_type === "WIP"
      ? "text-[var(--text-success)] font-medium"
      : "text-[var(--text-muted)]",
  };
}

/** Material name, its "(TYPE)" suffix and the "added at this stage" badge —
 *  the table's row header and the card's heading render this same thing. */
function ConsumptionMaterialLabel({ row, className, id }: { row: ConsumptionRow; className?: string; id?: string }) {
  const a = row.article;
  return (
    <span id={id} className={className} title={a.material_sku_name}>
      {a.material_sku_name}{" "}
      <span className={`text-[11px] ${row.typeCls}`}>({a.item_type})</span>
      {row.isAdded ? (
        <span
          className="ml-1.5 text-[10px] px-1 py-px rounded bg-[#eef6ff] border border-[#a7c9ec] text-[#0d5aa7] align-middle"
          title="Pulled into this stage from the BOM. Enter a quantity and save to keep it."
        >
          added at this stage
        </span>
      ) : null}
    </span>
  );
}

/** The scanned figure for one material, or the dash that explains itself. */
function ConsumptionIssuedText({ row }: { row: ConsumptionRow }) {
  return row.issue ? (
    <span className="text-[var(--text-primary)]">
      {fmtKg(row.issue.net_weight)}
      <span className="text-[var(--text-muted)]"> · {row.issue.boxes} {row.issue.boxes === 1 ? "box" : "boxes"}</span>
    </span>
  ) : (
    <span className="text-[var(--text-muted)]" title={row.noIssueTitle}>—</span>
  );
}

function SubsectionLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`text-[11px] uppercase tracking-wide font-semibold text-[var(--text-secondary)] mt-2 mb-2 ${className ?? ""}`}>
      {children}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
//  QUALITY TAB — mirrors QualityFragment exactly.
//
//  Five sections:
//    1. Metal Detection records (read-only list)
//    2. Add Metal Check form        → POST /metal-detection (button per click)
//    3. Weight Checks (target/tolerance + 20 samples; net/gross/leak)
//    4. Environment (4 fixed params)
//    5. QC Sample Consumed (sample weight)
//    6. QC Verification (passed + findings)
//
//  Bottom Save Quality dispatches chained POSTs:
//    weight samples (one per sample) → environment params (one per param)
//    → QC verification (POST /qc-verification: the card's QC row + a remark)
// ═════════════════════════════════════════════════════════════════════════════

function QualityTab({ detail, onReload }: { detail: JobCardDetail; onReload: () => void }) {
  const metalRecords = detail.annexure_a_b_metal_detection ?? [];
  const envRecords   = detail.annexure_c_environment ?? [];
  // C3: lock gate. /metal-detection /weight-checks /environment /remarks all
  // 409 when locked. Combine with the per-section busy flags so the existing
  // submit-in-flight UI keeps working unchanged when the JC is unlocked.
  const lock = useLockState(detail);
  // Fine-grained permission gate (UX only; server still enforces). Quality
  // annexure add + notify-qc both map to quality/create; when absent the
  // annexure forms + Save/Notify controls go read-only.
  const canAddQuality = useHasPermission("production", "job_cards", "quality", "create");

  // ── Metal Detection (single-add form) ──────────────────────────────────
  const [mdCheckType, setMdCheckType] = useState<string>(METAL_CHECK_TYPES[1].value); // post_packaging default
  const [mdFe, setMdFe] = useState<boolean | null>(null);
  const [mdNfe, setMdNfe] = useState<boolean | null>(null);
  const [mdSs, setMdSs] = useState<boolean | null>(null);
  const [mdSeal, setMdSeal] = useState<boolean | null>(null);
  const [mdWt, setMdWt] = useState<boolean | null>(null);
  const [mdFailed, setMdFailed] = useState("");
  const [mdDough, setMdDough] = useState("");
  const [mdOven, setMdOven] = useState("");
  const [mdBaking, setMdBaking] = useState("");
  const [mdRemarks, setMdRemarks] = useState("");
  const [addingMetal, setAddingMetal] = useState(false);

  // ── Weight Checks ──────────────────────────────────────────────────────
  // Unique per mount: the sample cards below md name themselves through it,
  // and this tab renders more than one card list.
  const sampleUid = useId();
  const [targetWt, setTargetWt] = useState("");
  const [tolerance, setTolerance] = useState("");
  const [samples, setSamples] = useState(
    Array.from({ length: WEIGHT_SAMPLES }, () => ({ net: "", gross: "", leak: false })),
  );
  function updateSample(i: number, patch: Partial<{ net: string; gross: string; leak: boolean }>) {
    setSamples((arr) => arr.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  }

  // ── Environment ────────────────────────────────────────────────────────
  const [envValues, setEnvValues] = useState<Record<string, string>>({});

  // ── QC Sample Consumed ────────────────────────────────────────────────
  // R10/C6 — replaced with a read-only summary pulled from the saved
  // byproducts (category='control_sample'). The single source of truth
  // for the value is the Output & Accounting tab.
  const controlSampleKgSaved = useMemo(
    () => controlSampleFromDetail(detail.byproducts, detail.balance_materials),
    [detail.byproducts, detail.balance_materials],
  );

  // ── QC Verification ────────────────────────────────────────────────────
  // Starts from the card's saved QC row (job_card_qc_v2: result + findings).
  const savedQc = useMemo(() => {
    const q = detail.qc ?? null;
    const result = String(q?.["result"] ?? "");
    return {
      passed: result === "pass" ? true : result === "fail" ? false : null,
      findings: String(q?.["findings"] ?? "").trim(),
    };
  }, [detail.qc]);
  const [qcPassed, setQcPassed] = useState<boolean | null>(savedQc.passed);
  const [qcFindings, setQcFindings] = useState(savedQc.findings);

  // R12/C8 — server-stamped QC sign-off. job_card_sign_off_v2 holds the
  // role='qc_inspector' row written when QC ticks the box; we surface it
  // read-only here so the operator can see who verified and when.
  //
  // W3-MED-4 — sort by signed_at DESC, secondary by sign_off_id, before
  // picking [0]. Without this we'd surface whichever qc_inspector row
  // happened to land first in the array — for re-verified JCs that's the
  // OLD sign-off, not the latest one.
  const qcSignOff = useMemo(() => {
    const rows = (detail.sign_offs ?? []).filter((r) => {
      const role = String((r as Record<string, unknown>)["role"] ?? "");
      return role === "qc_inspector";
    });
    if (rows.length === 0) return null;
    const sorted = [...rows].sort((a, b) => {
      const ar = a as Record<string, unknown>;
      const br = b as Record<string, unknown>;
      const at = String(ar["signed_at"] ?? "");
      const bt = String(br["signed_at"] ?? "");
      if (at !== bt) return at < bt ? 1 : -1;
      const aid = Number(ar["sign_off_id"] ?? 0);
      const bid = Number(br["sign_off_id"] ?? 0);
      return bid - aid;
    });
    const r = sorted[0] as Record<string, unknown>;
    return {
      signedBy: String(r["signed_by"] ?? ""),
      signedAt: String(r["signed_at"] ?? ""),
    };
  }, [detail.sign_offs]);

  // R12/C8 — role-gating for the QC Verification Passed checkbox.
  // C1 (Wave 4) — useMe() so a role change mid-session flips the gate
  // without a reload.
  const me = useMe();
  const canVerifyQc = userIsQcOrAdmin(me);

  // R12/C8 — "Notify QC" CTA only renders on completed JCs.
  //
  // W3-HIGH-4 — `notifyFeedback` is namespaced separately from the shared
  // `feedback` slot used by Save Quality. Without this they fought each
  // other (a Notify QC success transient overwrote a Save Quality error
  // and vice-versa).
  // W3-HIGH-2 — parse the JSON response. The backend returns
  // { dispatched, failed, warning? }; when no QC inspector is scoped to
  // the JC the route returns 200 with warning='no_qc_recipients_in_scope'
  // (no rows actually dispatched). We surface that distinctly as an
  // orange/warn toast rather than a generic green "notified" so the
  // operator escalates instead of assuming QC was paged.
  const [notifyingQc, setNotifyingQc] = useState(false);
  const [notifyFeedback, setNotifyFeedback] = useState<{ kind: "ok" | "err" | "warn"; msg: string } | null>(null);
  async function notifyQc() {
    setNotifyFeedback(null);
    setNotifyingQc(true);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/notify-qc`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => null)) as
        | { dispatched?: number; failed?: number; message?: string; error?: string }
        | null;
      if (!res.ok) {
        // Nobody reached is an error (409 qc_not_reached) naming why — it used
        // to come back as "N dispatched" while the hook sent nothing.
        const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
        throw new Error(String(msg));
      }
      const failed = typeof data?.failed === "number" ? data.failed : 0;
      setNotifyFeedback({
        kind: failed > 0 ? "warn" : "ok",
        msg: data?.message || "QC was emailed.",
      });
    } catch (e) {
      setNotifyFeedback({
        kind: "err",
        msg: friendlyApiError(e),
      });
    } finally {
      setNotifyingQc(false);
    }
  }

  const [savingQuality, setSavingQuality] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  // ── Add metal-check (standalone POST) ──────────────────────────────────
  async function addMetalCheck() {
    setFeedback(null);
    const body: Record<string, unknown> = {
      check_type: mdCheckType || "post_packaging",
      failed_units: mdFailed ? parseInt(mdFailed, 10) : 0,
    };
    if (mdFe  !== null) body.fe_pass  = mdFe;
    if (mdNfe !== null) body.nfe_pass = mdNfe;
    if (mdSs  !== null) body.ss_pass  = mdSs;
    if (mdRemarks.trim()) body.remarks = mdRemarks.trim();
    // Seal/Wt/Dough/Oven/Baking aren't on the v2 schema (see comment in
    // QualityFragment.saveMetalDetection). Captured in the form for parity
    // but not transmitted on v2.

    setAddingMetal(true);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/metal-detection`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setFeedback({ kind: "ok", msg: "Metal check saved." });
      // Reset just the metal form
      setMdFe(null); setMdNfe(null); setMdSs(null); setMdSeal(null); setMdWt(null);
      setMdFailed(""); setMdDough(""); setMdOven(""); setMdBaking(""); setMdRemarks("");
      onReload();
    } catch (e) {
      setFeedback({ kind: "err", msg: friendlyApiError(e) });
    } finally {
      setAddingMetal(false);
    }
  }

  // ── Save Quality (chained) ─────────────────────────────────────────────
  // Mirrors saveQuality → submitWeightChecksChained → submitEnvironmentChained
  // → saveQcVerificationChained from QualityFragment.java. Each phase POSTs
  // one row at a time and surfaces a "saving X of N" progress hint between
  // requests. A failure mid-chain aborts and leaves earlier successful
  // writes intact on the server (operator can retry the failed phase).
  //
  // W3-MED-2 — read the server's JSON error envelope on !ok. The QC routes
  // return { error, message } on a 403 (qc_scope_mismatch). Surfacing the
  // message verbatim is materially better than "HTTP 403" because it
  // tells the operator exactly which scope is mismatched.
  async function readErrMsg(res: Response, fallback: string): Promise<string> {
    try {
      const data = (await res.json()) as { message?: string; error?: string } | null;
      if (data && (data.message || data.error)) {
        return String(data.message || data.error);
      }
    } catch { /* fall through */ }
    return fallback;
  }
  async function saveQuality() {
    setFeedback(null);
    setSavingQuality(true);
    try {
      // ── Weight samples ─────────────────────────────────────────────
      const samplesToSend = samples
        .map((s, i) => ({ idx: i + 1, ...s }))
        .filter((s) => s.net.trim() !== "" || s.gross.trim() !== "");
      for (let k = 0; k < samplesToSend.length; k++) {
        setProgress(`Saving sample ${k + 1} of ${samplesToSend.length}…`);
        const s = samplesToSend[k];
        const body: Record<string, unknown> = {
          sample_number: s.idx,
          leak_test_pass: !!s.leak,
        };
        if (s.net.trim())   body.net_weight   = parseFloat(s.net);
        if (s.gross.trim()) body.gross_weight = parseFloat(s.gross);
        const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/weight-checks`, {
          method: "POST",
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const msg = await readErrMsg(res, `HTTP ${res.status}`);
          throw new Error(`Sample ${s.idx} failed: ${msg}`);
        }
      }

      // ── Environment params ────────────────────────────────────────
      // EnvironmentAddRequest.value is `str | None` on the backend — same
      // as the Android EnvironmentRequest.Param.value field — so we send
      // the raw operator input as a string instead of parsing to float.
      // Brine salinity / temperature etc. are sometimes recorded as
      // ranges ("18-22") that wouldn't survive parseFloat.
      const envEntries = Object.entries(envValues).filter(([, v]) => v.trim() !== "");
      for (let k = 0; k < envEntries.length; k++) {
        const [paramKey, val] = envEntries[k];
        setProgress(`Saving environment ${k + 1} of ${envEntries.length}…`);
        const body: Record<string, unknown> = {
          parameter_name: paramKey,
          value: val.trim(),
        };
        const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/environment`, {
          method: "POST",
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const msg = await readErrMsg(res, `HTTP ${res.status}`);
          throw new Error(`Environment "${paramKey}" failed: ${msg}`);
        }
      }

      // ── QC Verification ───────────────────────────────────────────
      // Saved on the card's QC row plus a remark for the trail
      // (POST /qc-verification). A PASS with no findings used to save
      // nothing; an unchanged verdict isn't sent again.
      const findings = qcFindings.trim();
      const qcChanged = qcPassed !== savedQc.passed || findings !== savedQc.findings;
      if (qcChanged && (qcPassed !== null || findings)) {
        setProgress("Saving QC verification…");
        const res = await apiFetch(`/api/v1/production/job-cards-v2/${detail.job_card_id}/qc-verification`, {
          method: "POST",
          body: JSON.stringify({ passed: qcPassed, findings: findings || null }),
        });
        if (!res.ok) {
          const msg = await readErrMsg(res, `HTTP ${res.status}`);
          throw new Error(`QC verification failed: ${msg}`);
        }
      }

      setFeedback({ kind: "ok", msg: "Quality saved." });
      onReload();
    } catch (e) {
      setFeedback({ kind: "err", msg: friendlyApiError(e) });
    } finally {
      setProgress(null);
      setSavingQuality(false);
    }
  }

  // Per-section disabled flags — combined with the lock state + R10
  // lifecycle gate (fields stay read-only until START is clicked).
  const lifecycleLocked = isLifecycleLocked(detail.status);
  const metalDisabled = addingMetal || lock.isLocked || lifecycleLocked || !canAddQuality;
  const qualityDisabled = savingQuality || lock.isLocked || lifecycleLocked || !canAddQuality;

  // Weight-check sample controls. Defined once and rendered by BOTH the sm+
  // table and the phone cards under it, so value / onChange / disabled /
  // aria-label cannot drift between the two layouts. Only the checkbox size
  // is a caller's choice — 16 px is fine beside a table row, not under a
  // thumb. The aria-labels start with the visible caption so speech input
  // still matches what the operator can read.
  const sampleNet = (i: number, s: { net: string }) => (
    <input type="number" step="any" className={inputCls} value={s.net} onChange={(e) => updateSample(i, { net: e.target.value })} onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()} disabled={qualityDisabled} aria-disabled={qualityDisabled} aria-label={`Net (g), sample ${i + 1}`} />
  );
  const sampleGross = (i: number, s: { gross: string }) => (
    <input type="number" step="any" className={inputCls} value={s.gross} onChange={(e) => updateSample(i, { gross: e.target.value })} onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()} disabled={qualityDisabled} aria-disabled={qualityDisabled} aria-label={`Gross (g), sample ${i + 1}`} />
  );
  const sampleLeak = (i: number, s: { leak: boolean }, sizeCls: string) => (
    <input type="checkbox" className={`accent-[var(--aws-orange)] ${sizeCls} disabled:opacity-50 disabled:cursor-not-allowed`} checked={s.leak} onChange={(e) => updateSample(i, { leak: e.target.checked })} disabled={qualityDisabled} aria-disabled={qualityDisabled} aria-label={`Leak, sample ${i + 1}`} />
  );

  return (
    <>
      {/* C3 lock banner — sits above every Quality form below. Only renders
          when the JC is operationally locked. The CTA runs the same
          force-unlock flow as the OverflowMenu (C3-H1). */}
      <LockBanner
        isLocked={lock.isLocked}
        lockedReason={lock.lockedReason}
        status={lock.status}
        jcId={detail.job_card_id}
        onForceUnlockClick={() => void runForceUnlockJc(
          detail.job_card_id,
          onReload,
        )}
        onRequestUnlockClick={() => void runRequestOfHead(detail.job_card_id, "force_unlock", onReload)}
      />

      {/* R12/C8 — Notify QC CTA. Only renders when the JC is completed
          (the backend rejects this on any other status). The route
          POST /notify-qc fans out the in-app notification to QC users.
          W3-HIGH-4 — `notifyFeedback` is rendered next to the button so it
          doesn't clobber the shared `feedback` slot used by Save Quality. */}
      {detail.status === "completed" && canAddQuality ? (
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2">
          {notifyFeedback ? (
            <p
              className={[
                "text-[12px]",
                notifyFeedback.kind === "ok"
                  ? "text-[var(--text-success)]"
                  : notifyFeedback.kind === "warn"
                    ? "text-[var(--aws-orange-active)]"
                    : "text-[var(--aws-error)]",
              ].join(" ")}
            >
              {notifyFeedback.msg}
            </p>
          ) : null}
          {/* C10 (Wave 4) — Notify QC via LockableButton. Lock disables for
              non-force-unlock users; admin / floor_manager / plant_manager /
              inventory_manager still see an enabled button. */}
          <LockableButton
            lockState={lock}
            busy={notifyingQc}
            busyLabel="Notifying…"
            onClick={() => void notifyQc()}
            title="Notify the QC team that this job card is ready for verification."
            // Below sm this row is flex-col, which stretches the button to
            // the full width and leaves its label jammed against the left
            // edge. Centring is a no-op from sm up, where the row is a
            // flex-row and the button sizes to its label.
            className="justify-center"
          >
            Notify QC
          </LockableButton>
        </div>
      ) : null}

      {/* ── 1. Metal Detection records ──────────────────────────────────── */}
      <Panel title={`Metal Detection · ${metalRecords.length} record${metalRecords.length === 1 ? "" : "s"}`}>
        {metalRecords.length === 0 ? (
          <EmptyHint>No metal-detection checks recorded yet.</EmptyHint>
        ) : (
          <RowTable
            label="Metal detection records"
            rows={metalRecords}
            columns={[
              { key: "recorded_at",  label: "When", render: (v) => fmtDateTime(String(v ?? "")) },
              { key: "check_type",   label: "Type", hideBelow: "sm" },
              { key: "fe_pass",      label: "Fe",  render: (v) => renderPass(v) },
              { key: "nfe_pass",     label: "NFe", render: (v) => renderPass(v) },
              { key: "ss_pass",      label: "SS",  render: (v) => renderPass(v) },
              { key: "failed_units", label: "Failed", hideBelow: "sm" },
              { key: "remarks",      label: "Remarks", hideBelow: "md" },
            ]}
          />
        )}
      </Panel>

      {/* ── 2. Add Metal Check ──────────────────────────────────────────── */}
      <Panel title="Add Metal Check">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-3">
          <FormSelect label="Check type" value={mdCheckType} onChange={setMdCheckType} disabled={metalDisabled} options={METAL_CHECK_TYPES} />
        </div>
        {/* Three across at every width on purpose — Fe / NFe / SS read as one
            verdict triple and three stacked tri-state buttons is worse. Only
            the gap tightens below sm, which buys each button ~9 px. */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-3">
          <FormCheckbox label="Fe"  value={mdFe}  onChange={setMdFe}  disabled={metalDisabled} />
          <FormCheckbox label="NFe" value={mdNfe} onChange={setMdNfe} disabled={metalDisabled} />
          <FormCheckbox label="SS"  value={mdSs}  onChange={setMdSs}  disabled={metalDisabled} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
          <FormNumber label="Failed units" value={mdFailed} onChange={setMdFailed} disabled={metalDisabled} />
          <FormCheckbox label="Seal Check" value={mdSeal} onChange={setMdSeal} disabled={metalDisabled} />
          <FormCheckbox label="Wt Check"   value={mdWt}   onChange={setMdWt}   disabled={metalDisabled} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
          <FormNumber label="Dough Temp (°C)"  value={mdDough}  onChange={setMdDough}  disabled={metalDisabled} />
          <FormNumber label="Oven Temp (°C)"   value={mdOven}   onChange={setMdOven}   disabled={metalDisabled} />
          <FormNumber label="Baking Temp (°C)" value={mdBaking} onChange={setMdBaking} disabled={metalDisabled} />
        </div>
        <FormText label="Remarks" value={mdRemarks} onChange={setMdRemarks} disabled={metalDisabled} />
        <div className="mt-3 flex items-center justify-end">
          {/* C10 (Wave 4) — Add metal check via LockableButton. */}
          <LockableButton
            lockState={lock}
            busy={addingMetal}
            busyLabel="Saving…"
            disabled={addingMetal || !canAddQuality}
            onClick={addMetalCheck}
          >
            Add metal check
          </LockableButton>
        </div>
      </Panel>

      {/* ── 3. Weight Checks ────────────────────────────────────────────── */}
      <Panel title="Weight Checks">
        <p className="text-[11px] text-[var(--text-muted)] italic mb-3">
          Target weight and tolerance are operator-reference only — the v2
          backend stores the samples but not the target/tolerance header.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <FormNumber label="Target wt (g)" value={targetWt} onChange={setTargetWt} disabled={qualityDisabled} />
          <FormNumber label="Tolerance (±g)" value={tolerance} onChange={setTolerance} disabled={qualityDisabled} />
        </div>
        <SubsectionLabel>Samples ({WEIGHT_SAMPLES})</SubsectionLabel>
        {/* The Gross column used to be `hidden sm:table-cell` — but it holds
            an editable input, not a display value, so on a 360–430 px phone
            the operator could not record a gross weight at all. (The comment
            that stood here claimed Net carried it in a title attribute; no
            such attribute ever existed.) Nothing is hidden now: from sm up
            the four-column table renders exactly as it did, and below sm the
            same three controls appear as one card per sample. */}
        <div className="hidden sm:block">
          <table className="w-full text-[12px]">
            <thead className="text-[10px] uppercase text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="text-left px-2 py-1">#</th>
                <th scope="col" className="text-left px-2 py-1">Net (g)</th>
                <th scope="col" className="text-left px-2 py-1">Gross (g)</th>
                <th scope="col" className="text-left px-2 py-1">Leak</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((s, i) => (
                <tr key={i} className="border-b border-[var(--aws-border)]">
                  <td className="px-2 py-1 text-[var(--text-secondary)]">{i + 1}</td>
                  <td className="px-2 py-1">{sampleNet(i, s)}</td>
                  <td className="px-2 py-1">{sampleGross(i, s)}</td>
                  <td className="px-2 py-1">{sampleLeak(i, s, "w-4 h-4")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Phone: one card per sample, both weights side by side and a leak
            box big enough to hit. Tailwind's preflight strips list semantics,
            so the roles are explicit and each card is named after its
            sample. */}
        <ul role="list" className="sm:hidden space-y-2" aria-label={`Weight check samples (${WEIGHT_SAMPLES})`}>
          {samples.map((s, i) => (
            <li
              key={i}
              role="listitem"
              aria-labelledby={`${sampleUid}-s${i}`}
              className="rounded-[2px] border border-[var(--aws-border)] bg-white px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span id={`${sampleUid}-s${i}`} className="text-[12px] font-semibold text-[var(--text-primary)]">Sample {i + 1}</span>
                <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                  {sampleLeak(i, s, "w-5 h-5")}
                  Leak
                </label>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="block">
                  <FormLabel>Net (g)</FormLabel>
                  {sampleNet(i, s)}
                </label>
                <label className="block">
                  <FormLabel>Gross (g)</FormLabel>
                  {sampleGross(i, s)}
                </label>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      {/* ── 4. Environment ──────────────────────────────────────────────── */}
      <Panel title={`Environment · ${envRecords.length} previous reading${envRecords.length === 1 ? "" : "s"}`}>
        {envRecords.length > 0 ? (
          <div className="mb-3">
            <RowTable
              label="Previous environment readings"
              titleKey="parameter_name"
              rows={envRecords}
              columns={[
                { key: "recorded_at",    label: "When", render: (v) => fmtDateTime(String(v ?? "")), hideBelow: "sm" },
                { key: "parameter_name", label: "Parameter" },
                { key: "value",          label: "Value" },
                { key: "unit",           label: "Unit" },
              ]}
            />
          </div>
        ) : null}
        <SubsectionLabel>New readings</SubsectionLabel>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {ENV_PARAMS.map((p) => (
            <FormText
              key={p.key}
              label={p.label}
              value={envValues[p.key] ?? ""}
              onChange={(v) => setEnvValues((m) => ({ ...m, [p.key]: v }))}
              disabled={qualityDisabled}
              placeholder="value"
            />
          ))}
        </div>
      </Panel>

      {/* ── 5. QC Sample (read-only summary; R10/C6) ──────────────────── */}
      <Panel title="QC Sample">
        <p className="text-[11px] text-[var(--text-muted)] italic mb-3">
          Recorded on the Accounting tab. Read-only here.
        </p>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
          <KV
            label="Control Sample (kg)"
            value={
              controlSampleKgSaved.trim() === ""
                ? "—"
                : `${num(controlSampleKgSaved).toFixed(3)} kg`
            }
          />
        </dl>
      </Panel>

      {/* ── 6. QC Verification (R12/C8) ─────────────────────────────────── */}
      <Panel title="QC Verification">
        {/* Server-stamped sign-off card. Visible once the QC team has
            ticked the verification on the backend. */}
        <div className="mb-3 rounded-md border border-[var(--aws-border)] bg-[var(--surface-subtle)] p-3">
          <FormLabel>Verified by</FormLabel>
          {qcSignOff && qcSignOff.signedBy.trim() ? (
            <div className="text-[13px] text-[var(--text-primary)]">
              Verified by <span className="font-semibold">{qcSignOff.signedBy}</span>
              {qcSignOff.signedAt ? (
                <> at <span className="font-mono text-[12px]">{qcSignOff.signedAt}</span></>
              ) : null}
            </div>
          ) : (
            <div className="text-[12px] text-[var(--text-muted)] italic">
              Not yet verified.
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <div title={!canVerifyQc ? "Only QC team can verify this JC." : undefined}>
            <FormCheckbox
              label="QC Verification Passed"
              value={qcPassed}
              onChange={setQcPassed}
              disabled={qualityDisabled || !canVerifyQc}
            />
            {!canVerifyQc ? (
              <p className="mt-1 text-[10px] text-[var(--text-muted)] italic">
                Only QC team can verify this JC.
              </p>
            ) : null}
          </div>
        </div>
        <FormText label="Findings / remarks" value={qcFindings} onChange={setQcFindings} disabled={qualityDisabled} />
      </Panel>

      {/* ── Save Quality ────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-6">
        {/* C10 (Wave 4) — Save Quality via LockableButton. Keeps the
            chained-POST progress + feedback handling next to the button. */}
        <LockableButton
          lockState={lock}
          busy={savingQuality}
          busyLabel="Saving…"
          disabled={savingQuality || !canAddQuality}
          onClick={saveQuality}
          variant="primary"
          // justify-center — see FormFooter: a full-width save button on a
          // phone is fine, a full-width bar with the label hard against its
          // left edge is not. No effect from sm up.
          className="h-9 px-4 text-[13px] font-bold tracking-wide justify-center"
        >
          SAVE QUALITY
        </LockableButton>
        {progress ? (
          <span className="text-[12px] text-[var(--text-secondary)]">{progress}</span>
        ) : feedback ? (
          <span className={["text-[12px]", feedback.kind === "ok" ? "text-[var(--text-success)]" : "text-[var(--aws-error)]"].join(" ")}>
            {feedback.msg}
          </span>
        ) : null}
      </div>
    </>
  );
}

function renderPass(v: unknown): React.ReactNode {
  if (v === true || v === "true") return <span className="text-[var(--text-success)] font-semibold">Pass</span>;
  if (v === false || v === "false") return <span className="text-[var(--aws-error)] font-semibold">Fail</span>;
  return "—";
}

// ── Form primitives ───────────────────────────────────────────────────────

function FormLabel({ children }: { children: React.ReactNode }) {
  return <span className="block text-[11px] font-semibold text-[var(--text-primary)] mb-1">{children}</span>;
}

const inputCls =
  "w-full h-8 px-2 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e] disabled:bg-[var(--surface-disabled)] disabled:text-[#879596]";

function FormText({ label, value, onChange, disabled, placeholder, multiline }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; placeholder?: string; multiline?: boolean }) {
  // multiline: below md the field holds prose in a textarea — a single-line
  // input shows about 30 characters at 360 px and scrolls what came before
  // out of sight, so a remark cannot be re-read before it is submitted.
  //
  // From md up the field stays exactly what it is today: the same one-line
  // input, 32 px tall, where Enter submits the form. The two controls carry
  // identical value / onChange / disabled / placeholder and only one of them
  // is ever displayed, so only one is focusable or in the accessibility
  // tree. Each has its own <label htmlFor> because a <label> wrapping two
  // controls labels whichever comes first — the hidden one, at md and up.
  const uid = useId();
  if (multiline) {
    return (
      <div>
        <label htmlFor={`${uid}-area`} className="block md:hidden">
          <FormLabel>{label}</FormLabel>
        </label>
        <textarea
          id={`${uid}-area`}
          className={`${inputCls} block md:hidden h-24 py-1.5 resize-y`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          placeholder={placeholder}
        />
        <label htmlFor={`${uid}-line`} className="hidden md:block">
          <FormLabel>{label}</FormLabel>
        </label>
        <input
          id={`${uid}-line`}
          type="text"
          className={`${inputCls} hidden md:inline-block`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          placeholder={placeholder}
        />
      </div>
    );
  }
  return (
    <label className="block">
      <FormLabel>{label}</FormLabel>
      <input type="text" className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={placeholder} />
    </label>
  );
}
function FormNumber({ label, value, onChange, disabled, placeholder, highlight }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; placeholder?: string; highlight?: boolean }) {
  // onWheel→blur: <input type="number"> increments on mouse-wheel by
  // default, so scrolling past a row of inputs randomly mutates values.
  // Blurring the focused field on wheel disables that behaviour without
  // breaking explicit click-then-scroll editing — the operator can
  // re-focus to nudge a value if they truly want to.
  // highlight: field was edited at least once (per the JC edit log) → red tint.
  return (
    <label className="block">
      <FormLabel>{label}</FormLabel>
      <input
        type="number"
        step="any"
        className={highlight ? `${inputCls} bg-[#fbeced]` : inputCls}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
        disabled={disabled}
        placeholder={placeholder}
      />
    </label>
  );
}
/** A figure the form works out instead of asking for it again
 *  (lib/job-card-calculated): laid out like FormNumber, read-only, and saying
 *  where it comes from. */
function CalculatedFigure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="block">
      <FormLabel>{label}</FormLabel>
      <div className="min-h-8 px-2 py-1 flex items-center text-[13px] font-semibold tabular-nums rounded-[2px] border border-[var(--aws-border)] bg-[var(--aws-bg-tint,#fbfbfb)] text-[var(--text-primary)]">
        {value}
      </div>
      <span className="block mt-0.5 text-[10px] text-[var(--text-muted)]">{note}</span>
    </div>
  );
}
function FormSelect({ label, value, onChange, disabled, options }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; options: { value: string; label: string }[] }) {
  return (
    <label className="block">
      <FormLabel>{label}</FormLabel>
      <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

function FormCheckbox({ label, value, onChange, disabled }: { label: string; value: boolean | null; onChange: (v: boolean | null) => void; disabled?: boolean }) {
  // Three-state Pass / Fail / —. Matches the Android tri-state captured by
  // the various pass checkboxes (cbFePass etc.) where null means "not
  // recorded" rather than "fail".
  function cycle() {
    if (value === null) onChange(true);
    else if (value === true) onChange(false);
    else onChange(null);
  }
  const display = value === null ? "—" : value ? "Pass" : "Fail";
  const color =
    value === null ? "bg-white text-[var(--text-secondary)]" :
    value ? "bg-[#eaf6ed] text-[var(--text-success)] border-[#b6dbb1]" :
    "bg-[#fdf3f1] text-[#b1361e] border-[#f0c7be]";
  return (
    <div className="block">
      <FormLabel>{label}</FormLabel>
      <button type="button" onClick={cycle} disabled={disabled} className={["w-full h-8 px-2 text-[13px] rounded-[2px] border text-left", color].join(" ")}>
        {display}
      </button>
    </div>
  );
}

function FormFooter({
  feedback, submitting, submitLabel, disabled, extraActions,
}: {
  feedback: { kind: "ok" | "err" | "warn"; msg: string } | null;
  submitting: boolean;
  submitLabel: string;
  /** C3: extra disable flag (e.g. JC is locked). When true, the submit
   *  button is disabled with an aria-disabled hint even outside the
   *  submitting state. */
  disabled?: boolean;
  /** Optional siblings rendered immediately after the submit button so
   *  callers can colocate related actions (e.g. Close Batch next to
   *  Save/Edit Batch) without rebuilding the layout. */
  extraActions?: React.ReactNode;
}) {
  // C10 (Wave 4) — submit button delegated to ActionButton. type="submit"
  // keeps the native form-submit pathway intact so the existing onSubmit
  // handlers (saveOutput / addRemark / assignTeam) keep working unchanged.
  // No role gate here — the form-submit button itself is open to any
  // signed-in user; the JC lock + submit-in-flight + caller-supplied
  // `disabled` cover the per-form gating. Lock-aware variants live in
  // the call sites that need them (Save Quality, Notify QC, ActionBar).
  return (
    <div className="mt-2 mb-6 flex flex-col sm:flex-row sm:items-center gap-3">
      <ActionButton
        type="submit"
        busy={submitting}
        busyLabel="Saving…"
        disabled={!!disabled}
        variant="primary"
        // justify-center: below sm this row is flex-col, whose default
        // align-items: stretch makes the button full width — and
        // ActionButton's own inline-flex then left-aligns the label inside
        // it. Centring is a no-op at sm+, where the button sizes to its
        // label, so nothing above sm changes.
        className="h-9 px-4 text-[13px] font-bold tracking-wide justify-center"
      >
        {submitLabel}
      </ActionButton>
      {extraActions}
      {feedback ? (
        <span className={["text-[12px]",
          feedback.kind === "ok" ? "text-[var(--text-success)]"
            : feedback.kind === "warn" ? "text-[var(--aws-warning,#8a5e10)]" : "text-[var(--aws-error)]"].join(" ")}>
          {feedback.msg}
        </span>
      ) : null}
    </div>
  );
}

// ── Row table ─────────────────────────────────────────────────────────────

type Column = {
  key: string;
  label: string;
  render?: (v: unknown, row: Record<string, unknown>) => React.ReactNode;
  /** Drop this column from the DESKTOP table below the given breakpoint —
   *  a density knob for the md–lg range only. Nothing is ever hidden from a
   *  phone: below md the table folds into cards that carry every column. */
  hideBelow?: "sm" | "md" | "lg";
};

// Literal class strings so Tailwind's scanner keeps them in the build.
const COL_HIDE_CLS: Record<NonNullable<Column["hideBelow"]>, string> = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
};

function RowTable({ rows, columns, label, titleKey }: {
  rows: Array<Record<string, unknown>>;
  columns: Column[];
  /** Plain-English name for the list/table, used as the card list's
   *  aria-label and the table's screen-reader caption. */
  label?: string;
  /** Column whose value heads each card. Defaults to the first column. */
  titleKey?: string;
}) {
  // Table from md up, one card per row below it — the same fold the rest of
  // this page uses. RowTable had neither a scroll wrapper nor a fold, so its
  // nowrap `truncate` cells overflowed the Panel at 360 px and were clipped
  // with no scrollbar: the remark text, the signer's name and the metal
  // verdicts were unreadable and unrecoverable (a `title` needs a mouse).
  //
  // Both layouts render the SAME `body` cells, computed once here, so a value
  // can never say one thing in the table and another in the card. `hideBelow`
  // now only thins the desktop table — every card carries every column, so a
  // phone no longer loses the date, the type or the author.
  const uid = useId();
  const body = rows.map((row) =>
    columns.map((c) => {
      const raw = row[c.key];
      const display = c.render ? c.render(raw, row) : raw == null || raw === "" ? "—" : String(raw);
      return { col: c, display, hint: typeof display === "string" ? display : undefined };
    }),
  );
  // Heading column for the cards: the one the caller names, else the first.
  const ti = titleKey ? Math.max(0, columns.findIndex((c) => c.key === titleKey)) : 0;
  return (
    <>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-[13px] border-collapse">
          {label ? <caption className="sr-only">{label}</caption> : null}
          <thead className="bg-[var(--surface-subtle)]">
            <tr className="border-b border-[var(--aws-border)]">
              {columns.map((c) => (
                <th key={c.key} scope="col" className={`px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-[var(--text-secondary)] ${c.hideBelow ? COL_HIDE_CLS[c.hideBelow] : ""}`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((cells, i) => (
              <tr key={i} className="border-b border-[var(--aws-border)]">
                {cells.map(({ col: c, display, hint }) => (
                  <td key={c.key} className={`px-3 py-2 align-top max-w-[160px] sm:max-w-[260px] truncate ${c.hideBelow ? COL_HIDE_CLS[c.hideBelow] : ""}`} title={hint}>
                    {display}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phone + small tablet: one card per row, every column present and
          wrapping. Tailwind's preflight strips list semantics, so the roles
          are explicit, and each card is named after its heading value. */}
      <ul role="list" className="md:hidden space-y-2" aria-label={label}>
        {body.map((cells, i) => (
          <li
            key={i}
            role="listitem"
            aria-labelledby={`${uid}-r${i}`}
            className="rounded-[2px] border border-[var(--aws-border)] bg-white px-3 py-2.5"
          >
            <div id={`${uid}-r${i}`} className="text-[13px] font-semibold text-[var(--text-primary)] break-words">
              {cells[ti] ? cells[ti].display : "—"}
            </div>
            <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
              {cells.map(({ col: c, display }, j) => (
                j === ti ? null : (
                  <Fragment key={c.key}>
                    <dt className="text-[var(--text-muted)]">{c.label}</dt>
                    <dd className="min-w-0 break-words text-[var(--text-primary)]">{display}</dd>
                  </Fragment>
                )
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
