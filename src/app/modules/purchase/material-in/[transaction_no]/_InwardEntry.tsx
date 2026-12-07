"use client";

// Inward entry orchestrator: fetch the PO, hold the editable draft in a reducer,
// and render the summary (Task 3). Logistics form, line accordion, box sections,
// and the save flow are layered on in later tasks at the marked slots.

import { useEffect, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { useUserScope, useHasPermission } from "@/lib/user";
import { fmtNum, fmtDate } from "@/lib/po";
import { getPurchasePo, addBoxes, updateBoxes, saveReceive, newClientKey, createOneBox, updateOneBox, deleteOneBox, type PurchasePoDetail, type PurchaseLine, type SavedBox } from "@/lib/purchase-receive";
import { listArrivals, type ArrivalItem } from "@/lib/qc";
import { stockTakeNote, type StockTakeSync } from "@/lib/stock-take-sync";
import { inwardReducer, buildReceiveRequest, buildUpdateSections, buildAddSections, buildAddBoxesPayload, buildSavedDraftUpdates, boxApiFields, postedNewSectionIds, existingKey, purchaseBoxToPrint, savedBoxesByKey, sectionDates, type DraftState, type LogisticsField, type InwardAction, type SectionSeed, type PrintResolver, type SavedBoxes } from "./_boxEngine";
import { LineCard } from "./_LineCard";
import { type BoxActions, type BoxTarget } from "./_SectionEditor";
import { printLabels } from "./_labelPrint";
import { inwardWarehouseChoices, lockedWarehouse } from "./_warehouses";
import { SendIntimationModal } from "../_SendIntimationModal";

function matchKey(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

// Derive logistics prefill from the latest arrival intimation. Arrivals from one
// intimation share vehicle/invoice; prefer the most recent non-empty value. The
// intimation's single "Invoice No. / Challan No." fills both invoice + challan.
function intimationPrefill(arrivals: ArrivalItem[]): Partial<Record<LogisticsField, string>> {
  const byRecent = [...arrivals].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const vehicle = byRecent.find((a) => a.vehicle_no)?.vehicle_no ?? "";
  const invoice = byRecent.find((a) => a.invoice_no)?.invoice_no ?? "";
  const out: Partial<Record<LogisticsField, string>> = {};
  if (vehicle) out.vehicle_number = vehicle;
  if (invoice) {
    out.invoice_number = invoice;
    out.challan_number = invoice;
  }
  return out;
}

// One pre-seeded section per arrived article: a PO line that matches an arrival
// (by sku name) and has no existing section yet. Lot comes from the most recent
// matching arrival that carries one (often blank — qc_intimation may not have it).
function sectionSeeds(po: PurchasePoDetail, arrivals: ArrivalItem[]): SectionSeed[] {
  if (arrivals.length === 0) return [];
  const seeds: SectionSeed[] = [];
  for (const line of po.lines ?? []) {
    if ((line.sections ?? []).length > 0) continue; // already received
    const lineName = matchKey(line.sku_name) || matchKey(line.particulars);
    if (!lineName) continue;
    const matches = arrivals.filter((a) => matchKey(a.sku_name) === lineName);
    if (matches.length === 0) continue; // not intimated/arrived
    const lot = [...matches]
      .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))
      .find((a) => a.lot_number)?.lot_number ?? "";
    seeds.push({ line_number: line.line_number, lot_number: lot, clientKey: newClientKey() });
  }
  return seeds;
}

// What a full save did: what its two box requests (PUT and POST /boxes) report
// about Stock Take, and the boxes they stored (for the labels of a print).
type SaveStockTake = (StockTakeSync | null | undefined)[];
type SaveResult = { stockTake: SaveStockTake; saved: SavedBoxes };

export function InwardEntry({ transactionNo }: { transactionNo: string }): React.JSX.Element {
  const router = useRouter();
  // Permission gates (UX only — server still enforces + applies warehouse scope).
  // Saving receiving data (receive/update boxes) → material_in/edit.
  // Notifying QC (PO arrival intimation) → material_in/point/create.
  const canReceive = useHasPermission("purchase", "material_in", null, "edit");
  const canIntimate = useHasPermission("purchase", "material_in", "point", "create");
  const [po, setPo] = useState<PurchasePoDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Draft is null until the PO loads; the reducer's `reset` action seeds it.
  // `draft != null` therefore doubles as the "ready" flag (no ref needed).
  const [draft, dispatch] = useReducer(inwardReducer, null as unknown as DraftState);
  // Key of the per-section action currently running (e.g. "u:1:2"/"a:1:2"); disables that button.
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [intimateOpen, setIntimateOpen] = useState(false);
  // Non-null while a print is running (drives the overlay). `label` names the
  // current phase — save vs fetch vs render — so it stops blaming "preparing".
  const [printing, setPrinting] = useState<{ label: string; done: number; total: number } | null>(null);
  // box_ids that have been saved + printed — their rows render green.
  const [printedIds, setPrintedIds] = useState<Set<string>>(new Set());
  // Intimation-derived prefill (vehicle/invoice/challan), re-applied on every
  // reset so a per-section refresh doesn't drop it before the full save persists.
  const prefillRef = useRef<Partial<Record<LogisticsField, string>>>({});
  // Pre-seeded sections (per arrived article), re-applied on reset like prefill.
  const seedsRef = useRef<SectionSeed[]>([]);
  // The full save in flight, if any. Print during Save (or a double click) waits
  // for it instead of starting a second save that posts the same new sections
  // again — duplicate boxes and stock.
  const saveRef = useRef<Promise<SaveResult> | null>(null);
  // A user whose access covers one warehouse books every inward there: fill it
  // in once the draft and the user's scope are loaded, unless the PO already
  // has a warehouse saved.
  const { isAdmin, warehouses } = useUserScope();
  const lockedSite = lockedWarehouse(isAdmin, warehouses);
  const needsWarehouse = draft != null && !draft.header.warehouse;
  useEffect(() => {
    if (lockedSite && needsWarehouse) dispatch({ type: "setHeader", field: "warehouse", value: lockedSite });
  }, [lockedSite, needsWarehouse]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      setError(null);
      if (!transactionNo) {
        setError("No transaction selected.");
        setLoading(false);
        return;
      }
      try {
        const [data, arrivals] = await Promise.all([
          // Lazy: sections load with counts only; box rows fetch per expanded section.
          getPurchasePo(transactionNo, controller.signal, false),
          // Best-effort: QC may be unavailable or the txn may have no arrivals.
          listArrivals(transactionNo, controller.signal).catch(() => [] as ArrivalItem[]),
        ]);
        if (controller.signal.aborted) return;
        const prefill = intimationPrefill(arrivals);
        const seeds = sectionSeeds(data, arrivals);
        prefillRef.current = prefill;
        seedsRef.current = seeds;
        setPo(data);
        dispatch({ type: "reset", po: data, prefill, seeds });
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e instanceof Error && e.name === "AbortError") return;
        setError(e instanceof Error ? e.message : "Failed to load Purchase Order");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [transactionNo]);

  // Re-fetch the PO and reseed the draft (used after a per-section save).
  // Mirrors po-receiving.js refreshPO — unsaved new sections are discarded.
  async function refresh() {
    const data = await getPurchasePo(transactionNo, undefined, false);
    setPo(data);
    dispatch({ type: "reset", po: data, prefill: prefillRef.current, seeds: seedsRef.current });
  }

  async function handleUpdateSection(line: PurchaseLine, sectionNumber: number) {
    if (!po) return;
    const sections = buildUpdateSections(draft, po).filter(
      (s) => s.line_number === line.line_number && s.section_number === sectionNumber,
    );
    if (sections.length === 0) return;
    setBusy(`u:${line.line_number}:${sectionNumber}`);
    setToast(null);
    try {
      await updateBoxes(transactionNo, { sections });
      await refresh();
      setToast({ kind: "ok", text: `Section ${sectionNumber} updated` });
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "Update failed" });
    } finally {
      setBusy(null);
    }
  }

  async function handleAddBoxesToSection(line: PurchaseLine, sectionNumber: number) {
    const payload = buildAddBoxesPayload(draft, line, sectionNumber, Date.now());
    if (payload.boxes.length === 0) return;
    setBusy(`a:${line.line_number}:${sectionNumber}`);
    setToast(null);
    try {
      await addBoxes(transactionNo, { sections: [payload] });
      // Saved — clear the panel now, so a retry after a failed refresh can't
      // post the same boxes again.
      dispatch({ type: "clearAddBoxes", key: existingKey(line.line_number, sectionNumber) });
      await refresh();
      setToast({ kind: "ok", text: `Boxes added to Section ${sectionNumber}` });
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "Failed to add boxes" });
    } finally {
      setBusy(null);
    }
  }

  // Full save (reference save handler 1180-1406): receive → update existing
  // sections → create new sections, in order. Any step error aborts the rest.
  // No toast/refresh — reused by both Save and the save-then-print flow.
  // A call while a save is running joins that save instead of starting another.
  function doFullSave(): Promise<SaveResult> {
    if (!saveRef.current) {
      saveRef.current = runFullSave().finally(() => {
        saveRef.current = null;
      });
    }
    return saveRef.current;
  }

  // Resolves to what the box saves posted to Stock Take (the server does that in
  // the same requests, after the boxes are stored) and the boxes they stored.
  async function runFullSave(): Promise<SaveResult> {
    if (!po) return { stockTake: [], saved: new Map() };
    // Header first — it sets the warehouse the box inserts stamp onto inventory
    // batches. Then update existing boxes + add new sections in parallel (they
    // touch disjoint rows).
    await saveReceive(transactionNo, buildReceiveRequest(draft, po));
    // Existing boxes, plus draft boxes already saved on their own (by box_id).
    const updates = [...buildUpdateSections(draft, po), ...buildSavedDraftUpdates(draft)];
    const news = buildAddSections(draft, po, Date.now());
    const postedIds = postedNewSectionIds(draft, po);
    const [updated, added] = await Promise.allSettled([
      updates.length > 0 ? updateBoxes(transactionNo, { sections: updates }) : null,
      news.length > 0 ? addBoxes(transactionNo, { sections: news }) : null,
    ]);
    // The new sections are saved once their POST lands. Drop them from the draft
    // now, not on refresh, so a retry after a failed update or reload can't post
    // them again.
    if (news.length > 0 && added.status === "fulfilled") {
      dispatch({ type: "dropNewSections", ids: postedIds });
    }
    if (updated.status === "rejected") throw updated.reason;
    if (added.status === "rejected") throw added.reason;
    return {
      stockTake: [updated.value?.stock_take, added.value?.stock_take],
      saved: savedBoxesByKey(updated.value, added.value),
    };
  }

  async function handleSave() {
    if (!po) return;
    setBusy("save");
    setToast(null);
    try {
      const stockTake = stockTakeNote((await doFullSave()).stockTake);
      await refresh();
      // The boxes are saved either way; a Stock Take that wasn't updated shows as an
      // error so it is noticed, and the next Save posts what is missing.
      setToast(stockTake
        ? { kind: stockTake.failed ? "err" : "ok", text: `Receiving data saved successfully. ${stockTake.text}` }
        : { kind: "ok", text: "Receiving data saved successfully" });
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "Failed to save receiving data" });
    } finally {
      setBusy(null);
    }
  }

  // Save-then-print. Every print path (per-box / all / range) first persists the
  // full inward — logistics/transport + all box data — then resolves the boxes to
  // print (existing sections re-fetch, so labels carry the just-saved box_id) and
  // opens the browser/Windows preview (hidden iframe, chunked QR gen so thousands
  // of labels don't freeze it). Refresh runs last so nothing unmounts mid-print.
  // A new section's boxes are still drafts on the page when its print resolves:
  // their ids come from what the save stored (matched by each box's key).
  async function handlePrint(resolve: PrintResolver) {
    if (!po) return;
    setToast(null);
    setPrinting({ label: "Saving…", done: 0, total: 0 });
    try {
      const { saved } = await doFullSave();
      setPrinting({ label: "Loading boxes…", done: 0, total: 0 });
      const boxes = await resolve(saved);
      if (boxes.length === 0) {
        await refresh();
        return;
      }
      setPrinting({ label: "Rendering labels…", done: 0, total: boxes.length });
      await printLabels({
        entity: po.entity,
        transaction_no: po.transaction_no,
        boxes,
        onProgress: (done, total) => setPrinting({ label: "Rendering labels…", done, total }),
      });
      // Mark the printed boxes green (only saved boxes carry a box_id).
      const ids = boxes.map((b) => b.box_id).filter((id): id is string => !!id);
      if (ids.length) setPrintedIds((prev) => new Set([...prev, ...ids]));
      await refresh();
      setToast({ kind: "ok", text: `Saved & sent ${boxes.length} label${boxes.length === 1 ? "" : "s"} to print.` });
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "Save / print failed" });
    } finally {
      setPrinting(null);
    }
  }

  // ── One box at a time: a box row's print, Update and Delete ────────────────
  // Each acts on that box only. A box not saved yet is created on the PO
  // (POST /{txn}/box: the first box of a draft section makes the section, later
  // ones join it); a saved box is updated by its box_id (PUT /{txn}/box/{id}).
  // Either way the reply carries the box_id the label's QR needs. Nothing else on
  // the page is saved and the draft is not reloaded, so unsaved work stays.
  async function saveOneBox(t: BoxTarget): Promise<{ box: SavedBox; created: boolean }> {
    if (t.kind === "existing") return updateOneBox(transactionNo, t.boxId, boxApiFields(t.row));
    const fields = boxApiFields(t.box);
    if (t.box.box_id) return updateOneBox(transactionNo, t.box.box_id, fields);
    // A new box's stock is booked to the PO's warehouse: save the one picked here first.
    const warehouse = draft.header.warehouse.trim();
    if (warehouse && warehouse !== (po?.warehouse ?? "")) {
      await saveReceive(transactionNo, { header: { warehouse }, lines: [] });
      setPo((p) => (p ? { ...p, warehouse } : p));
    }
    if (t.kind === "panel") {
      const r = await createOneBox(transactionNo, {
        line_number: t.line.line_number, section_number: t.sectionNumber,
        box_number: t.box.box_number, client_key: t.box.key, ...fields,
      });
      dispatch({ type: "addBoxSaved", key: t.key, boxIndex: t.index, boxId: r.box.box_id });
      return r;
    }
    const s = t.section;
    const r = await createOneBox(transactionNo, {
      line_number: t.line.line_number,
      section_number: s.section_number,
      section_key: s.clientKey,
      section: { lot_number: s.lot_number || null, manufacturing_date: s.mfg_date || null, expiry_date: s.exp_date || null },
      box_number: t.box.box_number,
      client_key: t.box.key,
      ...fields,
      lot_number: fields.lot_number ?? (s.lot_number || null),
    });
    dispatch({ type: "newBoxSaved", id: s.id, boxIndex: t.index, boxId: r.box.box_id, sectionNumber: r.box.section_number });
    return r;
  }

  function boxNumberOf(t: BoxTarget): number {
    return t.kind === "existing" ? t.row.box_number : t.box.box_number;
  }

  async function handlePrintBox(t: BoxTarget) {
    if (!po) return;
    setToast(null);
    setPrinting({ label: `Saving box ${boxNumberOf(t)}…`, done: 0, total: 0 });
    try {
      const { box } = await saveOneBox(t);
      setPrinting({ label: "Rendering label…", done: 0, total: 1 });
      await printLabels({
        entity: po.entity,
        transaction_no: po.transaction_no,
        boxes: [purchaseBoxToPrint(box, t.line, box.section_number, t.kind === "new"
          ? { mfg_date: t.section.mfg_date, exp_date: t.section.exp_date }
          : sectionDates(po, t.line.line_number, box.section_number))],
        onProgress: (done, total) => setPrinting({ label: "Rendering label…", done, total }),
      });
      setPrintedIds((prev) => new Set([...prev, box.box_id]));
      setToast({ kind: "ok", text: `Box ${box.box_number} saved & sent to print.` });
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "Save / print failed" });
    } finally {
      setPrinting(null);
    }
  }

  async function handleSaveBox(t: BoxTarget) {
    setToast(null);
    setPrinting({ label: `Saving box ${boxNumberOf(t)}…`, done: 0, total: 0 });
    try {
      const { box, created } = await saveOneBox(t);
      setToast({ kind: "ok", text: `Box ${box.box_number} ${created ? "saved" : "updated"}.` });
    } catch (e) {
      setToast({ kind: "err", text: e instanceof Error ? e.message : "Failed to save the box" });
    } finally {
      setPrinting(null);
    }
  }

  async function handleDeleteBox(t: BoxTarget): Promise<boolean> {
    const n = boxNumberOf(t);
    const boxId = t.kind === "existing" ? t.boxId : t.box.box_id;
    const ok = window.confirm(
      boxId
        ? `Delete box ${n}? Only this box is removed (its stock is written off); no other box changes.`
        : `Remove box ${n} from this draft? It hasn't been saved; the other boxes keep their numbers.`,
    );
    if (!ok) return false;
    setToast(null);
    if (boxId) {
      setPrinting({ label: `Deleting box ${n}…`, done: 0, total: 0 });
      try {
        await deleteOneBox(transactionNo, boxId);
      } catch (e) {
        setToast({ kind: "err", text: e instanceof Error ? e.message : "Failed to delete the box" });
        return false;
      } finally {
        setPrinting(null);
      }
    }
    if (t.kind === "existing") {
      dispatch({ type: "forgetExistingBox", key: existingKey(t.line.line_number, t.sectionNumber), boxId: t.boxId });
    } else if (t.kind === "panel") {
      dispatch({ type: "removeAddBox", key: t.key, boxIndex: t.index });
    } else {
      dispatch({ type: "removeNewBox", id: t.section.id, boxIndex: t.index });
    }
    setToast({ kind: "ok", text: boxId ? `Box ${n} deleted.` : `Box ${n} removed from the draft.` });
    return true;
  }

  const boxActions: BoxActions = {
    print: (t) => void handlePrintBox(t),
    save: (t) => void handleSaveBox(t),
    remove: handleDeleteBox,
  };

  if (loading) return <Shell><Centered>Loading Purchase Order…</Centered></Shell>;
  if (error) return <Shell><Centered tone="err">{error}</Centered></Shell>;
  if (!po || !draft) return <Shell><Centered>Preparing…</Centered></Shell>;

  return (
    <Shell>
      {toast ? (
        <div
          className={[
            "mb-3 px-3 py-2 text-[13px] rounded-[2px] border flex items-center justify-between gap-2",
            toast.kind === "ok"
              ? "bg-[#eaf6ed] border-[#b6dbb1] text-[var(--text-success)]"
              : "bg-[#fbeced] border-[#f0c0c4] text-[var(--aws-error)]",
          ].join(" ")}
        >
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="text-[16px] leading-none opacity-60 hover:opacity-100">×</button>
        </div>
      ) : null}

      {printing ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="bg-white rounded-md border border-[var(--aws-border)] px-6 py-5 text-center shadow-lg min-w-[260px]">
            <div className="inline-block w-5 h-5 border-2 border-[var(--aws-border-strong)] border-t-[var(--aws-orange)] rounded-full animate-spin mb-3" />
            <div className="text-[13px] font-semibold text-[var(--text-primary)]">{printing.label}</div>
            {printing.total > 0 ? (
              <div className="text-[12px] text-[var(--text-secondary)] mt-1 tabular-nums">
                {printing.done.toLocaleString("en-IN")} / {printing.total.toLocaleString("en-IN")}
              </div>
            ) : null}
            {printing.total > 0 ? (
              <div className="mt-3 h-1.5 w-full bg-[var(--surface-subtle)] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[var(--aws-orange)] transition-all"
                  style={{ width: `${Math.round((printing.done / printing.total) * 100)}%` }}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <SummaryGrid po={po} />

      <LogisticsForm header={draft.header} dispatch={dispatch} />

      <div className="mb-4">
        <div className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-muted)] mb-2">Line Items — Stores Data</div>
        {po.lines.length === 0 ? (
          <div className="bg-white border border-[var(--aws-border)] rounded-md p-6 text-center text-[12px] text-[var(--text-muted)] italic">No articles on this PO.</div>
        ) : (
          po.lines.map((l) => (
            <LineCard
              key={l.line_number}
              line={l}
              draft={draft}
              dispatch={dispatch}
              transactionNo={transactionNo}
              onUpdateSection={handleUpdateSection}
              onAddBoxesToSection={handleAddBoxesToSection}
              busy={busy}
              onPrint={handlePrint}
              printedIds={printedIds}
              boxActions={boxActions}
            />
          ))
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--aws-border)] pt-4">
        {/* Notify QC — gated on material_in/point/create; pre-filled with the inward's data */}
        {canIntimate ? (
          <button
            type="button"
            onClick={() => setIntimateOpen(true)}
            className="h-9 px-4 text-[13px] rounded-[2px] border border-[var(--aws-border-strong)] bg-white hover:border-[#2c5fa8] hover:text-[#2c5fa8] inline-flex items-center gap-2"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
            Intimate QC
          </button>
        ) : <span />}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => router.push("/modules/purchase/material-in")}
            className="h-9 px-4 text-[13px] rounded-[2px] border border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-navy)]"
          >
            Cancel
          </button>
          {/* Save receiving data — gated on material_in/edit */}
          {canReceive ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleSave}
              className="h-9 px-4 text-[13px] rounded-[2px] bg-[var(--aws-orange)] text-white font-semibold hover:bg-[var(--aws-orange-hover)] disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
            >
              {busy === "save" ? (
                <span className="inline-block w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              ) : null}
              {busy === "save" ? "Saving…" : "Save Receiving Data"}
            </button>
          ) : null}
        </div>
      </div>

      {intimateOpen ? (
        <SendIntimationModal
          transactionNo={po.transaction_no}
          poNumber={po.po_number ?? ""}
          vendor={po.vendor_supplier_name ?? ""}
          articles={po.lines.map((l) => ({ line_number: l.line_number, name: l.sku_name || l.particulars || "—" }))}
          initialVehicle={draft.header.vehicle_number ?? ""}
          initialInvoice={draft.header.challan_number || draft.header.invoice_number || ""}
          transportReadOnly
          onBeforeSend={async () => {
            // Save the inward logistics (vehicle/challan/etc.) before intimating.
            await saveReceive(transactionNo, buildReceiveRequest(draft, po));
          }}
          onClose={() => setIntimateOpen(false)}
        />
      ) : null}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-3">
        <BackLink parentHref="/modules/purchase/material-in" label="Material In" />
      </div>
      <div className="mb-4">
        <h1 className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)]">PO Receiving</h1>
        <p className="text-[13px] text-[var(--text-secondary)] mt-1">Box-wise inward entry — record logistics and weigh boxes per article.</p>
      </div>
      {children}
    </div>
  );
}

function Centered({ children, tone }: { children: React.ReactNode; tone?: "err" }) {
  return (
    <div
      className={[
        "bg-white border rounded-md p-10 text-center text-[13px]",
        tone === "err" ? "border-[#f0c0c4] text-[var(--aws-error)]" : "border-[var(--aws-border)] text-[var(--text-secondary)]",
      ].join(" ")}
    >
      <span className="inline-flex items-center gap-2">
        {tone === "err" ? null : (
          <span className="inline-block w-4 h-4 border-2 border-[var(--aws-border-strong)] border-t-[var(--aws-orange)] rounded-full animate-spin" />
        )}
        {children}
      </span>
    </div>
  );
}

// Logistics & Receiving form — 12 Stores-owned fields (reference index.html 146-202).
const LOGISTICS_DEFS: { field: LogisticsField; label: string; placeholder: string; type?: string; mono?: boolean }[] = [
  { field: "customer_party_name", label: "Customer / Party", placeholder: "Buyer party name" },
  { field: "vehicle_number", label: "Vehicle Number", placeholder: "MH12AB1234", mono: true },
  { field: "transporter_name", label: "Transporter", placeholder: "Transporter name" },
  { field: "lr_number", label: "LR Number", placeholder: "Lorry receipt number", mono: true },
  { field: "source_location", label: "Source Location", placeholder: "Origin" },
  { field: "challan_number", label: "Challan Number", placeholder: "Challan no", mono: true },
  { field: "invoice_number", label: "Invoice Number", placeholder: "Invoice no", mono: true },
  { field: "grn_number", label: "GRN Number", placeholder: "GRN no", mono: true },
  { field: "system_grn_date", label: "GRN Date", placeholder: "", type: "datetime-local" },
  { field: "purchased_by", label: "Purchased By", placeholder: "Name" },
  { field: "inward_authority", label: "Inward Authority", placeholder: "Who authorized" },
  { field: "warehouse", label: "Warehouse", placeholder: "e.g. W202", mono: true },
];

function LogisticsForm({
  header,
  dispatch,
}: {
  header: DraftState["header"];
  dispatch: React.Dispatch<InwardAction>;
}) {
  const { isAdmin, warehouses } = useUserScope();
  // Warehouses and cold stores this user may book to (admins see all), from
  // the site table. Keep an already-saved value selectable even if it now
  // falls outside the user's scope; a saved spelling of a listed site shows
  // as that site (_warehouses.ts).
  const warehouseChoice = inwardWarehouseChoices(header.warehouse, isAdmin, warehouses);
  // Access to one warehouse: shown fixed, no dropdown (the page fills it in).
  // Access to several, or an admin: the dropdown of those sites.
  const lockedSite = lockedWarehouse(isAdmin, warehouses);
  return (
    <div className="bg-white border border-[var(--aws-border)] rounded-md p-4 mb-4">
      <div className="mb-3">
        <div className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-muted)]">Logistics &amp; Receiving</div>
        <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Pre-filled from the PO and the latest arrival intimation (vehicle no., invoice / challan) where available.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
        {LOGISTICS_DEFS.map((d) => {
          const id = `mi-recv-${d.field}`;
          return (
            <div key={d.field} className="flex flex-col gap-1">
              <label htmlFor={id} className="text-[11px] font-semibold text-[var(--text-primary)]">
                {d.label}
                {d.field === "warehouse" && lockedSite ? (
                  <span className="font-normal text-[var(--text-muted)]"> · from your access</span>
                ) : null}
              </label>
              {d.field === "warehouse" && lockedSite ? (
                <input
                  id={id}
                  type="text"
                  readOnly
                  value={warehouseChoice.value || lockedSite}
                  title="Set by your warehouse access"
                  className="h-8 px-2 text-[13px] rounded-[2px] bg-[var(--surface-subtle)] border border-[var(--aws-border)] text-[var(--text-primary)] font-mono cursor-not-allowed outline-none"
                />
              ) : d.field === "warehouse" ? (
                <select
                  id={id}
                  value={warehouseChoice.value}
                  onChange={(e) => dispatch({ type: "setHeader", field: d.field, value: e.target.value })}
                  className="h-8 px-2 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e] font-mono"
                >
                  <option value="">Select warehouse…</option>
                  {warehouseChoice.options.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={id}
                  type={d.type ?? "text"}
                  value={header[d.field] ?? ""}
                  placeholder={d.placeholder}
                  onChange={(e) => dispatch({ type: "setHeader", field: d.field, value: e.target.value })}
                  className={[
                    "h-8 px-2 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e]",
                    d.mono ? "font-mono" : "",
                  ].join(" ")}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SummaryGrid({ po }: { po: PurchasePoDetail }) {
  const cell = (label: string, value: React.ReactNode, mono = false) => (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-muted)]">{label}</span>
      <span className={["text-[13px] text-[var(--text-primary)] break-words", mono ? "font-mono" : ""].join(" ")}>{value}</span>
    </div>
  );
  return (
    <div className="bg-white border border-[var(--aws-border)] rounded-md p-4 mb-4 grid grid-cols-2 md:grid-cols-5 gap-4">
      {cell("Transaction No", po.transaction_no || "—", true)}
      {cell("Entity", (po.entity || "").toUpperCase() || "—", true)}
      {cell("PO Date", fmtDate(po.po_date), true)}
      {cell("PO Number", po.po_number || "—", true)}
      {cell("Vendor", po.vendor_supplier_name || "—")}
      {cell("Voucher Type", po.voucher_type || "—")}
      {cell("Lines", fmtNum(po.total_lines), true)}
      {cell("Status", po.status || "pending")}
      <div className="col-span-2 md:col-span-5">{cell("Consignee Address", po.consignee_address || "—")}</div>
    </div>
  );
}
