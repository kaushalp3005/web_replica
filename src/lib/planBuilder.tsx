"use client";

// Shared plan-builder ("Selected for Plan") module.
//
// Extracted from the Planning page (app/modules/production/planning/page.tsx)
// so the SO-Creation page can host the same per-article plan-builder with
// full parity — per-card pack count / quantity / deadline / factory picker,
// drag-reorder/merge/add/refresh process-steps editor, read-only BOM
// materials list, and a Create-Plan path that posts the operator's overrides
// to /plans-v2.
//
// Behaviour is byte-identical to the planning page's plan-builder; only the
// import sources changed and the page-coupled `toggleSelection` was split
// into a caller-driven `selectRow(row)` / `deselect(id)` pair so a consumer
// that owns the selection elsewhere (the SO-Creation article checkboxes)
// can feed rows in.
//
// Planning still owns its own copy for now (DO NOT modify it) — it will
// adopt this module in a later step. Keeping the two in sync until then is
// deliberate: extracting without touching planning avoids regressions.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  type FulfillmentRow,
  type CreateBomLineInput,
  createPlan,
  createBomMaster,
  fetchFulfillmentDetail,
  fmtKg,
  fmtUnits,
  fmtDeadline,
  deadlineTone,
} from "@/lib/fulfillment";
import { PROCESS_OPTIONS, canonProcess, stageFromProcess } from "@/lib/processCatalog";
import { userHasAnyWarehouse } from "@/lib/warehouseScope";
import { lookupSku } from "@/lib/so";
import { searchBomMaterials, type BomMaterialOption } from "@/lib/bom";
import { SearchSelect } from "@/components/SearchSelect";
import { MaterialBrowser, type BrowsedMaterial } from "@/components/MaterialBrowser";
import {
  cellText, commonFactory, earliestDate, factorySummary, groupBySo, onlyFactory, parseQtyInput,
} from "@/lib/selectedGroups";
import { GRID_HEAD_ROW, GRID_TABLE, GRID_TD, GRID_TH, GRID_WRAP } from "@/lib/gridTable";
import { friendlyApiError } from "@/lib/apiErrors";
import { cardsToReloadBom } from "@/lib/planBuilderBom";
import {
  defaultCardPcs, lineLinks, linePcs, pcsNotReady, pcsNotReadyMessage, planGroupKey, updateIfPresent,
} from "@/lib/planBuilderLines";
import { fetchProjectionBom } from "@/lib/projectionOrders";
import {
  groupEntity, isProjectionRow, resolvePlanEntities, type Entity, type ProjectionRow,
} from "@/lib/projectionOrdersRules";
import {
  PRODUCTION_FLOORS, allowedFloorsFor as allowedFloorsIn, bomDefaultFloor, bomFloorsOffered, normaliseFloor, type FloorRule,
} from "@/lib/floorChoices";
import type { UserScope } from "@/lib/user";

// ── Factory + floor masters ─────────────────────────────────────────────
//
// Hard-coded per business rules (mirrors fulfillment.js:1234-1242). The
// canonical place for these is a backend master in a later iteration; for
// now the values match the Electron client byte-for-byte so plans created
// here look identical downstream.

export const FACTORY_TO_WAREHOUSE = { W202: "W-202", A185: "A-185" } as const;
export type FactoryCode = keyof typeof FACTORY_TO_WAREHOUSE;

// The production floors live in lib/floorChoices now (one list for every picker).
export const FLOORS_BY_FACTORY: Record<FactoryCode, readonly string[]> = {
  W202: PRODUCTION_FLOORS.W202,
  A185: PRODUCTION_FLOORS.A185,
};

// Intersect the master with the user's scope. Admin or empty scope ⇒ no
// restriction. Mirrors fulfillment.js:1264 / 1271.  Uses the shared
// warehouseScope matcher so admin-typed variants ("W-202" vs "W202"
// vs "w-202") all resolve cleanly.
export function allowedFactoryCodes(scope: UserScope): FactoryCode[] {
  const all = Object.keys(FACTORY_TO_WAREHOUSE) as FactoryCode[];
  if (scope.isAdmin) return all;
  if (!scope.warehouses.length) return all;
  return all.filter((code) =>
    userHasAnyWarehouse(scope.warehouses, [
      FACTORY_TO_WAREHOUSE[code],  // "W-202"
      code,                        // "W202"
    ]),
  );
}

// The floors this person may plan in a factory, by lib/floorChoices' rule (the
// one every floor picker uses): planners (plans › approve, rule.anyFloorInFactory)
// any floor of it, others with floor grants their own. Grants match ignoring
// case, as on the server: a grant typed "roasting area" offers "Roasting Area".
export function allowedFloorsFor(
  scope: UserScope,
  factory: FactoryCode | undefined,
  rule: FloorRule = {},
): string[] {
  return factory ? allowedFloorsIn(scope, factory, rule) : [];
}

// ── Per-card configuration (Selected Articles panel) ────────────────────

export interface PlanStep {
  process_name: string | null;
  stage: string | null;
  floor: string | null;
  std_time_min: number | null;
  loss_pct: number | null;
}

// Subset of fulfillment_v2's BOM line shape (services/fulfillment_v2.py
// _build_line) — we display material / qty-per-unit / uom / loss% / item-type
// on the planning card. Other fields (gross_requirement_kg, inventory_status,
// shortage_kg, etc.) come back too but planning leaves shortage/inventory
// rendering to the Plan-Detail page where the operator can act on it.
export interface BomLineRow {
  /** bom_line.bom_line_id — kept so an edit can be matched back to its row
   *  by whichever save path is wired up for it. Null for a line the server
   *  synthesised (e.g. an override-added item). */
  bom_line_id?: number | null;
  material_sku_name: string | null;
  item_type: string | null;
  quantity_per_unit: number | null;
  loss_pct: number | null;
  uom: string | null;
  is_removed?: boolean | null;
}

// Operator overrides that flow into the plan body on Create Plan.
// `steps` are seeded from the BOM's process_routes on first expand and can
// be reordered + assigned a floor by the operator.
export interface CardOverride {
  qty_kg?: number;
  qty_units?: number;
  deadline_date?: string;        // YYYY-MM-DD
  factory?: FactoryCode;
  steps?: PlanStep[];
  stepsLoaded?: boolean;
  stepsLoading?: boolean;
  bomNote?: string | null;
  bomId?: number | null;
  /** BOM materials list (read-only on the planning card). Loaded alongside
   *  process steps in ensureStepsLoaded. Empty array when no BOM exists. */
  bomLines?: BomLineRow[];
  /** bom_header.floors as stored (free text, one entry per floor). Step floors
   *  are pre-filled from it when it names exactly one floor of the factory. */
  bomFloors?: string[];
}

// Pre-fill the floor of every step that has none from the article's BOM. Only
// blank floors are touched, so a floor the planner picked is never overwritten,
// and what is filled in lives on this card (this process order) only.
function seedStepFloors(
  steps: PlanStep[] | undefined, bomFloors: string[] | undefined, allowed: readonly string[],
): PlanStep[] | undefined {
  if (!steps?.length) return steps;
  const floor = bomDefaultFloor(bomFloors, allowed);
  if (!floor || steps.every((s) => !!s.floor)) return steps;
  return steps.map((s) => (s.floor ? s : { ...s, floor }));
}

// ── Helpers ──────────────────────────────────────────────────────────────

function toNum(v: number | string | null | undefined): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

// ── Hook ────────────────────────────────────────────────────────────────
//
// Holds the selection + per-card override state and every card handler.
// The consumer owns when a row is selected (selectRow) / deselected
// (deselect); everything else mirrors the planning page's in-component
// handlers exactly.

export interface UsePlanBuilder {
  selectedIds: Set<number>;
  cardCfg: Map<number, CardOverride>;
  selectedRowsCache: Map<number, FulfillmentRow>;
  expandedCardId: number | null;
  creatingPlan: boolean;
  factoryOpts: FactoryCode[];
  isSelected: (id: number) => boolean;
  selectRow: (row: FulfillmentRow) => void;
  deselect: (id: number) => void;
  clearAllSelection: () => void;
  setExpandedCardId: React.Dispatch<React.SetStateAction<number | null>>;
  patchCardOverride: (id: number, patch: Partial<CardOverride>) => void;
  resetCardOverride: (id: number) => void;
  moveCardStep: (id: number, fromIdx: number, toIdx: number) => void;
  setCardStepFloor: (id: number, idx: number, floor: string | null) => void;
  addCardStep: (id: number) => void;
  setCardStepProcess: (id: number, idx: number, name: string | null) => void;
  removeCardStep: (id: number, idx: number) => void;
  mergeCardSteps: (id: number, idxs: number[]) => void;
  setCardFactory: (id: number, factory: FactoryCode | undefined) => void;
  ensureStepsLoaded: (id: number, force?: boolean) => Promise<void>;
  refreshCardSteps: (id: number) => void;
  /** Reload the BOM on every selected card that already shows one (the
   *  per-card refresh, for all of them). Returns how many cards it reloads. */
  refreshSelectedBoms: () => number;
  /** Create a master BOM for a card's SKU (inline "Add BOM"), then reload its
   *  materials. Resolves true on success. */
  createCardBom: (id: number, lines: CreateBomLineInput[]) => Promise<boolean>;
  /** Resolves to true when a plan was created (selection cleared), false on a
   *  validation early-return or API failure — lets callers mirror the clear. */
  onCreatePlan: () => Promise<boolean>;
  /** Projection cards Create is waiting on a CFPL / CDPL pick for (the page
   *  shows the prompt), else null. */
  entityAsk: ProjectionRow[] | null;
  /** The prompt's answer: a company per projection card id, or null = cancel. */
  answerEntityAsk: (picks: Map<number, Entity> | null) => void;
  /** The plans the last Create Plan made, newest set only — the page shows them
   *  where the selection was. Empty until a plan is created or after dismissing. */
  createdPlanIds: number[];
  dismissCreatedPlans: () => void;
}

export function usePlanBuilder(opts: {
  entity: "" | "cfpl" | "cdpl";
  scope: UserScope;
  /** Holds plans › approve: may plan any floor of the factory (lib/floorChoices). */
  anyFloorInFactory?: boolean;
  onToast: (msg: string) => void;
}): UsePlanBuilder {
  const { entity, scope, anyFloorInFactory = false, onToast } = opts;
  const factoryOpts = useMemo(() => allowedFactoryCodes(scope), [scope]);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  // Per-card overrides for the selected-articles panel: each entry can hold
  // a custom qty_kg, qty_units, and deadline_date that replace the row's
  // defaults when the operator hits Create Plan. Mirrors `cardCfgMap` in
  // frontend_replica/.../fulfillment.js:1228.
  const [cardCfg, setCardCfg] = useState<Map<number, CardOverride>>(new Map());
  // Snapshot of every selected article's row data, keyed by fulfillment_id.
  // Decouples the Selected Articles panel from the LIST view — populated on
  // selection, dropped on deselection / Clear all.
  const [selectedRowsCache, setSelectedRowsCache] = useState<Map<number, FulfillmentRow>>(new Map());
  const [expandedCardId, setExpandedCardId] = useState<number | null>(null);
  const [creatingPlan, setCreatingPlan] = useState(false);
  // Create asks CFPL or CDPL for each projection card (a projection has no
  // entity): the cards asked about, and the waiting Create's resolver.
  const [entityAsk, setEntityAsk] = useState<ProjectionRow[] | null>(null);
  const entityAskResolve = useRef<((picks: Map<number, Entity> | null) => void) | null>(null);
  const answerEntityAsk = useCallback((picks: Map<number, Entity> | null) => {
    const resolve = entityAskResolve.current;
    entityAskResolve.current = null;
    setEntityAsk(null);
    resolve?.(picks);
  }, []);
  const [createdPlanIds, setCreatedPlanIds] = useState<number[]>([]);
  const dismissCreatedPlans = useCallback(() => setCreatedPlanIds([]), []);

  const isSelected = useCallback((id: number) => selectedIds.has(id), [selectedIds]);

  // selectRow — add path of planning's toggleSelection, but the CALLER
  // supplies the row (the SO-Creation page resolves the fulfillment row
  // from the checked so_line). Snapshots the row so the card survives a
  // filter change that removes this article from the list view.
  const selectRow = useCallback((row: FulfillmentRow) => {
    const id = row.fulfillment_id;
    setSelectedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setSelectedRowsCache((m) => {
      const nm = new Map(m);
      nm.set(id, row);
      return nm;
    });
  }, []);

  // deselect — remove path of planning's toggleSelection. Drops the
  // per-card override, collapses the card if it was expanded, and drops
  // the row from the cache so the panel stops rendering it.
  const deselect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setCardCfg((m) => {
      if (!m.has(id)) return m;
      const nm = new Map(m);
      nm.delete(id);
      return nm;
    });
    setExpandedCardId((c) => (c === id ? null : c));
    setSelectedRowsCache((m) => {
      if (!m.has(id)) return m;
      const nm = new Map(m);
      nm.delete(id);
      return nm;
    });
  }, []);

  const clearAllSelection = useCallback(() => {
    setSelectedIds(new Set());
    setCardCfg(new Map());
    setSelectedRowsCache(new Map());
    setExpandedCardId(null);
  }, []);

  const patchCardOverride = useCallback((id: number, patch: Partial<CardOverride>) => {
    setCardCfg((m) => {
      const nm = new Map(m);
      const cur = nm.get(id) ?? {};
      const merged = { ...cur, ...patch };
      // Drop empty entries so the map stays small — but only when NO override
      // dimension is set. A chosen factory and a hand-edited step route are
      // real operator overrides too, so clearing just the qty/deadline fields
      // must not silently discard a card that already carries a factory or a
      // configured route. (Deselection removes the entry via deselect/
      // clearAllSelection, so this pruning is purely for cleared fields.)
      const isEmpty =
        merged.qty_kg == null &&
        merged.qty_units == null &&
        (merged.deadline_date == null || merged.deadline_date === "") &&
        merged.factory == null &&
        (merged.steps == null || merged.steps.length === 0);
      if (isEmpty) nm.delete(id); else nm.set(id, merged);
      return nm;
    });
  }, []);

  const resetCardOverride = useCallback((id: number) => {
    setCardCfg((m) => {
      if (!m.has(id)) return m;
      const nm = new Map(m);
      nm.delete(id);
      return nm;
    });
  }, []);

  // Reorder a card's step list (operator drags / clicks up-down). Both
  // indices are checked against the current array length so a stale UI
  // event can't silently corrupt state.
  const moveCardStep = useCallback((id: number, fromIdx: number, toIdx: number) => {
    setCardCfg((m) => {
      const cur = m.get(id);
      if (!cur?.steps) return m;
      if (
        fromIdx < 0 || fromIdx >= cur.steps.length ||
        toIdx   < 0 || toIdx   >= cur.steps.length ||
        fromIdx === toIdx
      ) return m;
      const next = cur.steps.slice();
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      const nm = new Map(m);
      nm.set(id, { ...cur, steps: next });
      return nm;
    });
  }, []);

  const setCardStepFloor = useCallback((id: number, idx: number, floor: string | null) => {
    setCardCfg((m) => {
      const cur = m.get(id);
      if (!cur?.steps || idx < 0 || idx >= cur.steps.length) return m;
      const next = cur.steps.slice();
      next[idx] = { ...next[idx], floor };
      const nm = new Map(m);
      nm.set(id, { ...cur, steps: next });
      return nm;
    });
  }, []);

  // Append a blank step at the end. The operator picks a process name
  // (or leaves it blank for later), assigns a floor, and optionally
  // edits std_time_min / loss_pct via the existing per-step UI. The
  // step inherits no defaults from the BOM — it's a true add.
  const addCardStep = useCallback((id: number) => {
    setCardCfg((m) => {
      const cur = m.get(id) ?? {};
      const next: PlanStep[] = [
        ...(cur.steps ?? []),
        {
          process_name: null,
          stage: null,
          floor: null,
          std_time_min: null,
          loss_pct: null,
        },
      ];
      const nm = new Map(m);
      nm.set(id, { ...cur, steps: next });
      return nm;
    });
  }, []);

  // Change a single step's process_name. Canon'd through canonProcess()
  // so picking "De-Seeding" out of the dropdown stores it as the
  // canonical "De-seeding". stage auto-derives from the chosen process
  // because job_card_v2.stage is NOT NULL — keeping them in sync here
  // means the downstream JC creation doesn't 500 when a custom-added
  // step makes it to /approve.
  const setCardStepProcess = useCallback((id: number, idx: number, name: string | null) => {
    setCardCfg((m) => {
      const cur = m.get(id);
      if (!cur?.steps || idx < 0 || idx >= cur.steps.length) return m;
      const canoned = canonProcess(name);
      const next = cur.steps.slice();
      next[idx] = {
        ...next[idx],
        process_name: canoned,
        stage: stageFromProcess(canoned),
      };
      const nm = new Map(m);
      nm.set(id, { ...cur, steps: next });
      return nm;
    });
  }, []);

  // Remove a single step from a card. Bounded by 1 so the operator can't
  // accidentally empty the step list — if they really want to start over
  // they can use Refresh which reloads the BOM defaults.
  const removeCardStep = useCallback((id: number, idx: number) => {
    setCardCfg((m) => {
      const cur = m.get(id);
      if (!cur?.steps || idx < 0 || idx >= cur.steps.length) return m;
      if (cur.steps.length <= 1) return m;
      const next = cur.steps.slice();
      next.splice(idx, 1);
      const nm = new Map(m);
      nm.set(id, { ...cur, steps: next });
      return nm;
    });
  }, []);

  // Combine a set of selected step indices into a single step. Mirrors
  // fulfillment.js:1883 mergeSelected:
  //   • process_name  → joined with " + " so the operator can still tell
  //                     which sub-processes rolled up
  //   • stage         → keep the first selected (concat is too noisy)
  //   • floor         → first non-null wins; conflict → null so the
  //                     operator picks deliberately
  //   • std_time_min  → SUM (steps run sequentially after the merge)
  //   • loss_pct      → MAX (summing can overshoot 100% for two lossy steps)
  //
  // The merged step takes the FIRST selected slot; remaining selections are
  // dropped. Returns silently if fewer than 2 valid indices were passed —
  // the toolbar already guards the button state.
  const mergeCardSteps = useCallback((id: number, idxs: number[]) => {
    setCardCfg((m) => {
      const cur = m.get(id);
      if (!cur?.steps) return m;
      const sorted = [...new Set(idxs)].sort((a, b) => a - b);
      const valid = sorted.filter((i) => i >= 0 && i < cur.steps!.length);
      if (valid.length < 2) return m;

      const picked = valid.map((i) => cur.steps![i]);
      const floors = picked.map((s) => s.floor).filter((f): f is string => !!f);
      const uniqueFloors = new Set(floors);
      const mergedFloor = uniqueFloors.size === 1 ? [...uniqueFloors][0] : null;
      const anyTime = picked.some((s) => Number.isFinite(Number(s.std_time_min)));
      const totalTime = anyTime
        ? picked.reduce(
            (acc, s) =>
              acc + (Number.isFinite(Number(s.std_time_min)) ? Number(s.std_time_min) : 0),
            0,
          )
        : null;
      const anyLoss = picked.some((s) => Number.isFinite(Number(s.loss_pct)));
      const maxLoss = anyLoss
        ? picked.reduce(
            (acc, s) =>
              Number.isFinite(Number(s.loss_pct)) ? Math.max(acc, Number(s.loss_pct)) : acc,
            0,
          )
        : null;

      // Stage selection: if ANY of the picked steps is a packing stage,
      // promote the merged step to that packing stage — otherwise keep
      // the first one as the comment above describes. Without this, a
      // {Sorting, Packaging} merge took picked[0].stage='sorting' and
      // EGA / PM Variance / wastage attribution silently disappeared
      // because both the frontend (isPackingStageJc) and the backend
      // (is_packing_stage in job_card_v2.py) classify stages by the
      // "packing" / "packaging" tokens in the stage string. The merged
      // process_name keeps "+ Packaging" so the operator sees the right
      // label even when sorting comes first; only the canonical `stage`
      // needed promotion.
      const PACKING_TOKENS = ["packaging", "packing"];
      const isPackingStage = (st: string | null | undefined) =>
        !!st && PACKING_TOKENS.some((t) => st.toLowerCase().includes(t));
      const packingPick = picked.find((s) => isPackingStage(s.stage));
      const merged: PlanStep = {
        process_name: picked.map((s) => s.process_name || "—").join(" + "),
        stage: packingPick?.stage ?? picked[0].stage ?? null,
        floor: mergedFloor,
        std_time_min: totalTime,
        loss_pct: maxLoss,
      };

      const [firstIdx, ...restIdxs] = valid;
      const next = cur.steps.slice();
      // Remove trailing duplicates first (right-to-left so earlier indices
      // remain stable while we splice).
      [...restIdxs].reverse().forEach((i) => next.splice(i, 1));
      next[firstIdx] = merged;

      const nm = new Map(m);
      nm.set(id, { ...cur, steps: next });
      return nm;
    });
  }, []);

  // Changing factory invalidates floors that aren't valid for the new one.
  // Mirrors fulfillment.js:1704 — quietly drop any floor that's no longer
  // in the allowed set rather than surface a confusing toast.
  const setCardFactory = useCallback((id: number, factory: FactoryCode | undefined) => {
    setCardCfg((m) => {
      const cur = m.get(id) ?? {};
      const allowed = factory
        ? new Set(allowedFloorsFor(scope, factory, { anyFloorInFactory }).map(normaliseFloor))
        : null;
      let steps = cur.steps;
      if (steps && allowed) {
        steps = steps.map((s) =>
          s.floor && !allowed.has(normaliseFloor(s.floor)) ? { ...s, floor: null } : s,
        );
      } else if (steps && factory === undefined) {
        // Factory cleared → no floors are valid until a factory is picked.
        steps = steps.map((s) => (s.floor ? { ...s, floor: null } : s));
      }
      if (factory) {
        steps = seedStepFloors(steps, cur.bomFloors, allowedFloorsFor(scope, factory, { anyFloorInFactory }));
      }
      const nm = new Map(m);
      nm.set(id, { ...cur, factory, steps });
      return nm;
    });
  }, [scope, anyFloorInFactory]);

  // An account with access to exactly one factory: that factory is every
  // card's factory without asking. Fills any selected card that has none —
  // including cards selected (or restored from the page cache) before the
  // user's scope loaded, and a card whose override was reset. With several
  // factories nothing is guessed; the SO row's dropdown sets them.
  useEffect(() => {
    const only = onlyFactory(factoryOpts);
    if (!only) return;
    const missing = Array.from(selectedIds).filter((id) => !cardCfg.get(id)?.factory);
    if (missing.length === 0) return;
    // Deferred past the effect body (react-hooks/set-state-in-effect), as elsewhere here.
    queueMicrotask(() => { for (const id of missing) setCardFactory(id, only); });
  }, [factoryOpts, selectedIds, cardCfg, setCardFactory]);

  // Fetch the BOM's process_routes ONCE per card and snapshot them as
  // editable PlanSteps. Cached via stepsLoaded so re-expanding the card
  // doesn't re-fetch. Mirrors fulfillment.js:1736 ensureStepsLoaded().
  //
  // `force=true` is the refresh path: clears the existing steps + loaded
  // flags FIRST so the fetch always runs. Used by the per-card refresh
  // button when the operator wants to undo a step-removal by reloading
  // the BOM defaults. Floor / time / loss assignments on the affected
  // card are lost (that's the point of refresh); other cards keep their
  // state because each card's cfg is independent.
  const cardCfgRef = useRef(cardCfg);
  cardCfgRef.current = cardCfg;
  const ensureStepsLoaded = useCallback(async (id: number, force = false) => {
    const cur = cardCfgRef.current.get(id);
    if (!force && (cur?.stepsLoaded || cur?.stepsLoading)) return;
    setCardCfg((m) => {
      const nm = new Map(m);
      const prev = m.get(id) ?? {};
      nm.set(id, {
        ...prev,
        stepsLoading: true,
        ...(force ? { steps: undefined, stepsLoaded: false, bomNote: null, bomLines: undefined } : {}),
      });
      return nm;
    });
    try {
      // A projection card's id is -projection_id (projectionOrdersRules): its BOM
      // comes from the projection's article, in the same shape as an SO row's.
      const data = id < 0 ? await fetchProjectionBom(-id) : await fetchFulfillmentDetail(id);
      const routes = data.bom?.process_routes ?? [];
      const sorted = [...routes].sort(
        (a, b) => (a.step_number ?? 0) - (b.step_number ?? 0),
      );
      const steps: PlanStep[] = sorted.map((r) => ({
        process_name: r.process_name ?? null,
        stage: r.stage ?? null,
        floor: null,
        std_time_min: r.std_time_min ?? null,
        loss_pct: r.loss_pct ?? null,
      }));
      const rawFloors = (data.bom as { floors?: unknown } | undefined)?.floors;
      const bomFloors = Array.isArray(rawFloors)
        ? rawFloors.map((f) => String(f ?? "").trim()).filter(Boolean)
        : [];
      const rawLines = (data.bom?.lines ?? []) as Array<Record<string, unknown>>;
      const bomLines: BomLineRow[] = rawLines
        .filter((l) => !(l.is_removed === true))
        .map((l) => ({
          bom_line_id: typeof l.bom_line_id === "number" ? l.bom_line_id : null,
          material_sku_name: (l.material_sku_name as string | null) ?? null,
          item_type: (l.item_type as string | null) ?? null,
          quantity_per_unit:
            typeof l.quantity_per_unit === "number"
              ? l.quantity_per_unit
              : l.quantity_per_unit != null
                ? Number(l.quantity_per_unit) || null
                : null,
          loss_pct:
            typeof l.loss_pct === "number"
              ? l.loss_pct
              : l.loss_pct != null
                ? Number(l.loss_pct) || null
                : null,
          uom: (l.uom as string | null) ?? null,
          is_removed: (l.is_removed as boolean | null) ?? false,
        }));
      const packSizeKg = (data.bom as { pack_size_kg?: number | null } | undefined)?.pack_size_kg ?? null;
      // A projection has no pcs of its own: its card's pcs are its kg ÷ the
      // article master's uom, or ÷ this pack size when the master has none
      // (planBuilderLines.defaultCardPcs). Kept on the row, not as typed pcs,
      // so a Reset or a new kg works them out again.
      if (id < 0) {
        setSelectedRowsCache((m) => updateIfPresent(m, id, (row) => ({ ...row, pack_size_kg: packSizeKg })));
      }
      // A card unticked (or reset) while its BOM loaded stays as it is now.
      setCardCfg((m) => updateIfPresent(m, id, (prev) => ({
        ...prev,
        steps: prev.factory
          ? seedStepFloors(steps, bomFloors, allowedFloorsFor(scope, prev.factory, { anyFloorInFactory }))
          : steps,
        stepsLoaded: true,
        stepsLoading: false,
        bomNote: data.bom?.bom_note ?? null,
        bomId: data.bom?.bom_id ?? null,
        bomLines,
        bomFloors,
      })));
    } catch (e) {
      setCardCfg((m) => updateIfPresent(m, id, (prev) => ({
        ...prev,
        steps: [],
        stepsLoaded: true,
        stepsLoading: false,
        bomNote: `Failed to load BOM: ${friendlyApiError(e)}`,
        bomLines: [],
      })));
    }
  }, [scope, anyFloorInFactory]);

  // Reload a single card's steps from the BOM, leaving every other card's
  // state alone. Used by the per-card refresh button when the operator
  // wants to recover after removing a step by mistake.
  const refreshCardSteps = useCallback((id: number) => {
    void ensureStepsLoaded(id, true);
  }, [ensureStepsLoaded]);

  // Stable refs so onCreatePlan stays referentially constant while always
  // reading the latest selection / overrides.
  const selectedRowsCacheRef = useRef(selectedRowsCache);
  selectedRowsCacheRef.current = selectedRowsCache;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  // Sync on the SO Creation page: a card keeps the BOM it loaded when first
  // opened, so a BOM saved or changed since then doesn't show. Reload every
  // selected card that shows a BOM, exactly as its own refresh button does.
  const refreshSelectedBoms = useCallback((): number => {
    const ids = cardsToReloadBom(selectedIdsRef.current, cardCfgRef.current);
    for (const id of ids) void ensureStepsLoaded(id, true);
    return ids.length;
  }, [ensureStepsLoaded]);

  // Inline "Add BOM" from a card: POST the master BOM for that SKU, then force
  // a re-pull so the read-only materials table + bomId repopulate. Keeps
  // onToast/ensureStepsLoaded in hook scope (the card only passes the lines up).
  const createCardBom = useCallback(
    async (id: number, lines: CreateBomLineInput[]): Promise<boolean> => {
      const row = selectedRowsCacheRef.current.get(id);
      const fg = row?.fg_sku_name?.trim();
      const ent = (row?.entity || entity || "").toLowerCase();
      if (!fg) { onToast("Missing SKU name — cannot create BOM."); return false; }
      if (ent !== "cfpl" && ent !== "cdpl") {
        onToast("Missing/invalid entity (cfpl|cdpl) — cannot create BOM.");
        return false;
      }
      if (lines.length === 0) { onToast("Add at least one material line."); return false; }
      try {
        await createBomMaster({ fg_sku_name: fg, entity: ent, lines });
        onToast("BOM saved. Reloading materials…");
        await ensureStepsLoaded(id, true); // force re-pull → repopulates bomLines/bomId
        return true;
      } catch (e) {
        onToast(`Create BOM failed: ${friendlyApiError(e)}`);
        return false;
      }
    },
    [ensureStepsLoaded, onToast, entity],
  );

  const onCreatePlan = useCallback(async () => {
    if (selectedIdsRef.current.size === 0) {
      onToast("Select at least one article.");
      return false;
    }
    // The hook doesn't own a page `rows` array — iterate the snapshot cache
    // (every selected row was cached on selection).
    const selectedRows = Array.from(selectedRowsCacheRef.current.values());
    // Plan entity comes from the SELECTED ROWS, not the entity selector — the
    // selector is just a listing filter, so selection survives an entity switch.
    // A plan is scoped to ONE entity (CFPL/CDPL); SO cards of both are rejected
    // rather than silently POSTing one entity linked to the other entity's
    // fulfillment rows (the cross-entity corruption SO-1 guarded against), and
    // fall back to the selector only if they carry no entity of their own.
    // Projection cards have no entity: the operator picks one for each below,
    // after the other checks (resolvePlanEntities / groupEntity).
    const planned = resolvePlanEntities(selectedRows, entity, undefined);
    if ("error" in planned) {
      onToast(planned.error);
      return false;
    }
    // Every selected card must have a factory (it drives the card's warehouse).
    // Cards may now span factories/warehouses — we no longer force one plan;
    // instead we GROUP by (warehouse, SKU) below and create one plan per group.
    let missingFactory = 0;
    for (const r of selectedRows) {
      if (!cardCfgRef.current.get(r.fulfillment_id)?.factory) missingFactory += 1;
    }
    if (missingFactory > 0) {
      onToast(`Pick a factory for ${missingFactory} card${missingFactory === 1 ? "" : "s"} before creating the process order.`);
      return false;
    }

    // Client-side qty validation — saves a 400 round-trip and points at
    // the offending SKU. Mirrors the same check at fulfillment.js:2003.
    const validationErrs: string[] = [];
    for (const r of selectedRows) {
      const cfg = cardCfgRef.current.get(r.fulfillment_id) ?? {};
      const pendKg = toNum(r.pending_qty_kg);
      const pendUnits = r.pending_qty_units != null ? toNum(r.pending_qty_units) : null;
      const reqKg = cfg.qty_kg != null && cfg.qty_kg > 0 ? cfg.qty_kg : pendKg;
      const reqUnits = cfg.qty_units != null && cfg.qty_units > 0 ? cfg.qty_units : (pendUnits ?? 0);
      if (reqKg <= 0) {
        validationErrs.push(`${r.fg_sku_name}: qty must be > 0 (pending is ${fmtKg(pendKg)} kg)`);
        continue;
      }
      if (reqKg > pendKg + 0.001) {
        validationErrs.push(`${r.fg_sku_name}: requested ${fmtKg(reqKg)} kg > pending ${fmtKg(pendKg)} kg`);
      } else if (pendUnits != null && reqUnits > pendUnits + 0.001) {
        validationErrs.push(`${r.fg_sku_name}: requested ${fmtUnits(reqUnits)} pcs > pending ${fmtUnits(pendUnits)} pcs`);
      }
    }
    if (validationErrs.length) {
      onToast(
        `${validationErrs[0]}${validationErrs.length > 1 ? ` (+${validationErrs.length - 1} more)` : ""}`,
      );
      return false;
    }
    // A projection card's pcs come from its BOM's pack size: until that has
    // loaded (or if the load failed) its order would go with pcs = kg.
    const pcsWaiting = pcsNotReady(selectedRows, (id) => cardCfgRef.current.get(id)?.qty_units);
    if (pcsWaiting.length) {
      onToast(pcsNotReadyMessage(pcsWaiting));
      return false;
    }

    // Ask CFPL or CDPL for each projection card; Cancel creates nothing.
    let picks = new Map<number, Entity>();
    if (planned.ask.length) {
      const answer = await new Promise<Map<number, Entity> | null>((resolve) => {
        entityAskResolve.current = resolve;
        setEntityAsk(planned.ask);
      });
      if (!answer) return false;
      const again = resolvePlanEntities(selectedRows, entity, answer);
      if ("error" in again || again.ask.length) {
        onToast("Pick CFPL or CDPL for every projection before creating the process order.");
        return false;
      }
      picks = answer;
    }

    setCreatingPlan(true);
    try {
      // Use the operator's LOCAL date for plan_date — toISOString() returns
      // UTC, which silently rolls over to tomorrow's date when an IST
      // operator hits Create after ~18:30 UTC (= 00:00 IST). Building the
      // YYYY-MM-DD string from local Date getters avoids the cross-midnight
      // off-by-one without pulling in a date library.
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

      // Build ONE plan line from a selected card. Each line keeps its OWN SO
      // reference (linked_so_fulfillment_ids: [fulfillment_id]) and its own qty
      // — the SO linkage is preserved exactly as before. (Reservation adds a
      // line's full qty to EVERY linked fid, so collapsing multiple SOs into a
      // single line would over-reserve; grouping happens at the PLAN level.)
      const buildLine = (r: FulfillmentRow) => {
        const cfg = cardCfgRef.current.get(r.fulfillment_id) ?? {};
        const defaultKg = toNum(r.pending_qty_kg);
        const qtyKg = cfg.qty_kg != null && cfg.qty_kg > 0 ? cfg.qty_kg : defaultKg;
        const deadline = cfg.deadline_date && cfg.deadline_date !== ""
          ? cfg.deadline_date
          : (r.delivery_deadline ? String(r.delivery_deadline).slice(0, 10) : null);

        // Steps the operator configured. Only forward when at least one step
        // has a floor — otherwise the server snapshots bom_process_route itself.
        const userSteps = cfg.steps?.filter(Boolean) ?? [];
        const anyFloored = userSteps.some((s) => !!s.floor);
        const stepsPayload = anyFloored
          ? userSteps.map((s) => ({
              process_name: s.process_name,
              stage: s.stage,
              floor: s.floor || null,
              std_time_min: s.std_time_min,
              loss_pct: s.loss_pct,
            }))
          : undefined;
        const firstFloored = userSteps.find((s) => !!s.floor);

        return {
          fg_sku_name: r.fg_sku_name ?? "",
          customer_name: r.customer_name ?? null,
          planned_qty_kg: qtyKg,
          // planned_qty_units is NOT NULL CHECK (> 0) — always send a positive
          // count (linePcs: typed pcs, the card's default pcs, else a
          // kg-derived integer for by-weight SKUs). Do NOT send null/0
          // (create_plan would reject the whole plan).
          planned_qty_units: linePcs(r, cfg.qty_units, qtyKg),
          // An SO card links its SO row; a projection card names its projection.
          ...lineLinks(r),
          deadline_date: deadline ?? undefined,
          ...(stepsPayload ? { steps: stepsPayload } : {}),
          ...(firstFloored?.floor ? { area: firstFloored.floor } : {}),
        };
      };

      // Group selected cards into plans by (warehouse, SKU):
      //   rule 1 — same SKU (same warehouse) merges into ONE plan;
      //   rule 2 — same SKU across DIFFERENT warehouses splits into separate plans;
      //   rule 3 — a projection card always gets its own plan (planGroupKey).
      // SKU key is trimmed + lower-cased so trivial whitespace/case differences
      // don't split a group; the line still carries the original SKU name.
      const groups = new Map<string, { warehouse: string; rows: FulfillmentRow[] }>();
      for (const r of selectedRows) {
        const factory = cardCfgRef.current.get(r.fulfillment_id)!.factory as FactoryCode;
        const warehouse = FACTORY_TO_WAREHOUSE[factory];
        const key = planGroupKey(r, warehouse);
        const g = groups.get(key);
        if (g) g.rows.push(r);
        else groups.set(key, { warehouse, rows: [r] });
      }

      // One createPlan per group. Plans are independent POSTs, so a failure in
      // one doesn't roll back the others — track which succeeded.
      const createdIds: number[] = [];
      const doneFids: number[] = [];
      const failures: string[] = [];
      for (const { warehouse, rows } of groups.values()) {
        const lines = rows.map(buildLine);
        const deadlines = lines
          .map((l) => l.deadline_date)
          .filter((d): d is string => !!d)
          .sort();
        const latest = deadlines.length ? deadlines[deadlines.length - 1] : today;
        const dateTo = latest >= today ? latest : today;
        try {
          const resp = await createPlan({
            entity: groupEntity(rows[0], planned.soEntity, picks),
            warehouse,
            plan_type: "daily",
            plan_date: today,
            date_from: today,
            date_to: dateTo,
            lines,
          });
          if (resp.plan_id) createdIds.push(resp.plan_id);
          for (const r of rows) doneFids.push(r.fulfillment_id);
        } catch (e) {
          failures.push(`${rows[0].fg_sku_name ?? "article"} @ ${warehouse}: ${friendlyApiError(e)}`);
        }
      }

      if (createdIds.length) setCreatedPlanIds(createdIds);
      if (failures.length === 0) {
        onToast(
          createdIds.length === 1
            ? `Process Order ${createdIds[0]} created.`
            : `Created ${createdIds.length} process orders (${createdIds.join(", ")}).`,
        );
        clearAllSelection();
        return true;
      }
      // Partial/total failure: drop the articles whose plans WERE created (their
      // fulfillment qty is now reserved — re-running would double it), and leave
      // the failed ones selected for a retry.
      for (const fid of doneFids) deselect(fid);
      onToast(
        createdIds.length
          ? `Created ${createdIds.length} process order(s); ${failures.length} group(s) failed — ${failures[0]}`
          : `Create process order failed: ${failures[0]}`,
      );
      return false;
    } catch (e) {
      onToast(`Create process order failed: ${friendlyApiError(e)}`);
      return false;
    } finally {
      setCreatingPlan(false);
    }
  }, [entity, onToast, clearAllSelection, deselect]);

  return {
    selectedIds,
    cardCfg,
    selectedRowsCache,
    expandedCardId,
    creatingPlan,
    factoryOpts,
    isSelected,
    selectRow,
    deselect,
    clearAllSelection,
    setExpandedCardId,
    patchCardOverride,
    resetCardOverride,
    moveCardStep,
    setCardStepFloor,
    addCardStep,
    setCardStepProcess,
    removeCardStep,
    mergeCardSteps,
    setCardFactory,
    ensureStepsLoaded,
    refreshCardSteps,
    refreshSelectedBoms,
    createCardBom,
    onCreatePlan,
    entityAsk,
    answerEntityAsk,
    createdPlanIds,
    dismissCreatedPlans,
  };
}

// ── Selected articles panel ──────────────────────────────────────────────
//
// Sits between the filter toolbar and the table when there's at least one
// row checked. A table with one row per SO — its number, customer, article
// count, total qty, earliest deadline and factory status; expanding an SO lists
// its articles, and tapping an article opens its qty / deadline / factory
// editor beneath it. Edits flow back through the parent's cardCfg map and are
// read by onCreatePlan when the operator hits Create Plan in the header.
//
// The table scrolls sideways on narrow screens rather than squeezing columns.

// Table look — the Stock Take module's tables (lib/gridTable.ts): every cell
// bordered, a light header band, centred. Fixed layout so long names truncate.
const SEL_TABLE = `${GRID_TABLE} min-w-[960px] table-fixed`;
const SEL_TH = GRID_TH;
const SEL_TD = GRID_TD;

export function SelectedArticlesPanel({
  selectedIds, rowsCache, cardCfg, expandedCardId, scope, anyFloorInFactory = false, factoryOpts,
  onToggleExpand, onPatch, onReset, onRemove, onClearAll,
  onSetFactory, onSetStepFloor, onSetStepProcess, onMoveStep, onMergeSteps,
  onAddStep,
  onRemoveStep, onRefreshSteps, onCreateBom, onUpdateBom,
  showSteps = true, filterEntity = "",
}: {
  selectedIds: Set<number>;
  rowsCache: Map<number, FulfillmentRow>;
  cardCfg: Map<number, CardOverride>;
  expandedCardId: number | null;
  scope: UserScope;
  // Holds plans › approve: the step floor lists every floor of the factory.
  anyFloorInFactory?: boolean;
  factoryOpts: FactoryCode[];
  onToggleExpand: (id: number) => void;
  onPatch: (id: number, patch: Partial<CardOverride>) => void;
  onReset: (id: number) => void;
  onRemove: (id: number) => void;
  onClearAll: () => void;
  onSetFactory: (id: number, factory: FactoryCode | undefined) => void;
  onSetStepFloor: (id: number, idx: number, floor: string | null) => void;
  onSetStepProcess: (id: number, idx: number, name: string | null) => void;
  onMoveStep: (id: number, from: number, to: number) => void;
  onMergeSteps: (id: number, idxs: number[]) => void;
  onAddStep: (id: number) => void;
  onRemoveStep: (id: number, idx: number) => void;
  onRefreshSteps: (id: number) => void;
  onCreateBom: (id: number, lines: CreateBomLineInput[]) => Promise<boolean>;
  /** Save the edited lines of a card's EXISTING BOM. Optional on purpose: where
   *  such an edit is persisted has not been decided yet, so a host that does
   *  not pass this gets the Edit BOM editor with its Save disabled and a note
   *  saying so. `id` is the fulfillment id, `bomId` the BOM being edited. */
  onUpdateBom?: (id: number, bomId: number, lines: BomEditLineInput[]) => Promise<boolean>;
  // Show the editable Process Steps (process route) section on each card. The
  // SO-Creation plan-builder passes false — routing there comes from the SFG
  // stage, not a hand-edited route. Defaults true so planning-style callers
  // keep the full editor.
  showSteps?: boolean;
  /** The page's entity filter: Add BOM on a projection card (no entity) uses it. */
  filterEntity?: string;
}) {
  // Cards rendered in selection order via the snapshot cache so a filter
  // change that removes an article from the LIST below doesn't strip the
  // card from the panel. Set insertion order is preserved across ES2015+.
  const ids = Array.from(selectedIds);
  const selectedRows = ids
    .map((id) => rowsCache.get(id))
    .filter((r): r is FulfillmentRow => !!r);

  // SO groups start collapsed: the operator sees one row per SO with its
  // article count, and expands the ones they want to work on.
  const [openSos, setOpenSos] = useState<Set<string>>(() => new Set());
  function toggleSo(key: string) {
    setOpenSos((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
  }

  if (selectedRows.length === 0) return null;
  const groups = groupBySo(selectedRows);

  return (
    <section className="mb-3" aria-label="Selected articles">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center justify-center w-5 h-5 rounded-sm bg-[var(--aws-orange)] text-white text-[10px] font-bold shrink-0">
            {selectedIds.size}
          </span>
          <span className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-secondary)]">
            Selected for process order
          </span>
          <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
            · {groups.length} SO{groups.length === 1 ? "" : "s"}
          </span>
          <span className="text-[11px] text-[var(--text-muted)] hidden md:inline truncate">
            {showSteps
              ? "· expand an SO, then tap an article to customise qty, deadline, factory, or floor"
              : "· expand an SO, then tap an article to customise qty, deadline, or factory"}
          </span>
        </div>
        <button
          type="button"
          onClick={onClearAll}
          className="h-7 px-2.5 text-[11px] rounded-full border border-[var(--aws-border)] text-[var(--text-secondary)] bg-white hover:border-[var(--aws-error)] hover:text-[var(--aws-error)]"
        >
          Clear
        </button>
      </div>
      <div className={GRID_WRAP}>
      <div className="overflow-x-auto">
        <table className={SEL_TABLE}>
          <colgroup>
            <col style={{ width: 40 }} />
            <col style={{ width: 170 }} />
            <col />
            <col style={{ width: 72 }} />
            <col style={{ width: 108 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 142 }} />
            <col style={{ width: 132 }} />
            <col style={{ width: 66 }} />
          </colgroup>
          <thead>
            <tr className={GRID_HEAD_ROW}>
              <th className={SEL_TH} aria-label="Expand" />
              <th className={SEL_TH}>SO Number</th>
              <th className={SEL_TH}>Customer / Article</th>
              <th className={SEL_TH}>Articles</th>
              <th className={SEL_TH}>Qty (kg)</th>
              <th className={SEL_TH}>Pcs</th>
              <th className={SEL_TH}>Deadline</th>
              <th className={SEL_TH}>Factory</th>
              <th className={SEL_TH} aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const open = openSos.has(g.key);
              const cfgs = g.rows.map((r) => cardCfg.get(r.fulfillment_id) ?? {});
              const totalKg = g.rows.reduce((s, r, i) => s + (cfgs[i].qty_kg ?? toNum(r.pending_qty_kg)), 0);
              const totalUnits = g.rows.reduce((s, r, i) => s + (cfgs[i].qty_units
                ?? defaultCardPcs(r, cfgs[i].qty_kg ?? toNum(r.pending_qty_kg)) ?? 0), 0);
              const deadline = earliestDate(g.rows.map((r, i) =>
                cfgs[i].deadline_date || (r.delivery_deadline ? String(r.delivery_deadline) : "")));
              const fac = factorySummary(cfgs.map((c) => c.factory));
              return (
                <Fragment key={g.key}>
                  <tr
                    className="cursor-pointer bg-white hover:bg-[#fafafa]"
                    onClick={() => toggleSo(g.key)}
                  >
                    <td className={SEL_TD}>
                      <span
                        aria-hidden
                        className="inline-flex items-center justify-center w-5 h-5 text-[var(--text-secondary)]"
                      >
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth={2}
                          style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .15s" }}>
                          <polyline points="9 18 15 12 9 6" />
                        </svg>
                      </span>
                    </td>
                    <td className={`${SEL_TD} truncate`}>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); toggleSo(g.key); }}
                        aria-expanded={open}
                        className="font-mono font-semibold text-[var(--aws-link)] hover:underline truncate max-w-full"
                        title={g.soNumber ?? "No SO number"}
                      >
                        {g.soNumber ?? "No SO number"}
                      </button>
                    </td>
                    <td className={`${SEL_TD} truncate text-[var(--text-primary)]`} title={g.customer ?? ""}>
                      {g.customer || "—"}
                      {/* Its own line: a long customer name would truncate it away. */}
                      {isProjectionRow(g.rows[0]) && (
                        <span className="block text-[11px] font-semibold text-[var(--aws-orange)]">
                          Projection {g.rows[0].projection_id} — no SO yet
                        </span>
                      )}
                    </td>
                    <td className={SEL_TD}>
                      <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full bg-[var(--surface-divider)] text-[11px] font-bold text-[var(--text-primary)] tabular-nums">
                        {g.rows.length}
                      </span>
                    </td>
                    <td className={`${SEL_TD} font-semibold tabular-nums`}>{fmtKg(totalKg)}</td>
                    <td className={`${SEL_TD} text-[var(--text-muted)] tabular-nums`}>
                      {totalUnits > 0 ? fmtUnits(totalUnits) : "—"}
                    </td>
                    <td className={SEL_TD}><DeadlineChip deadline={deadline} /></td>
                    {/* Several factories on the account: pick one here and every
                        article of this SO goes to it. One factory is filled in
                        automatically (usePlanBuilder), so it only needs showing. */}
                    <td className={SEL_TD} onClick={(e) => e.stopPropagation()}>
                      {factoryOpts.length > 1 ? (
                        <select
                          value={commonFactory(cfgs.map((c) => c.factory))}
                          onChange={(e) => {
                            const f = e.target.value as FactoryCode | "";
                            if (!f) return;
                            for (const r of g.rows) onSetFactory(r.fulfillment_id, f);
                          }}
                          aria-label={`Factory for all articles of ${g.soNumber ?? "this SO"}`}
                          title="Applies to every article of this SO"
                          className={[
                            "h-7 w-full px-1.5 text-[12px] font-semibold rounded-[2px] bg-white border outline-none",
                            "focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e]",
                            fac.tone === "set" ? "border-[#bbd9f3] text-[var(--aws-link)]" : "border-[#e6bcbe] text-[#9a393e]",
                          ].join(" ")}
                        >
                          <option value="" disabled>{fac.tone === "none" ? "Pick…" : fac.label}</option>
                          {factoryOpts.map((f) => (
                            <option key={f} value={f}>{f}</option>
                          ))}
                        </select>
                      ) : (
                        <span className={[
                          "px-1.5 py-0 rounded-sm border text-[11px] font-semibold whitespace-nowrap",
                          fac.tone === "set" ? "border-[#bbd9f3] bg-[#eaf3ff] text-[var(--aws-link)]"
                          : fac.tone === "partial" ? "border-[#e6bcbe] bg-[#fbeced] text-[#9a393e]"
                          : "border-[var(--aws-border)] bg-white text-[var(--text-muted)]",
                        ].join(" ")}>
                          {fac.label}
                        </span>
                      )}
                    </td>
                    <td className={`${SEL_TD} px-1`}>
                      <RemoveButton
                        label={`Remove ${g.soNumber ?? "these"} articles`}
                        onClick={(e) => { e.stopPropagation(); for (const r of g.rows) onRemove(r.fulfillment_id); }}
                      />
                    </td>
                  </tr>
                  {open ? g.rows.map((r, i) => (
                    <SelectedCard
                      key={r.fulfillment_id}
                      row={r}
                      cfg={cfgs[i]}
                      isExpanded={expandedCardId === r.fulfillment_id}
                      scope={scope}
                      anyFloorInFactory={anyFloorInFactory}
                      factoryOpts={factoryOpts}
                      filterEntity={filterEntity}
                      onToggleExpand={() => onToggleExpand(r.fulfillment_id)}
                      onPatch={(patch) => onPatch(r.fulfillment_id, patch)}
                      onReset={() => onReset(r.fulfillment_id)}
                      onRemove={() => onRemove(r.fulfillment_id)}
                      onSetFactory={(f) => onSetFactory(r.fulfillment_id, f)}
                      onSetStepFloor={(idx, floor) => onSetStepFloor(r.fulfillment_id, idx, floor)}
                      onSetStepProcess={(idx, name) => onSetStepProcess(r.fulfillment_id, idx, name)}
                      onMoveStep={(from, to) => onMoveStep(r.fulfillment_id, from, to)}
                      onMergeSteps={(idxs) => onMergeSteps(r.fulfillment_id, idxs)}
                      onAddStep={() => onAddStep(r.fulfillment_id)}
                      onRemoveStep={(idx) => onRemoveStep(r.fulfillment_id, idx)}
                      onRefreshSteps={() => onRefreshSteps(r.fulfillment_id)}
                      onCreateBom={(lines) => onCreateBom(r.fulfillment_id, lines)}
                      onUpdateBom={onUpdateBom ? (bomId, lines) => onUpdateBom(r.fulfillment_id, bomId, lines) : undefined}
                      showSteps={showSteps}
                    />
                  )) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>
    </section>
  );
}

const PANEL_COLUMNS = 9;

function DeadlineChip({ deadline }: { deadline: string }) {
  if (!deadline) return <span className="text-[var(--text-muted)]">—</span>;
  const tone = deadlineTone(deadline);
  return (
    <span className={[
      "px-1.5 py-0 rounded-sm border text-[11px] font-medium whitespace-nowrap",
      tone === "overdue" ? "text-[#b1361e] bg-[#fdf3f1] border-[#f0c7be]"
      : tone === "soon"  ? "text-[#9a393e] bg-[#fbeced] border-[#e6bcbe]"
                         : "text-[var(--text-secondary)] bg-white border-[var(--aws-border)]",
    ].join(" ")}>
      {fmtDeadline(deadline)}
    </span>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: (e: MouseEvent) => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex w-8 h-8 sm:w-6 sm:h-6 items-center justify-center rounded-sm text-[var(--text-muted)] hover:text-[var(--aws-error)] hover:bg-[var(--surface-subtle)]"
    >
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </button>
  );
}

function SelectedCard({
  row, cfg, isExpanded, scope, anyFloorInFactory, factoryOpts,
  onToggleExpand, onPatch, onReset, onRemove,
  onSetFactory, onSetStepFloor, onSetStepProcess, onMoveStep, onMergeSteps,
  onAddStep, onRemoveStep, onRefreshSteps, onCreateBom, onUpdateBom, showSteps = true,
  filterEntity = "",
}: {
  row: FulfillmentRow;
  cfg: CardOverride;
  isExpanded: boolean;
  scope: UserScope;
  anyFloorInFactory: boolean;
  factoryOpts: FactoryCode[];
  onToggleExpand: () => void;
  onPatch: (patch: Partial<CardOverride>) => void;
  onReset: () => void;
  onRemove: () => void;
  onSetFactory: (factory: FactoryCode | undefined) => void;
  onSetStepFloor: (idx: number, floor: string | null) => void;
  onSetStepProcess: (idx: number, name: string | null) => void;
  onMoveStep: (from: number, to: number) => void;
  onMergeSteps: (idxs: number[]) => void;
  onAddStep: () => void;
  onRemoveStep: (idx: number) => void;
  onRefreshSteps: () => void;
  onCreateBom: (lines: CreateBomLineInput[]) => Promise<boolean>;
  onUpdateBom?: (bomId: number, lines: BomEditLineInput[]) => Promise<boolean>;
  showSteps?: boolean;
  filterEntity?: string;
}) {
  const defaultKg = toNum(row.pending_qty_kg);
  // The pcs limit: an SO row's pending pcs (a projection has none).
  const defaultUnits = toNum(row.pending_qty_units);
  // The pcs shown when none are typed (a projection's: kg ÷ pack size).
  const fallbackUnits = defaultCardPcs(row, cfg.qty_kg ?? defaultKg);
  const defaultDeadline = row.delivery_deadline ? String(row.delivery_deadline).slice(0, 10) : "";

  const factory = cfg.factory;
  const steps = cfg.steps ?? [];
  const allowedFloors = useMemo(
    () => allowedFloorsFor(scope, factory, { anyFloorInFactory }),
    [scope, factory, anyFloorInFactory],
  );
  const flooredCount = steps.filter((s) => !!s.floor).length;

  // Per-unit kg derived from the SO line's own pending qtys — this is
  // the same ratio that ultimately lives in all_sku.uom for the
  // canonical SKU, so using it here keeps qty (pcs) and qty (kg) on
  // the planning card linked the same way R2 specifies.
  //
  // Operator typing into pcs → kg auto-computes; typing kg → pcs
  // auto-computes. Either field still accepts a direct manual value
  // (operator can override the link by editing the other field
  // immediately after).
  //
  // ── Source of truth: all_sku master (NOT the SO-line ratio) ──
  // The per-line pending_qty_kg / pending_qty_units ratio is a
  // *data-state* derivative — a wrongly-entered SO line ("2,350 kg /
  // 14,883 pcs" → 0.158 kg/pc on a SKU whose actual pack is 200 g)
  // would propagate the error into every plan made off that row.
  // The all_sku `uom` column is the pack weight in kg (0.200 for a
  // 200 g pack) and is the only authoritative source. Fetched the first
  // time a qty cell is focused, so showing the table costs no round-trips.
  const [uomWanted, setUomWanted] = useState(false);
  const [skuUomFromMaster, setSkuUomFromMaster] = useState<number | null>(null);
  useEffect(() => {
    if (!uomWanted || !row.fg_sku_name) return;
    const ctrl = new AbortController();
    void (async () => {
      try {
        const data = await lookupSku(
          { particulars: row.fg_sku_name as string },
          ctrl.signal,
        );
        const uom = data.selected_item?.uom;
        if (ctrl.signal.aborted) return;
        if (uom == null) {
          setSkuUomFromMaster(null);
          return;
        }
        const n = typeof uom === "number" ? uom : parseFloat(String(uom));
        if (Number.isFinite(n) && n > 0) setSkuUomFromMaster(n);
      } catch {
        // Silent — the operator can still type both fields manually
        // (they stay unlinked when master isn't available).
      }
    })();
    return () => ctrl.abort();
  }, [uomWanted, row.fg_sku_name]);

  // Strict: only the all_sku master drives interlinking. If the
  // master fetch hasn't completed (or the SKU isn't in the table)
  // the two fields stay unlinked and the operator types both.
  const skuUomKg: number | null = skuUomFromMaster;

  // Both setters clamp to the available pending qty (item 6). The typed field
  // is already clamped by its cell's `max`, but the DERIVED field needs its
  // own clamp: skuUomKg is the master pack-weight, which can differ from the
  // line's own pending kg/pcs ratio, so e.g. (max pcs × master uom) can land
  // above the available kg. Clamp the computed counterpart too so neither
  // field can ever exceed what's actually pending.
  function patchQtyUnits(n: number | undefined) {
    if (n == null || !Number.isFinite(n)) {
      onPatch({ qty_units: undefined, qty_kg: undefined });
      return;
    }
    const units = defaultUnits > 0 ? Math.min(n, defaultUnits) : n;
    if (skuUomKg != null) {
      let kg = Number((units * skuUomKg).toFixed(3));
      if (defaultKg > 0 && kg > defaultKg) kg = defaultKg;
      onPatch({ qty_units: units, qty_kg: kg });
    } else {
      onPatch({ qty_units: units });
    }
  }
  function patchQtyKg(n: number | undefined) {
    if (n == null || !Number.isFinite(n)) {
      onPatch({ qty_kg: undefined, qty_units: undefined });
      return;
    }
    const kg = defaultKg > 0 ? Math.min(n, defaultKg) : n;
    if (skuUomKg != null && skuUomKg > 0) {
      let units = Math.round(kg / skuUomKg);
      if (defaultUnits > 0 && units > defaultUnits) units = Math.round(defaultUnits);
      onPatch({ qty_kg: kg, qty_units: units });
    } else {
      onPatch({ qty_kg: kg });
    }
  }

  const customised =
    cfg.qty_kg != null || cfg.qty_units != null ||
    (cfg.deadline_date != null && cfg.deadline_date !== "") ||
    // The account's only factory is filled in automatically — not an operator change.
    (cfg.factory != null && cfg.factory !== onlyFactory(factoryOpts)) ||
    flooredCount > 0;

  const sku = row.fg_sku_name || "—";

  return (
    <>
      {/* ── Article row (under its SO): qty, pcs, deadline and factory are
          edited right here; expanding the row shows only its BOM. ─────── */}
      <tr className={isExpanded ? "bg-[#fbf4f4]" : "bg-[var(--surface-subtle)] hover:bg-white"}>
        <td className={[
          SEL_TD,
          // Orange left edge marks an article whose qty / deadline / factory was changed.
          customised ? "shadow-[inset_3px_0_0_var(--aws-orange)]" : "",
        ].join(" ")}>
          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? `Hide BOM of ${sku}` : `Show BOM of ${sku}`}
            title={isExpanded ? "Hide BOM" : "Show BOM"}
            className="inline-flex items-center justify-center w-5 h-5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white rounded-sm"
          >
            <svg
              viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth={2}
              style={{ transform: isExpanded ? "rotate(90deg)" : "none", transition: "transform .15s" }}
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </td>
        <td colSpan={3} className={`${SEL_TD} truncate`}>
          <button
            type="button"
            onClick={onToggleExpand}
            className="text-[12px] font-semibold text-[var(--text-primary)] hover:underline truncate max-w-full"
            title={`${sku} — ${isExpanded ? "hide" : "show"} BOM`}
          >
            {sku}
          </button>
        </td>
        <td className={SEL_TD}>
          <CellNumber
            label={`Quantity (kg), ${sku}`}
            value={cfg.qty_kg}
            fallback={defaultKg > 0 ? defaultKg : null}
            max={defaultKg > 0 ? defaultKg : null}
            available={defaultKg > 0 ? `Available: ${defaultKg.toFixed(3)} kg` : undefined}
            onFocus={() => setUomWanted(true)}
            onChange={patchQtyKg}
          />
        </td>
        <td className={SEL_TD}>
          <CellNumber
            label={`Pack count (pcs), ${sku}`}
            value={cfg.qty_units}
            fallback={fallbackUnits != null && fallbackUnits > 0 ? Math.round(fallbackUnits) : null}
            max={defaultUnits > 0 ? defaultUnits : null}
            available={defaultUnits > 0 ? `Available: ${Math.round(defaultUnits)} pcs` : undefined}
            onFocus={() => setUomWanted(true)}
            onChange={patchQtyUnits}
          />
        </td>
        <td className={SEL_TD}>
          <input
            type="date"
            value={cfg.deadline_date ?? defaultDeadline}
            onChange={(e) => onPatch({ deadline_date: e.target.value || undefined })}
            aria-label={`Deadline, ${sku}`}
            className={CELL_INPUT}
          />
        </td>
        <td className={SEL_TD}>
          {factoryOpts.length === 0 ? (
            <span
              className="text-[11px] font-semibold text-[var(--aws-error)]"
              title={
                scope.warehouses.length > 0
                  ? `No factories are assigned to your account. It has ${scope.warehouses.join(", ")}, but planning expects one of ` +
                    (Object.keys(FACTORY_TO_WAREHOUSE) as FactoryCode[]).map((c) => `${c} / ${FACTORY_TO_WAREHOUSE[c]}`).join(", ") +
                    ". Ask an admin to align your allowed_warehouses with one of those exact values."
                  : "No factories are assigned to your account. Ask an admin to grant warehouse access."
              }
            >
              No access
            </span>
          ) : (
            <select
              value={factory ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                onSetFactory(v === "" ? undefined : (v as FactoryCode));
              }}
              aria-label={`Factory, ${sku}`}
              className={[CELL_INPUT, factory ? "" : "text-[var(--aws-error)] border-[#e6bcbe]"].join(" ")}
            >
              <option value="">Pick…</option>
              {factoryOpts.map((f) => (
                <option key={f} value={f}>{f} ({FACTORY_TO_WAREHOUSE[f]})</option>
              ))}
            </select>
          )}
          {showSteps && cfg.stepsLoaded && steps.length > 0 ? (
            <span
              className={[
                "inline-block mt-1 px-1.5 py-0 rounded-sm border text-[11px] font-medium",
                flooredCount === steps.length
                  ? "text-[#1d8102] bg-[#eaf6ed] border-[#b6dbb1]"
                  : "text-[var(--text-secondary)] bg-[var(--surface-subtle)] border-[var(--aws-border)]",
              ].join(" ")}
            >
              {flooredCount}/{steps.length} floors
            </span>
          ) : null}
        </td>
        <td className={`${SEL_TD} px-1 whitespace-nowrap`}>
          {customised ? (
            <button
              type="button"
              onClick={onReset}
              aria-label={`Reset ${sku} to its defaults`}
              title="Reset to default"
              className="inline-flex w-8 h-8 sm:w-6 sm:h-6 items-center justify-center rounded-sm text-[var(--text-muted)] hover:text-[var(--aws-navy)] hover:bg-[var(--surface-subtle)]"
            >
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <polyline points="1 4 1 10 7 10" />
                <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
              </svg>
            </button>
          ) : null}
          <RemoveButton label="Remove from selection" onClick={onRemove} />
        </td>
      </tr>

      {/* ── Expanded: the article's BOM ─────────────────────────────── */}
      {isExpanded ? (
        <tr>
        <td colSpan={PANEL_COLUMNS} className="border border-[var(--aws-border)] p-0 text-left">
        <div
          className={[
            "border-t-2 border-[var(--aws-orange)] p-3 bg-[var(--surface-subtle)]",
            // Two halves on a wide screen: BOM materials on the left, processes
            // and floors on the right (DOM order keeps processes first when
            // they stack on a narrow screen). One full-width panel without steps.
            showSteps ? "grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start" : "",
          ].join(" ")}
        >
          {/* Process steps (the editable process route). Hidden when
              showSteps is false — the SO-Creation plan-builder derives routing
              from the SFG stage, not a hand-edited route, so this section is
              omitted there. Loads lazily from the BOM via ensureStepsLoaded()
              in the parent. */}
          {showSteps ? (
            <StepsSection
              stepsLoaded={!!cfg.stepsLoaded}
              stepsLoading={!!cfg.stepsLoading}
              steps={steps}
              allowedFloors={allowedFloors}
              factory={factory}
              bomNote={cfg.bomNote}
              bomFloors={cfg.bomFloors ?? []}
              onSetStepFloor={onSetStepFloor}
              onSetStepProcess={onSetStepProcess}
              onMoveStep={onMoveStep}
              onMergeSteps={onMergeSteps}
              onAddStep={onAddStep}
              onRemoveStep={onRemoveStep}
              onRefreshSteps={onRefreshSteps}
            />
          ) : null}

          {/* BOM materials (view / add / edit). Mirrors StepsSection's load
              gating so the operator sees a single source of truth for both
              process route AND material list while configuring the plan. */}
          <BomMaterialsSection
            loaded={!!cfg.stepsLoaded}
            loading={!!cfg.stepsLoading}
            lines={cfg.bomLines ?? []}
            bomId={cfg.bomId ?? null}
            bomNote={cfg.bomNote}
            fgSkuName={row.fg_sku_name ?? null}
            entity={(row.entity || filterEntity.toLowerCase() || null) as string | null}
            onCreateBom={onCreateBom}
            onUpdateBom={onUpdateBom}
          />

        </div>
        </td>
        </tr>
      ) : null}
    </>
  );
}

// One half of an expanded article: a bordered white card.
const HALF_PANEL = "min-w-0 rounded border border-[var(--aws-border)] bg-white p-3";
const HALF_TITLE = "text-[11px] uppercase tracking-wide font-bold text-[var(--text-primary)]";

// ── Steps section ──────────────────────────────────────────────────────
//
// HTML5 drag-and-drop reorder + accessible ↑/↓ buttons for keyboard and
// touch. Floor dropdown per step pulls from `allowedFloors` (the factory's
// floors this person may plan: all of them for a planner, else the floor set
// intersected with the user's auth scope). Empty = "any floor".
//
// State lives in the parent; we only emit move + setFloor events back up.

function StepsSection({
  stepsLoaded, stepsLoading, steps, allowedFloors, factory, bomNote, bomFloors,
  onSetStepFloor, onSetStepProcess, onMoveStep, onMergeSteps,
  onAddStep, onRemoveStep, onRefreshSteps,
}: {
  /** bom_header.floors as stored; shown so the planner sees what the BOM says. */
  bomFloors: string[];
  stepsLoaded: boolean;
  stepsLoading: boolean;
  steps: PlanStep[];
  allowedFloors: string[];
  factory: FactoryCode | undefined;
  bomNote: string | null | undefined;
  onSetStepFloor: (idx: number, floor: string | null) => void;
  onSetStepProcess: (idx: number, name: string | null) => void;
  onMoveStep: (from: number, to: number) => void;
  onMergeSteps: (idxs: number[]) => void;
  onAddStep: () => void;
  onRemoveStep: (idx: number) => void;
  onRefreshSteps: () => void;
}) {
  // Drag state stays local — the parent only sees committed reorders.
  const dragFromRef = useRef<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Merge-checkbox selection state. Lives entirely in the section (merge
  // is one-shot — once applied, the indices shift and the selection is no
  // longer meaningful). Auto-clears whenever the step list length changes,
  // matching the post-merge re-render behavior of frontend_replica's DOM-
  // backed selection.
  const [selectedIdxs, setSelectedIdxs] = useState<Set<number>>(new Set());
  useEffect(() => {
    // Deferred past the sync effect body so the
    // react-hooks/set-state-in-effect rule stays happy — matches the
    // queueMicrotask pattern used elsewhere in this codebase.
    queueMicrotask(() => setSelectedIdxs(new Set()));
  }, [steps.length]);

  function toggleSelect(i: number) {
    setSelectedIdxs((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  }
  function selectAll(on: boolean) {
    setSelectedIdxs(on ? new Set(steps.map((_, i) => i)) : new Set());
  }
  function fireMerge() {
    if (selectedIdxs.size < 2) return;
    const idxs = [...selectedIdxs];
    setSelectedIdxs(new Set());
    onMergeSteps(idxs);
  }

  const mergeable = steps.length >= 2;
  const allSelected = mergeable && selectedIdxs.size === steps.length;
  const anySelected = selectedIdxs.size > 0;

  if (stepsLoading) {
    return (
      <div className={`${HALF_PANEL} lg:order-2 text-[12px] text-[var(--text-secondary)] flex items-center gap-2`}>
        <span className="inline-block w-3 h-3 border-2 border-[var(--aws-border-strong)] border-t-[var(--aws-orange)] rounded-full animate-spin" />
        Loading processes from the BOM…
      </div>
    );
  }
  if (!stepsLoaded) {
    return null;
  }
  // Empty-state hint shown inline above the (empty) step list when no
  // BOM route exists. The manual "Add step" button below is the operator's
  // path forward in this case — keep it reachable for every article so
  // the workflow is uniform whether or not a BOM route is configured.
  const emptyHint = steps.length === 0
    ? (bomNote
        ? bomNote
        : "No BOM process route found for this SKU — use “Add step” below to build the route manually.")
    : null;

  return (
    <div className={`${HALF_PANEL} lg:order-2`}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className={HALF_TITLE}>
          Processes &amp; floors · {steps.length}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-[var(--text-muted)] hidden md:inline">
            Drag to reorder · × to remove
          </span>
          <button
            type="button"
            onClick={onRefreshSteps}
            title="Reload the BOM process route for this article (other articles aren't affected)"
            className="inline-flex items-center gap-1 h-6 px-1.5 text-[10px] rounded-[2px] border border-[var(--aws-border)] bg-white hover:border-[var(--aws-navy)] text-[var(--text-secondary)]"
          >
            <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <polyline points="23 4 23 10 17 10" />
              <polyline points="1 20 1 14 7 14" />
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
            </svg>
            Refresh
          </button>
        </div>
      </div>

      {/* Where the route and floors come from, and how far an edit reaches. */}
      <p className="mb-2 text-[11px] text-[var(--text-secondary)]">
        {bomFloors.length === 0
          ? "No floor in the BOM — pick one for each process."
          : !factory
            ? `BOM floors: ${bomFloors.join(", ")} — pick a factory first.`
            : bomDefaultFloor(bomFloors, allowedFloors)
              ? `Floor from the BOM: ${bomDefaultFloor(bomFloors, allowedFloors)}.`
              : bomFloorsOffered(bomFloors, allowedFloors).length > 1
                ? `BOM floors: ${bomFloors.join(", ")} — pick one for each process.`
                : `BOM floors: ${bomFloors.join(", ")} (not in this factory) — pick one for each process.`}
      </p>

      {/* ── Merge toolbar — only when there are 2+ steps. Mirrors
          fulfillment.js:1393. Select-all + count hint + Merge button.
          Wraps to two rows on phones via flex-wrap; CTA stays usable. */}
      {mergeable ? (
        <div className="flex flex-wrap items-center gap-2 mb-1.5 px-2 py-1.5 bg-[var(--surface-subtle)] border border-[var(--aws-border)] rounded">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = anySelected && !allSelected;
              }}
              onChange={(e) => selectAll(e.target.checked)}
              className="accent-[var(--aws-orange)]"
            />
            <span>Select all</span>
          </label>
          <span className="text-[11px] text-[var(--text-muted)]">·</span>
          <span className="text-[11px] text-[var(--text-secondary)]">
            <strong className="text-[var(--text-primary)]">{selectedIdxs.size}</strong> selected
          </span>
          <div className="flex-1" />
          <button
            type="button"
            disabled={selectedIdxs.size < 2}
            onClick={fireMerge}
            title="Combine the selected steps into a single step · time SUM, name joined with +"
            className={[
              "h-7 px-2.5 text-[11px] rounded-[2px] font-semibold border inline-flex items-center gap-1.5",
              selectedIdxs.size < 2
                ? "bg-[var(--surface-disabled)] border-[var(--aws-border)] text-[var(--text-disabled)] cursor-not-allowed"
                : "bg-[var(--aws-orange)] border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white",
            ].join(" ")}
          >
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <polyline points="8 12 3 12 8 7" />
              <polyline points="16 12 21 12 16 17" />
              <line x1="3" y1="12" x2="21" y2="12" />
            </svg>
            Merge selected
          </button>
        </div>
      ) : null}

      {emptyHint ? (
        <p
          className={
            "mb-1.5 px-2 py-1.5 text-[11px] italic rounded border " + (
              // Only the catch-block path ("Failed to load BOM: …") is a real
              // error and gets red styling. Informational notes from the
              // backend ("RM SO — no BOM expected" for RM SOs, "No BOM found"
              // when nothing's configured yet) are expected states — render
              // them as a calm info hint so operators don't read them as a
              // failure.
              bomNote?.startsWith("Failed to load BOM")
                ? "text-[var(--aws-error)] border-[var(--aws-border)] bg-[#fdf0f1]"
                : "text-[var(--text-muted)] border-dashed border-[var(--aws-border)] bg-[var(--surface-subtle)]"
            )
          }
        >
          {emptyHint}
        </p>
      ) : null}

      <ol className="space-y-1">
        {steps.map((s, i) => {
          const isDragOver = dragOverIdx === i;
          return (
            <li
              key={`${s.process_name ?? ""}-${i}`}
              draggable
              onDragStart={(e) => {
                dragFromRef.current = i;
                e.dataTransfer.effectAllowed = "move";
                // Some browsers require setData for the drag to fire.
                e.dataTransfer.setData("text/plain", String(i));
              }}
              onDragEnd={() => {
                dragFromRef.current = null;
                setDragOverIdx(null);
              }}
              onDragOver={(e) => {
                if (dragFromRef.current == null) return;
                e.preventDefault();
                setDragOverIdx(i);
              }}
              onDragLeave={() => {
                setDragOverIdx((cur) => (cur === i ? null : cur));
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragFromRef.current;
                if (from == null || from === i) return;
                onMoveStep(from, i);
                dragFromRef.current = null;
                setDragOverIdx(null);
              }}
              className={[
                "border rounded bg-white px-2 py-1.5 flex flex-col sm:flex-row sm:items-center lg:flex-col lg:items-stretch 2xl:flex-row 2xl:items-center gap-1.5 sm:gap-2",
                isDragOver
                  ? "border-[var(--aws-orange)] bg-[#fdf0f1]"
                  : "border-[var(--aws-border)]",
              ].join(" ")}
            >
              {/* Row 1 on phones / left half on sm+: checkbox · handle · num · name. */}
              <div className="flex items-center gap-2 flex-1 min-w-0">
                {/* Merge-selection checkbox — only when 2+ steps. */}
                {mergeable ? (
                  <label
                    className="shrink-0 inline-flex items-center justify-center w-7 h-7 -m-1 cursor-pointer"
                    title="Select to merge"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIdxs.has(i)}
                      onChange={() => toggleSelect(i)}
                      className="accent-[var(--aws-orange)]"
                    />
                  </label>
                ) : null}
                <span
                  aria-hidden
                  title="Drag to reorder"
                  className="shrink-0 inline-flex items-center justify-center w-7 h-7 -m-1 text-[var(--text-muted)] cursor-grab active:cursor-grabbing touch-none"
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                    <circle cx="9"  cy="6"  r="1.4" />
                    <circle cx="15" cy="6"  r="1.4" />
                    <circle cx="9"  cy="12" r="1.4" />
                    <circle cx="15" cy="12" r="1.4" />
                    <circle cx="9"  cy="18" r="1.4" />
                    <circle cx="15" cy="18" r="1.4" />
                  </svg>
                </span>
                <span className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--aws-navy)] text-white text-[10px] font-bold">
                  {i + 1}
                </span>
                <div className="flex-1 min-w-0">
                  {/* Process picker: canonical PROCESS_OPTIONS values plus
                      a synthetic option for any BOM-supplied name that
                      isn't in the catalog (defensive — keeps legacy
                      values visible instead of silently resetting). */}
                  {(() => {
                    const current = s.process_name ?? "";
                    const inCatalog =
                      current === "" ||
                      PROCESS_OPTIONS.some(
                        (p) => p.toLowerCase() === current.toLowerCase(),
                      );
                    return (
                      <select
                        value={current}
                        onChange={(e) => onSetStepProcess(i, e.target.value || null)}
                        title="Pick the process for this step"
                        className="w-full h-7 px-1.5 text-[12px] font-semibold rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e] text-[var(--text-primary)]"
                      >
                        <option value="">— Process —</option>
                        {!inCatalog && current ? (
                          <option value={current}>
                            {current} (custom)
                          </option>
                        ) : null}
                        {PROCESS_OPTIONS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    );
                  })()}
                  <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)] flex-wrap mt-0.5">
                    {s.stage ? <span>{s.stage}</span> : null}
                    {s.std_time_min != null ? <span>· {s.std_time_min} min</span> : null}
                    {s.loss_pct != null && s.loss_pct > 0 ? <span>· {s.loss_pct}% loss</span> : null}
                  </div>
                </div>
              </div>
              {/* Row 2 on phones / right half on sm+: floor select + up/down.
                  Floor flexes to fill the row on phones, fixed width on sm+. */}
              <div className="flex items-center gap-2 sm:shrink-0 lg:pl-14 2xl:pl-0">
                <select
                  value={s.floor ?? ""}
                  onChange={(e) => onSetStepFloor(i, e.target.value || null)}
                  disabled={!factory}
                  title={!factory ? "Pick a factory first" : "Assign a floor"}
                  className="h-9 sm:h-7 flex-1 sm:flex-none sm:w-[180px] lg:flex-1 lg:w-auto 2xl:flex-none 2xl:w-[180px] px-2 text-[12px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e] disabled:bg-[var(--surface-disabled)] disabled:text-[var(--text-disabled)]"
                >
                  <option value="">{factory ? "— Any floor —" : "— Pick factory —"}</option>
                  {allowedFloors.map((fl) => (
                    <option key={fl} value={fl}>{fl}</option>
                  ))}
                </select>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onMoveStep(i, i - 1)}
                    disabled={i === 0}
                    aria-label="Move step up"
                    className="w-9 h-9 sm:w-7 sm:h-7 inline-flex items-center justify-center rounded-sm text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 15 12 9 18 15" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => onMoveStep(i, i + 1)}
                    disabled={i === steps.length - 1}
                    aria-label="Move step down"
                    className="w-9 h-9 sm:w-7 sm:h-7 inline-flex items-center justify-center rounded-sm text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>
                  {/* Remove this step. Disabled when only one step remains
                      — a card needs at least one row; "start over" is what
                      the per-card Refresh button is for. */}
                  <button
                    type="button"
                    onClick={() => onRemoveStep(i)}
                    disabled={steps.length <= 1}
                    aria-label="Remove step"
                    title={steps.length <= 1 ? "At least one step is required" : "Remove this step"}
                    className="w-9 h-9 sm:w-7 sm:h-7 inline-flex items-center justify-center rounded-sm text-[var(--text-muted)] hover:text-[var(--aws-error)] hover:bg-[var(--surface-subtle)] disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {/* Append a fresh blank step. Operator picks a process from the
          dropdown and (optionally) a floor. The step inherits no BOM
          defaults — it's a true insertion. */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onAddStep}
          className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold rounded-[2px] border border-dashed border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-orange)] hover:text-[var(--aws-orange)] text-[var(--text-secondary)]"
        >
          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Add step
        </button>
        <p className="text-[11px] text-[var(--text-muted)] text-right">
          {bomNote && steps.length > 0 ? <span className="italic">{bomNote} · </span> : null}
          For this process order only · the BOM is not changed
        </p>
      </div>
    </div>
  );
}

// ── BOM materials ────────────────────────────────────────────────────────
// Loaded alongside the process route on first expand (same fetch). The table
// IS the editor — an always-editable row grid, no separate "edit" state:
//
//   * article HAS a BOM   — rows are seeded from the loaded lines (bom_line_id
//                           kept on each) and editable in place. "Reset" puts
//                           the loaded lines back. WHERE AN EDIT IS SAVED IS
//                           NOT DECIDED YET: the section takes an optional
//                           onUpdateBom, the SO Creation page passes none, and
//                           until it does "Save changes" stays disabled with a
//                           note. Nothing is written from this path today.
//   * article has NO BOM  — "+ Add BOM for this article" opens the same grid
//                           empty; "Save BOM" goes through onCreateBom →
//                           POST /plans-v2/bom, exactly as before.
//
// Material is picked the same two ways as on the BOM module form (see
// app/modules/bom/_BomForm.tsx): the SearchSelect type-ahead over
// /api/v1/bom/lookups/materials, which also sets Type from the article when it
// is RM or PM, and the four-dropdown MaterialBrowser cascade behind ☰. Free
// text stays allowed for a material not yet in the all_sku master.
//
// Type is RM / PM only because POST /plans-v2/bom accepts nothing else; a line
// that arrived with another type (sfg) keeps it, shown as an extra option.
//
// Why the seed is derived, not stored: the lines arrive AFTER mount (lazy
// load), and copying them into state when they land would be a setState in an
// effect, which this repo lints as an error. So `draft` is null until the
// first keystroke; until then the rows are built from `lines` on each render
// with STABLE keys (the bom_line_id), which is what keeps focus in an input
// across re-renders.

export type BomEditLineInput = Omit<CreateBomLineInput, "item_type"> & {
  item_type: string;
  /** Set for a line that already exists on the BOM; absent for an added row. */
  bom_line_id?: number | null;
};

type BomDraftRow = {
  key: number;
  bom_line_id: number | null;
  material_sku_name: string;
  item_type: string;
  quantity_per_unit: string;
  uom: string;
  loss_pct: string;
};
let bomDraftSeq = 1;
// Seeded rows use their bom_line_id as the React key (or a small negative for
// a line without one); rows the operator adds take keys far above any id.
const newRowKey = () => 1_000_000_000 + bomDraftSeq++;
const blankBomDraft = (): BomDraftRow => ({
  key: newRowKey(), bom_line_id: null, material_sku_name: "", item_type: "rm",
  quantity_per_unit: "", uom: "", loss_pct: "",
});
const draftFromLine = (l: BomLineRow, i: number): BomDraftRow => ({
  key: typeof l.bom_line_id === "number" ? l.bom_line_id : -(i + 1),
  bom_line_id: typeof l.bom_line_id === "number" ? l.bom_line_id : null,
  material_sku_name: l.material_sku_name ?? "",
  item_type: (l.item_type ?? "rm").trim().toLowerCase() || "rm",
  quantity_per_unit: l.quantity_per_unit != null ? String(l.quantity_per_unit) : "",
  uom: l.uom ?? "",
  loss_pct: l.loss_pct != null ? String(l.loss_pct) : "",
});
// What picking an article changes on a row: the name, plus Type when all_sku
// knows it as rm / pm. An fg pick (a hamper component) keeps the row's type.
const materialPick = (particulars: string, itemType: unknown): Partial<BomDraftRow> => {
  const t = typeof itemType === "string" ? itemType.trim().toLowerCase() : "";
  return { material_sku_name: particulars, ...(t === "rm" || t === "pm" ? { item_type: t } : {}) };
};

const BOM_ROW_INPUT =
  "min-w-0 w-full h-6 px-1 text-[11px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e]";
const BOM_TH = "px-1.5 py-1 font-semibold whitespace-nowrap";
const BOM_TD = "px-1 py-0.5 align-middle";
const BOM_LINK_BTN = "text-[11px] font-semibold text-[var(--aws-link)] hover:underline disabled:opacity-50 disabled:no-underline";

function BomMaterialsSection({
  loaded, loading, lines, bomId, bomNote, fgSkuName, entity, onCreateBom, onUpdateBom,
}: {
  loaded: boolean;
  loading: boolean;
  lines: BomLineRow[];
  bomId: number | null;
  bomNote: string | null | undefined;
  fgSkuName: string | null;
  entity: string | null;
  onCreateBom: (lines: CreateBomLineInput[]) => Promise<boolean>;
  onUpdateBom?: (bomId: number, lines: BomEditLineInput[]) => Promise<boolean>;
}) {
  // Hooks MUST precede the early returns below.
  const [adding, setAdding] = useState(false);          // no-BOM path only
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // null = untouched (rows come straight from `lines`); set on first edit.
  const [draft, setDraft] = useState<BomDraftRow[] | null>(null);
  // Row key the ☰ browse cascade is open for.
  const [browseKey, setBrowseKey] = useState<number | null>(null);

  const hasBom = lines.length > 0;
  const seed = (): BomDraftRow[] => (hasBom ? lines.map(draftFromLine) : [blankBomDraft()]);
  const rows: BomDraftRow[] = draft ?? seed();
  const dirty = draft !== null;

  const patchRow = (key: number, patch: Partial<BomDraftRow>) => {
    setError(null);
    setDraft((d) => (d ?? seed()).map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const addRow = () => setDraft((d) => [...(d ?? seed()), blankBomDraft()]);
  const removeRow = (key: number) =>
    setDraft((d) => {
      const cur = d ?? seed();
      return cur.length > 1 ? cur.filter((r) => r.key !== key) : cur;
    });
  const reset = () => { setDraft(null); setError(null); setBrowseKey(null); };
  const cancelAdd = () => { setAdding(false); reset(); };

  const entOk = entity === "cfpl" || entity === "cdpl";
  const gateOk = !!fgSkuName && entOk && !bomNote?.startsWith("Failed to load BOM");
  const hasMaterial = rows.some((d) => d.material_sku_name.trim());
  // Edits of an existing BOM can only be saved once a host wires onUpdateBom.
  const editSaveWired = !!onUpdateBom && bomId != null;
  const canSave = hasBom ? editSaveWired && dirty : hasMaterial;

  // The rows with a material, checked the way the backend checks them so the
  // message names the row instead of a 422.
  const collect = (): BomEditLineInput[] | null => {
    const kept = rows.filter((d) => d.material_sku_name.trim());
    const bad = kept.find((d) => !(Number(d.quantity_per_unit) > 0));
    if (bad) {
      setError(`Qty/unit must be greater than 0 for "${bad.material_sku_name.trim()}".`);
      return null;
    }
    return kept.map((d) => ({
      ...(d.bom_line_id != null ? { bom_line_id: d.bom_line_id } : {}),
      material_sku_name: d.material_sku_name.trim(),
      item_type: d.item_type,
      quantity_per_unit: Number(d.quantity_per_unit),
      uom: d.uom.trim() || null,
      loss_pct: d.loss_pct === "" ? null : Number(d.loss_pct),
    }));
  };

  const onSave = async () => {
    const payloadLines = collect();
    if (!payloadLines) return;
    setError(null);
    setSaving(true);
    let ok = false;
    try {
      if (!hasBom) {
        // POST /plans-v2/bom accepts rm / pm only.
        const notAllowed = payloadLines.find((l) => l.item_type !== "rm" && l.item_type !== "pm");
        if (notAllowed) {
          setError(`"${notAllowed.material_sku_name}": type must be RM or PM for a new BOM.`);
          return;
        }
        ok = await onCreateBom(payloadLines.map((l) => ({
          material_sku_name: l.material_sku_name,
          item_type: l.item_type as "rm" | "pm",
          quantity_per_unit: l.quantity_per_unit,
          uom: l.uom,
          loss_pct: l.loss_pct,
        })));
        if (ok) cancelAdd();
      } else if (editSaveWired && onUpdateBom && bomId != null) {
        ok = await onUpdateBom(bomId, payloadLines);
        if (ok) reset();
      }
    } finally {
      setSaving(false);
    }
  };

  const browseRow = browseKey != null ? rows.find((d) => d.key === browseKey) : undefined;

  if (loading) {
    return (
      <div className={`${HALF_PANEL} lg:order-1 text-[12px] text-[var(--text-secondary)] flex items-center gap-2`}>
        <span className="inline-block w-3 h-3 border-2 border-[var(--aws-border-strong)] border-t-[var(--aws-orange)] rounded-full animate-spin" />
        Loading BOM materials…
      </div>
    );
  }
  if (!loaded) return null;

  const showGrid = hasBom || adding;

  return (
    <div className={`${HALF_PANEL} lg:order-1`}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className={HALF_TITLE}>
          BOM materials · {rows.filter((d) => d.material_sku_name.trim()).length}
          {bomId != null ? <span className="ml-1 font-mono normal-case tracking-normal text-[var(--text-muted)]">(BOM {bomId})</span> : null}
          {hasBom && dirty ? <span className="ml-1 normal-case tracking-normal text-[var(--aws-orange)]">· edited</span> : null}
        </span>
        {hasBom && dirty ? (
          <button type="button" onClick={reset} disabled={saving} className={BOM_LINK_BTN} title="Discard the changes and show the loaded lines again">
            Reset
          </button>
        ) : null}
      </div>

      {!showGrid ? (
        <>
          <p
            className={
              "mb-1.5 px-2 py-1.5 text-[11px] italic rounded border " + (
                bomNote?.startsWith("Failed to load BOM")
                  ? "text-[var(--aws-error)] border-[var(--aws-border)] bg-[#fdf0f1]"
                  : "text-[var(--text-muted)] border-dashed border-[var(--aws-border)] bg-[var(--surface-subtle)]"
              )
            }
          >
            {bomNote ?? "No BOM materials configured for this SKU."}
          </p>
          {gateOk ? (
            <button type="button" onClick={() => { reset(); setAdding(true); }} className={BOM_LINK_BTN}>
              + Add BOM for this article
            </button>
          ) : (
            <p className="text-[10px] italic text-[var(--text-muted)]">
              Add BOM needs the SKU name and entity (CFPL/CDPL).
            </p>
          )}
        </>
      ) : (
        <div className="border border-[var(--aws-border)] rounded p-2 space-y-1.5 bg-white">
          <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse" style={{ tableLayout: "fixed", minWidth: 640 }}>
            <colgroup>
              <col />
              <col style={{ width: 64 }} />
              <col style={{ width: 84 }} />
              <col style={{ width: 60 }} />
              <col style={{ width: 68 }} />
              <col style={{ width: 28 }} />
            </colgroup>
            <thead>
              <tr className="bg-[var(--surface-subtle)] text-left text-[var(--text-secondary)]">
                <th className={BOM_TH} title="Type to search the article master, or ☰ to browse by type → category → sub category">Material</th>
                <th className={BOM_TH}>Type</th>
                <th className={`${BOM_TH} text-right`}>Qty / unit</th>
                <th className={BOM_TH}>UoM</th>
                <th className={`${BOM_TH} text-right`}>Loss %</th>
                <th className={BOM_TH}><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
          {rows.map((d, i) => (
            <tr key={d.key} className="border-t border-[var(--surface-divider)]">
              <td className={BOM_TD}>
              <div className="flex items-center gap-1 min-w-0">
                <div className="min-w-0 flex-1">
                  <SearchSelect<BomMaterialOption>
                    value={d.material_sku_name}
                    onChange={(v) => patchRow(d.key, { material_sku_name: v })}
                    onPick={(o) => patchRow(d.key, materialPick(o.particulars, o.item_type))}
                    load={(q, signal) => searchBomMaterials(q, { limit: 20 }, signal)}
                    getKey={(o) => String(o.sku_id)}
                    getLabel={(o) => o.particulars}
                    renderOption={(o) => (
                      <>
                        <span className="truncate">{o.particulars}</span>
                        <span className="ml-auto shrink-0 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                          {o.item_type ?? "—"}{o.item_group ? ` · ${o.item_group}` : ""}
                        </span>
                      </>
                    )}
                    className={BOM_ROW_INPUT}
                    placeholder="Search all_sku…"
                    ariaLabel={`Material ${i + 1}`}
                    emptyText="No article matches — the text you typed is kept."
                    menuWidth={460}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setBrowseKey(d.key)}
                  title="Browse the article master: material type → item category → sub category → article"
                  aria-label={`Browse articles for material ${i + 1}`}
                  className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-sm border border-[var(--aws-border)] bg-white text-[var(--text-secondary)] hover:text-[var(--aws-navy)] hover:border-[var(--aws-navy)]"
                >
                  <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                    <line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" />
                  </svg>
                </button>
              </div>
              </td>
              <td className={BOM_TD}>
              <select
                value={d.item_type}
                onChange={(e) => patchRow(d.key, { item_type: e.target.value })}
                aria-label={`Material ${i + 1} type`}
                className={BOM_ROW_INPUT}
              >
                {/* A pre-existing type outside rm/pm (sfg) stays selectable so an
                    edit does not silently retype the line. */}
                {d.item_type !== "rm" && d.item_type !== "pm" ? <option value={d.item_type}>{d.item_type}</option> : null}
                <option value="rm">rm</option>
                <option value="pm">pm</option>
              </select>
              </td>
              <td className={BOM_TD}>
              <input
                value={d.quantity_per_unit} type="number" step="any" inputMode="decimal" placeholder="0"
                aria-label={`Material ${i + 1} quantity per unit`}
                onChange={(e) => patchRow(d.key, { quantity_per_unit: e.target.value })}
                onWheel={(e) => e.currentTarget.blur()}
                className={`${BOM_ROW_INPUT} text-right font-mono`}
              />
              </td>
              <td className={BOM_TD}>
              <input
                value={d.uom} placeholder="kg"
                aria-label={`Material ${i + 1} UoM`}
                onChange={(e) => patchRow(d.key, { uom: e.target.value })}
                className={BOM_ROW_INPUT}
              />
              </td>
              <td className={BOM_TD}>
              <input
                value={d.loss_pct} type="number" step="any" inputMode="decimal" placeholder="0"
                aria-label={`Material ${i + 1} loss percent`}
                onChange={(e) => patchRow(d.key, { loss_pct: e.target.value })}
                onWheel={(e) => e.currentTarget.blur()}
                className={`${BOM_ROW_INPUT} text-right font-mono`}
              />
              </td>
              <td className={`${BOM_TD} text-center`}>
              <button
                type="button" onClick={() => removeRow(d.key)} aria-label={`Remove material ${i + 1}`}
                title={d.bom_line_id != null ? `Remove (bom_line_id ${d.bom_line_id})` : "Remove"}
                className="text-[var(--text-muted)] hover:text-[var(--aws-error)] text-[13px] leading-none"
              >
                ×
              </button>
              </td>
            </tr>
          ))}
            </tbody>
          </table>
          </div>
          {error ? (
            <p className="text-[10px] text-[var(--aws-error)] px-0.5">{error}</p>
          ) : null}
          {hasBom && !editSaveWired ? (
            <p className="text-[10px] italic text-[var(--text-muted)] px-0.5">
              Edit the rows freely — where these edits are saved is still to be decided, so “Save changes” stays disabled until that is connected.
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button type="button" onClick={addRow} className={BOM_LINK_BTN}>
              + Add material
            </button>
            <div className="flex gap-2">
              {!hasBom ? (
                <button
                  type="button" disabled={saving} onClick={cancelAdd}
                  className="h-6 px-2 text-[11px] rounded-[2px] border border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-navy)] disabled:opacity-50"
                >
                  Cancel
                </button>
              ) : null}
              <button
                type="button"
                disabled={saving || !canSave}
                title={
                  hasBom && !editSaveWired
                    ? "Save destination for BOM edits is not configured yet"
                    : hasBom && !dirty ? "No changes yet" : undefined
                }
                onClick={() => void onSave()}
                className="h-6 px-2 text-[11px] font-semibold rounded-[2px] bg-[var(--aws-orange)] text-white hover:bg-[var(--aws-orange-hover)] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? "Saving…" : hasBom ? "Save changes" : "Save BOM"}
              </button>
            </div>
          </div>
          {browseRow ? (
            <MaterialBrowser
              key={browseRow.key}
              initialType={browseRow.item_type}
              lineLabel={`material ${rows.indexOf(browseRow) + 1}${browseRow.material_sku_name.trim() ? ` (${browseRow.material_sku_name.trim()})` : ""}`}
              onPick={(m: BrowsedMaterial) => { patchRow(browseRow.key, materialPick(m.particulars, m.item_type)); setBrowseKey(null); }}
              onClose={() => setBrowseKey(null)}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

// Compact inputs for the selected-articles table cells.
const CELL_INPUT =
  "w-full h-7 px-1.5 text-[12px] text-center rounded-[2px] bg-white border border-[var(--aws-border-strong)] " +
  "outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e]";

/** A qty cell. Shows the WHOLE pending qty by default, the operator's figure
 *  once typed. Focusing selects the number so typing replaces it; a value above
 *  `max` (what is still pending) is capped there. While editing, the cell keeps
 *  exactly what was typed — a cell left blank goes back to the whole qty. */
function CellNumber({
  label, value, fallback, max, available, onChange, onFocus,
}: {
  label: string;
  /** The operator's own figure; undefined = use `fallback`. */
  value: number | undefined;
  /** The whole pending qty / pcs — what the cell holds until changed. */
  fallback: number | null;
  max?: number | null;
  /** "Available: …" — shown as the cell's tooltip. */
  available?: string;
  onChange: (n: number | undefined) => void;
  onFocus?: () => void;
}) {
  // Non-null only while the cell is focused: the text as typed.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = cellText(draft, value, fallback);
  return (
    <input
      type="number"
      min={0}
      max={max != null && max > 0 ? max : undefined}
      step="any"
      inputMode="decimal"
      value={shown}
      placeholder="—"
      aria-label={label}
      title={available}
      onFocus={(e) => {
        setDraft(shown);
        e.currentTarget.select();
        onFocus?.();
      }}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === "") { setDraft(""); return; }          // blank: decided on blur
        const n = parseQtyInput(raw, max);
        // Over what is pending: show the capped figure straight away.
        setDraft(n != null && n < parseFloat(raw) ? String(n) : raw);
        onChange(n);
      }}
      onBlur={() => {
        if (draft === "") onChange(undefined);             // left blank: back to the whole qty
        setDraft(null);
      }}
      // Mouse-wheel over a focused number input silently changes the value —
      // blur on wheel so an accidental scroll can't corrupt the qty.
      onWheel={(e) => e.currentTarget.blur()}
      className={`no-spinner tabular-nums ${CELL_INPUT}`}
    />
  );
}
