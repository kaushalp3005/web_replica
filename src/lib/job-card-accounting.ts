// The job card's Accounting Summary figures, worked out from what is saved:
// each batch's summary (computeBatchSummary), the job card's roll-up across
// its batches (rollUpSummaries), and the per-material and additive totals
// (materialTotals, additiveTotals).
//
// Moved out of the job card page (app/modules/job-card/[id]/page.tsx) on
// 2 Jan 2027 so the job card list's Excel export works its figures out with
// the same code the Accounting tab uses. The page imports from here.

import { isWithinBalance, toleranceFraction } from "./job-card-balance.ts";
import { hasBomChanges, type BomChanges } from "./job-card-bom-rules.ts";
import {
  additivesFromDetail,
  balanceStateFromDetail,
  consumptionStateFromDetail,
  controlSampleFromDetail,
  rejectionsFromDetail,
  type AdditiveDetailRow,
  type BalanceRowLike,
  type ByproductRowLike,
  type ConsumptionLineLike,
} from "../app/modules/job-card/[id]/outputAccounting.ts";

/** The fields of a production batch (GET /job-cards-v2/{id}/batches) the
 *  figures read. The page's BatchRow has them all. */
export type AccountingBatch = {
  batch_id: number;
  input_qty_kg?: number | string | null;
  fg_actual_kg?: number | string | null;
  produced_qty_kg?: number | string | null;
  process_loss_kg?: number | string | null;
  extra_give_away_qty?: number | string | null;
  is_balanced?: boolean | null;
  balance_difference_qty?: number | string | null;
};

type ArticleSource = { bom_line_id?: number | null; material_sku_name?: string | null; uom?: string | null };

/** The fields of a job card's detail (GET /job-cards-v2/{id}) the figures
 *  read. The page's JobCardDetail has them all. */
export type AccountingDetail = {
  consumption_lines?: ConsumptionLineLike[] | null;
  balance_materials?: BalanceRowLike[] | null;
  byproducts?: ByproductRowLike[] | null;
  additives?: AdditiveDetailRow[] | null;
  accounting?: { allowed_balance_tolerance_pct?: number | null } | null;
  bom_lines?: Array<{ bom_line_id: number | null; material_sku_name: string; item_type: string | null; uom?: string | null }> | null;
  bom_changes?: BomChanges | null;
  rm_indents?: ArticleSource[] | null;
  pm_indents?: ArticleSource[] | null;
  output_kind?: string | null;
};

// ── R10 — per-batch summary computation ──────────────────────────────
// Module-scope helper used by AccountingSummaryCard's per-batch
// breakdown + the total roll-up. Mirrors the in-component `summary`
// useMemo but sources from the persisted detail arrays filtered by
// batch_id (instead of from live form state), so closed batches show
// snapshot-accurate values regardless of which batch is currently
// selected for editing. Also tolerant of nulls: a freshly-opened
// batch with no saved data returns zeros across the board.
export type BatchSummaryArticle = {
  bom_line_id: number | null;
  material_sku_name: string;
  item_type: string;
  uom: string;
};
export function numOf(v: unknown): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : 0;
}
export function computeBatchSummary(
  batch: AccountingBatch,
  detail: AccountingDetail,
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
    (s, [k, v]) => s + (isRmKey(k) ? numOf(v) : 0),
    0,
  );
  // Balance materials — "returned to store". PM (pcs) is packaging; it never
  // enters the kg balance, so only RM articles sum in (mirrors rmConsumedKg).
  const balance = balanceStateFromDetail(detail.balance_materials, batchId, articles);
  const balTotal = Object.entries(balance).reduce((s, [k, v]) => s + (isRmKey(k) ? numOf(v) : 0), 0);
  // Off-grade (excluding wastage and control_sample) + wastage
  const rejections = rejectionsFromDetail(detail.byproducts, detail.balance_materials, batchId);
  const offgradeTotal = rejections.reduce(
    (s, r) => s + (r.category !== "wastage" ? numOf(r.qty) : 0),
    0,
  );
  const wastageTotal = rejections.reduce(
    (s, r) => s + (r.category === "wastage" ? numOf(r.qty) : 0),
    0,
  );
  // Additives — data-keeping; do NOT participate in the conservation
  // identity (no matching output column).
  const addRows = additivesFromDetail(detail.additives, batchId);
  const additivesKg = addRows.reduce((s, a) => s + numOf(a.qty), 0);
  // Control sample
  const ctrlSample = numOf(
    controlSampleFromDetail(detail.byproducts, detail.balance_materials, batchId),
  );
  // Batch-row stored fields (canonical snapshot for closed batches;
  // null for open batches → treated as 0).
  const fgOutKg = numOf(batch.fg_actual_kg) || numOf(batch.produced_qty_kg);
  // Process loss as saved, with wastage rolled in and — since 2026-12-21 — the
  // giveaway too: the two are one figure now (lib/job-card-calculated). A batch
  // saved before that still carries its giveaway apart, so it is added here.
  const lossKg = numOf(batch.process_loss_kg) + wastageTotal + numOf(batch.extra_give_away_qty);
  // Per-batch input claim → falls back to summed consumption when the
  // operator opened the batch without entering an input qty.
  const claimedInput = numOf(batch.input_qty_kg);
  const totalInput = claimedInput > 0 ? claimedInput : rmConsumedKg;
  const inputBasis: SummaryCardData["inputBasis"] =
    claimedInput > 0 ? "indent" : rmConsumedKg > 0 ? "consumption" : "none";
  // Conservation identity + balance check
  const totalAccounted = fgOutKg + lossKg + balTotal + offgradeTotal + ctrlSample;
  const balanceDiffSrv = batch.balance_difference_qty;
  const balanceDiffComputed = totalInput > 0 ? totalInput - totalAccounted : null;
  // Prefer server-stored value (set on close), compute live for open.
  const balanceDiff = balanceDiffSrv != null
    ? numOf(balanceDiffSrv)
    : balanceDiffComputed;
  const balanceDiffPct = balanceDiff != null && totalInput > 0
    ? Math.abs(balanceDiff / totalInput) * 100
    : null;
  // The server's verdict and the BOM's tolerance. It decides the colour only:
  // a mismatch no longer stops a batch or a job card (2026-12-21).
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
    additivesKg,
    lossKg,
    balTotal,
    offgradeTotal,
    ctrlSample,
    processLossPct: pct(lossKg),
    totalLossPct: pct(lossKg + offgradeTotal),
    offgradePct: pct(offgradeTotal),
    balanceDiff,
    balanceDiffPct,
    isBalanced,
    tolerancePct: tolFrac * 100,
    inputBasis,
  };
}

// The RM/PM consumption catalogue computeBatchSummary keys against (RM vs PM
// classification). Derived from the JC's BOM (falling back to indents), with the
// SFG/WIP input line dropped on producer stages (it's the OUTPUT there, not a
// consumable). Extracted so the Boxes tab can drive the same live accounting the
// Accounting tab does, from the one detail object both tabs already share.
export function computeArticles(detail: AccountingDetail): BatchSummaryArticle[] {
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

export type SummaryCardData = {
  /** RM taken (kg) — shown as "RM Taken"; the field keeps its old name.
   *  Prefers canonical (rm_issued + carried_in) when the indent flow ran;
   *  falls back to sum of typed RM consumption_lines when the operator
   *  entered values directly. PM rows are NEVER counted — they're
   *  packaging, not RM-to-FG mass. Also the balance-difference denominator. */
  rmConsumedKg: number;
  fgOutKg: number;
  /** Additives consumption total (kg).  Display-only — flagged in the
   *  summary as a "data-keeping" loss bucket that does NOT feed the
   *  conservation identity (additives are 100 % consumed by intent, so
   *  they would otherwise create artificial imbalance). */
  additivesKg: number;
  /** The loss as ONE figure (kg): process loss + wastage + any giveaway.
   *  Worked out for a batch that can still change (RM taken less what came
   *  out); as saved for a closed one. There is no separate EGA figure. */
  lossKg: number;
  balTotal: number;
  offgradeTotal: number;
  ctrlSample: number;
  /** lossKg as a share of FG output. */
  processLossPct: number | null;
  /** Loss + off-grade as a share of FG output. */
  totalLossPct: number | null;
  offgradePct: number | null;
  balanceDiff: number | null;
  balanceDiffPct: number | null;
  /** Whether the figures tally within the BOM's tolerance. Colour only —
   *  false shows in amber; it stops nothing (21 Dec 2026). */
  isBalanced: boolean | null;
  /** The BOM's tolerance (%-units; the server stores a fraction). */
  tolerancePct: number;
  /** Which input source the balance check is using. "indent" =
   *  canonical rm_issued + carried_in. "consumption" = operator-typed
   *  sum of RM consumption_lines (fallback when no indent). "none" =
   *  insufficient data, balance check skipped. */
  inputBasis: "indent" | "consumption" | "none";
};

/** The job card's figures across its batches: the mass buckets summed, the
 *  percentages and the balance verdict worked out again from the sums (the
 *  Accounting tab's TOTAL). An input typed on a batch counts for that batch,
 *  else its RM taken. */
export function rollUpSummaries(
  perBatch: readonly { batch: AccountingBatch; summary: SummaryCardData }[],
  toleranceFrac: number,
  tolerancePctUnits: number,
): SummaryCardData {
  let rmConsumedKg = 0, fgOutKg = 0, additivesKg = 0;
  let lossKg = 0, balTotal = 0, offgradeTotal = 0, ctrlSample = 0;
  let totalInput = 0;
  for (const { batch, summary: s } of perBatch) {
    rmConsumedKg  += s.rmConsumedKg;
    fgOutKg       += s.fgOutKg;
    additivesKg   += s.additivesKg;
    lossKg        += s.lossKg;
    balTotal      += s.balTotal;
    offgradeTotal += s.offgradeTotal;
    ctrlSample    += s.ctrlSample;
    const claimed = numOf(batch.input_qty_kg ?? 0);
    totalInput += claimed > 0 ? claimed : s.rmConsumedKg;
  }
  // lossKg already holds wastage and any giveaway (one merged figure).
  const totalAccounted =
    fgOutKg + lossKg + balTotal + offgradeTotal + ctrlSample;
  const balanceDiff = totalInput > 0 ? totalInput - totalAccounted : null;
  const balanceDiffPct = balanceDiff != null && totalInput > 0
    ? Math.abs(balanceDiff / totalInput) * 100
    : null;
  const isBalanced = isWithinBalance(balanceDiff, totalInput, toleranceFrac);
  const denom = fgOutKg;
  const pct = (n: number) => denom > 0 ? (n / denom) * 100 : null;
  return {
    rmConsumedKg, fgOutKg, additivesKg,
    lossKg, balTotal, offgradeTotal, ctrlSample,
    processLossPct: pct(lossKg),
    totalLossPct: pct(lossKg + offgradeTotal),
    offgradePct: pct(offgradeTotal),
    balanceDiff,
    balanceDiffPct,
    isBalanced,
    tolerancePct: tolerancePctUnits,
    inputBasis: totalInput > 0 ? "indent" : "none",
  };
}

/** One material's figures over the given batches, in its own unit. */
export type MaterialTotal = {
  key: string;
  name: string;
  itemType: string;
  uom: string;
  consumed: number;
  balance: number;
  offgrade: number;
};

const upper = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
const keyOf = (a: BatchSummaryArticle) => (a.bom_line_id != null ? `b${a.bom_line_id}` : `n${a.material_sku_name}`);

/** Per material, over every batch: taken (consumption), returned to store
 *  (balance) and off-grade (wastage and QC sample apart), read per batch as
 *  the Accounting tab reads them. Materials in the catalogue come first, in
 *  its order; a figure saved for a material the catalogue lacks gets its own
 *  row after them (an RM in kg). An off-grade row matches its material on the
 *  BOM line when both have one, else on the name; one naming no material
 *  belongs to none (it still counts in the job card's off-grade total). */
export function materialTotals(
  detail: AccountingDetail,
  batches: readonly AccountingBatch[],
  articles: readonly BatchSummaryArticle[],
): MaterialTotal[] {
  const rows = new Map<string, MaterialTotal & { bomLineId: number | null }>();
  for (const a of articles) {
    const key = keyOf(a);
    if (!rows.has(key)) {
      rows.set(key, { key, name: a.material_sku_name, itemType: a.item_type, uom: a.uom,
                      consumed: 0, balance: 0, offgrade: 0, bomLineId: a.bom_line_id });
    }
  }
  const rowFor = (key: string) => {
    let r = rows.get(key);
    if (!r) {
      r = { key, name: key.startsWith("n") ? key.slice(1) : key, itemType: "RM", uom: "kg",
            consumed: 0, balance: 0, offgrade: 0, bomLineId: null };
      rows.set(key, r);
    }
    return r;
  };
  for (const b of batches) {
    const consumption = consumptionStateFromDetail(detail.consumption_lines, b.batch_id, articles);
    for (const [k, v] of Object.entries(consumption)) rowFor(k).consumed += numOf(v);
    const balance = balanceStateFromDetail(detail.balance_materials, b.batch_id, articles);
    for (const [k, v] of Object.entries(balance)) rowFor(k).balance += numOf(v);
    const rejections = rejectionsFromDetail(detail.byproducts, detail.balance_materials, b.batch_id)
      .filter((r) => r.category !== "control_sample" && r.category !== "wastage");
    for (const r of rejections) {
      const hit = [...rows.values()].find((m) =>
        r.bomLineId != null && m.bomLineId != null
          ? r.bomLineId === m.bomLineId
          : upper(r.materialName) !== "" && upper(r.materialName) === upper(m.name));
      if (hit) hit.offgrade += numOf(r.qty);
    }
  }
  return [...rows.values()].map(({ key, name, itemType, uom, consumed, balance, offgrade }) =>
    ({ key, name, itemType, uom, consumed, balance, offgrade }));
}

/** Additives by name over every batch (kg: the form records no unit). */
export function additiveTotals(
  detail: AccountingDetail,
  batches: readonly AccountingBatch[],
): { name: string; qtyKg: number }[] {
  const out = new Map<string, number>();
  for (const b of batches) {
    for (const a of additivesFromDetail(detail.additives, b.batch_id)) {
      const name = (a.sku_name === "_other" ? a.custom_name : a.sku_name) || "(unnamed additive)";
      const q = numOf(a.qty);
      if (q > 0 || name !== "(unnamed additive)") out.set(name, (out.get(name) ?? 0) + q);
    }
  }
  return [...out.entries()].map(([name, qtyKg]) => ({ name, qtyKg }));
}
