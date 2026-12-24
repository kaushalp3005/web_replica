"use client";

// "Before job cards" — shown with the new process orders, above their rows, as
// soon as Create Process Order succeeds.
//
//   * Merged job card suggestions: articles that START WITH THE SAME PROCESS on
//     the same factory and floor (POST /plans-v2/merge-process/validate with
//     by="process"). Each can be reviewed and built in the Merge process wizard;
//     nothing is merged from here on its own.
//   * RM & PM in stock: what these process orders need — what their job cards
//     will indent — against Stock Take (POST /plans-v2/material-check).
//
// A JOB CARD IS NOT CREATED WHILE ITS MATERIAL IS SHORT (the server refuses, for
// the types in gate_types — RM today). So a short material is REQUESTED here, as
// it is on a job card's Material allocation tab: the Request button raises a
// floor requisition for the process order line (lib/floor-requisitions), Stores
// issues it from Production → Floor Requisitions, and what Stores has issued
// counts as covered for that line. When the job card is made, the request moves
// onto it.
//
// Both reads repeat whenever the panel reloads (a job card made, a merge built)
// and after a request is raised here.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { friendlyApiError } from "@/lib/apiErrors";
import { BTN, BTN_PRIMARY, FIELD, RequisitionModal, StatusTag, TEXTAREA } from "@/components/floor-requisitions/RequisitionUi";
import { checkQty, formatQty } from "@/lib/floor-requisition-form";
import { raiseFloorRequisition, RequisitionConflictError } from "@/lib/floor-requisitions";
import { GRID_HEAD_ROW, GRID_ROW, GRID_TABLE, GRID_TD, GRID_TH, GRID_WRAP } from "@/lib/gridTable";
import {
  fetchMaterialCheck, validateProcessMerge,
  type MaterialCheck, type MaterialCheckRow, type ProcessMergeGroup, type ProcessMergeValidation,
} from "@/lib/plans";
import { isCommonSfgProcess } from "@/lib/processCatalog";
import { useHasPermission } from "@/lib/user";

const CARD = "rounded border border-[var(--aws-border)] bg-white p-3";
const TITLE = "text-[11px] uppercase tracking-wide font-bold text-[var(--text-primary)]";

function num(v: number): string {
  return v.toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

type Read<T> = { data: T | null; error: string | null; loading: boolean };

export function BeforeJobCards({ planIds, reloadKey, onReviewMerge }: {
  planIds: number[];
  /** Changes when the host reloads its rows; both reads follow. */
  reloadKey: number;
  /** Open the Merge process wizard on these process orders (grouped by process). */
  onReviewMerge: (planIds: number[]) => void;
}) {
  const [merge, setMerge] = useState<Read<ProcessMergeValidation>>({ data: null, error: null, loading: true });
  const [stock, setStock] = useState<Read<MaterialCheck>>({ data: null, error: null, loading: true });
  // Bumped after a request is raised here, so the stock table shows it.
  const [ownKey, setOwnKey] = useState(0);
  const idsKey = planIds.join(",");

  useEffect(() => {
    const ids = idsKey.split(",").map(Number).filter((n) => Number.isFinite(n));
    const ctrl = new AbortController();
    void (async () => {
      const [m, s] = await Promise.allSettled([
        validateProcessMerge(ids, { by: "process", signal: ctrl.signal }),
        fetchMaterialCheck(ids, ctrl.signal),
      ]);
      if (ctrl.signal.aborted) return;
      setMerge(m.status === "fulfilled"
        ? { data: m.value, error: null, loading: false }
        : { data: null, error: friendlyApiError(m.reason), loading: false });
      setStock(s.status === "fulfilled"
        ? { data: s.value, error: null, loading: false }
        : { data: null, error: friendlyApiError(s.reason), loading: false });
    })();
    return () => ctrl.abort();
  }, [idsKey, reloadKey, ownKey]);

  const blocked = !!stock.data?.blocked;
  return (
    <div className="mb-3 rounded border border-[var(--aws-border)] bg-[var(--surface-subtle)] p-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <span className="text-[12px] font-bold text-[var(--text-primary)]">Before job cards</span>
        <span className="text-[11px] text-[var(--text-secondary)]">
          Check what can run as one job card and whether the material is in stock, then create the job cards below.
        </span>
      </div>
      {blocked ? (
        <div role="alert" className="mb-2 rounded border border-[#e6bcbe] bg-[#fdf0f1] px-3 py-2 text-[12px] text-[var(--aws-error)]">
          <strong>Job cards cannot be created yet.</strong>{" "}
          {stock.data!.summary.blocking} {(stock.data!.gate_types.join(" / ") || "material").toUpperCase()} material
          {stock.data!.summary.blocking === 1 ? " is" : "s are"} short in Stock Take. Request {stock.data!.summary.blocking === 1 ? "it" : "them"} from
          Stores below; a job card can be created once the material is issued or back in stock.
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-5 xl:items-start">
        <div className="xl:col-span-2"><MergeSuggestions read={merge} onReviewMerge={onReviewMerge} /></div>
        <div className="xl:col-span-3"><MaterialStock read={stock} onChanged={() => setOwnKey((k) => k + 1)} /></div>
      </div>
    </div>
  );
}

// ── Request material from the Process Order page ─────────────────────────
//
// The same RM & PM table and Request button, for one process order opened from
// the Process Order List, whatever stage it is at. A request does not need the
// articles' processes or floors (the server stores "Floor not set" and the job
// card's floor replaces it); on a line that already has job cards it goes onto
// the first card.

export function MaterialRequestPanel({ planIds, reloadKey, onClose }: {
  planIds: number[];
  /** Changes when the host reloads the process order; the check follows. */
  reloadKey: number;
  onClose?: () => void;
}) {
  const [stock, setStock] = useState<Read<MaterialCheck>>({ data: null, error: null, loading: true });
  const [ownKey, setOwnKey] = useState(0);
  const idsKey = planIds.join(",");

  useEffect(() => {
    const ids = idsKey.split(",").map(Number).filter((n) => Number.isFinite(n));
    const ctrl = new AbortController();
    void (async () => {
      try {
        const s = await fetchMaterialCheck(ids, ctrl.signal);
        if (!ctrl.signal.aborted) setStock({ data: s, error: null, loading: false });
      } catch (e) {
        if (!ctrl.signal.aborted) setStock({ data: null, error: friendlyApiError(e), loading: false });
      }
    })();
    return () => ctrl.abort();
  }, [idsKey, reloadKey, ownKey]);

  return (
    <div className="mb-4 rounded border border-[var(--aws-border)] bg-[var(--surface-subtle)] p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[12px] font-bold text-[var(--text-primary)]">Request material</span>
          <span className="text-[11px] text-[var(--text-secondary)]">
            Ask Stores for the RM and PM this process order needs. Floors and processes do not have to be set first.
          </span>
        </div>
        {onClose ? (
          <button type="button" onClick={onClose} className="text-[11px] text-[var(--aws-link)] hover:underline">Close</button>
        ) : null}
      </div>
      <MaterialStock read={stock} onChanged={() => setOwnKey((k) => k + 1)} />
    </div>
  );
}

// ── Merged job card suggestions ───────────────────────────────────────────

function MergeSuggestions({ read, onReviewMerge }: {
  read: Read<ProcessMergeValidation>;
  onReviewMerge: (planIds: number[]) => void;
}) {
  const groups = read.data?.groups ?? [];
  // Articles that could not even be compared, because their first process has
  // no floor yet: worth saying, since giving them one may produce a suggestion.
  const noFloor = (read.data?.ineligible ?? []).filter((i) => /no process step|floor/i.test(i.reason) && !/same/i.test(i.reason));
  return (
    <div className={CARD}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className={TITLE}>Merged job card suggestions{groups.length ? ` · ${groups.length}` : ""}</span>
      </div>
      {read.loading ? (
        <p className="text-[12px] text-[var(--text-secondary)]">Checking for the same process on the same floor…</p>
      ) : read.error ? (
        <p className="text-[12px] text-[var(--aws-error)]">Could not check for merges: {read.error}</p>
      ) : groups.length === 0 ? (
        <p className="text-[12px] text-[var(--text-secondary)]">
          No two articles start with the same process on the same factory and floor, so there is nothing to merge.
        </p>
      ) : (
        <ul className="space-y-2">
          {groups.map((g, i) => <SuggestionCard key={i} group={g} onReviewMerge={onReviewMerge} />)}
        </ul>
      )}
      {!read.loading && !read.error && noFloor.length > 0 ? (
        <p className="mt-2 text-[11px] text-[var(--text-muted)]">
          {noFloor.length} article{noFloor.length === 1 ? " has" : "s have"} no floor on the first process, so{" "}
          {noFloor.length === 1 ? "it was" : "they were"} not compared: {noFloor.slice(0, 4).map((n) => n.fg_sku_name || `line ${n.plan_line_id}`).join(", ")}
          {noFloor.length > 4 ? ` and ${noFloor.length - 4} more` : ""}.
        </p>
      ) : null}
    </div>
  );
}

function SuggestionCard({ group, onReviewMerge }: {
  group: ProcessMergeGroup;
  onReviewMerge: (planIds: number[]) => void;
}) {
  const planIds = [...new Set(group.members.map((m) => m.plan_id))];
  return (
    <li className="rounded border border-[var(--aws-border)] bg-[#fff8f0] p-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-[var(--text-primary)]">
            {group.key.process || "Same process"}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            <span className="uppercase">{group.key.factory}</span> · {group.key.floor} ·{" "}
            {group.members.length} articles · {num(group.total_qty_kg)} kg in one job card
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {isCommonSfgProcess(group.key.process)
              ? "Makes one common SFG for all of them."
              : "Each article keeps its own SFG."}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onReviewMerge(planIds)}
          title="Open the merge wizard on these articles. Nothing is created until you confirm there."
          className="h-7 shrink-0 rounded-[2px] border border-[var(--aws-orange-active)] bg-[var(--aws-orange)] px-2.5 text-[11px] font-semibold text-white hover:bg-[var(--aws-orange-hover)]"
        >
          Review merged job card
        </button>
      </div>
      <ul className="mt-1.5 space-y-0.5">
        {group.members.map((m) => (
          <li key={m.plan_line_id} className="flex items-baseline justify-between gap-2 text-[11px]">
            <span className="min-w-0 truncate text-[var(--text-primary)]">
              {m.fg_sku_name || "—"}
              {m.carded ? <span className="ml-1 text-[var(--text-muted)]">(has job cards; the merge rebuilds them)</span> : null}
            </span>
            <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
              {m.planned_qty_kg != null ? `${num(m.planned_qty_kg)} kg` : "—"}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

// ── Material in stock ─────────────────────────────────────────────────────

const STATUS: Record<MaterialCheckRow["status"], { label: string; cls: string }> = {
  ok:       { label: "In stock",     cls: "text-[#1d8102] bg-[#eaf6ed] border-[#b6dbb1]" },
  short:    { label: "Short",        cls: "text-[#8a5a00] bg-[#fff4d6] border-[#f0d48a]" },
  no_stock: { label: "Not in stock", cls: "text-[var(--aws-error)] bg-[#fdf0f1] border-[#e6bcbe]" },
};

function MaterialStock({ read, onChanged }: { read: Read<MaterialCheck>; onChanged: () => void }) {
  // Everything is listed by default: the point is to see the stock, not only
  // the gaps. The toggle narrows it to what needs action.
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [requesting, setRequesting] = useState<MaterialCheckRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The job card tab's rule: floor_requisitions > create raises a request.
  const canRaise = useHasPermission("production", "floor_requisitions", null, "create");
  const data = read.data;
  const all = data?.materials ?? [];
  const gaps = all.filter((m) => m.status !== "ok");
  const rows = onlyGaps ? gaps : all;
  const problems = (data?.lines ?? []).filter((l) => l.problem);
  const gated = new Set(data?.gate_types ?? []);

  return (
    <div className={CARD}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className={TITLE}>RM &amp; PM in stock · Stock Take</span>
        {data && all.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[var(--text-secondary)]">{all.length} materials</span>
            {data.summary.no_stock > 0 ? <Chip cls={STATUS.no_stock.cls}>{data.summary.no_stock} not in stock</Chip> : null}
            {data.summary.short > 0 ? <Chip cls={STATUS.short.cls}>{data.summary.short} short</Chip> : null}
            {gaps.length === 0 ? <Chip cls={STATUS.ok.cls}>all covered</Chip> : null}
            {gaps.length > 0 && gaps.length < all.length ? (
              <label className="ml-1 inline-flex cursor-pointer items-center gap-1 text-[var(--text-secondary)]">
                <input type="checkbox" checked={onlyGaps} onChange={(e) => setOnlyGaps(e.target.checked)} className="accent-[var(--aws-orange)]" />
                Only what is missing
              </label>
            ) : null}
          </div>
        ) : null}
      </div>

      {notice ? (
        <p className="mb-1.5 rounded-sm border border-[#b6dbb1] bg-[#eaf6ed] px-2 py-1 text-[11px] text-[#1d8102]">{notice}</p>
      ) : null}

      {read.loading ? (
        <p className="text-[12px] text-[var(--text-secondary)]">Checking Stock Take for the RM and PM…</p>
      ) : read.error ? (
        <p className="text-[12px] text-[var(--aws-error)]">Could not check the stock: {read.error}</p>
      ) : all.length === 0 ? (
        <p className="text-[12px] text-[var(--text-secondary)]">These process orders need no RM or PM from their BOMs.</p>
      ) : (
        <div className={GRID_WRAP}>
          <div className="max-h-[340px] overflow-auto">
            <table className={`${GRID_TABLE} min-w-[760px]`}>
              <thead className="sticky top-0">
                <tr className={GRID_HEAD_ROW}>
                  <th className={`${GRID_TH} text-left`}>Material</th>
                  <th className={GRID_TH}>Type</th>
                  <th className={`${GRID_TH} text-right`}>Needed</th>
                  <th className={`${GRID_TH} text-right`}>In stock</th>
                  <th className={`${GRID_TH} text-right`}>Short by</th>
                  <th className={GRID_TH}>Status</th>
                  <th className={GRID_TH}>Request</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const counted = m.stock_items.map((s) => s.name).filter(Boolean);
                  const usedBy = m.used_by.map((u) => `${u.fg_sku_name || `line ${u.plan_line_id}`}: ${num(u.needed)} ${m.unit}`).join("\n");
                  const blocks = m.short_by > 0 && gated.has(m.item_type);
                  return (
                    <tr key={`${m.item_type}:${m.unit}:${m.material}`} className={GRID_ROW}>
                      <td className={`${GRID_TD} text-left`} title={usedBy ? `Needed by\n${usedBy}` : undefined}>
                        <div className="text-[12px] text-[var(--text-primary)]">{m.material}</div>
                        {counted.length > 0 && counted.some((c) => (c || "").trim().toLowerCase() !== m.material.trim().toLowerCase()) ? (
                          <div className="text-[10px] text-[var(--text-muted)]">Stock Take: {counted.slice(0, 3).join(", ")}{counted.length > 3 ? ` +${counted.length - 3}` : ""}</div>
                        ) : null}
                        {m.issued_to_order > 0 ? (
                          <div className="text-[10px] text-[#1d8102]">{num(m.issued_to_order)} {m.unit} already issued to this order</div>
                        ) : null}
                      </td>
                      <td className={`${GRID_TD} uppercase text-[11px] text-[var(--text-secondary)]`}>{m.item_type}</td>
                      <td className={`${GRID_TD} text-right tabular-nums`}>{num(m.needed)} {m.unit}</td>
                      <td className={`${GRID_TD} text-right tabular-nums`}>{num(m.in_stock)} {m.unit}</td>
                      <td className={`${GRID_TD} text-right tabular-nums ${m.short_by > 0 ? "font-semibold text-[var(--aws-error)]" : "text-[var(--text-muted)]"}`}>
                        {m.short_by > 0 ? `${num(m.short_by)} ${m.unit}` : "—"}
                      </td>
                      <td className={GRID_TD}>
                        <Chip cls={STATUS[m.status].cls}>{m.status === "ok" && m.issued_to_order > 0 && m.in_stock < m.needed ? "Issued" : STATUS[m.status].label}</Chip>
                        {blocks ? <div className="mt-0.5 text-[10px] font-semibold text-[var(--aws-error)]">Blocks job card</div> : null}
                      </td>
                      <td className={`${GRID_TD} text-left`}>
                        <RequestCell m={m} canRaise={canRaise} onRequest={() => { setNotice(null); setRequesting(m); }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {problems.length > 0 ? (
        <p className="mt-2 text-[11px] text-[var(--aws-error)]">
          Not counted: {problems.slice(0, 4).map((p) => `${p.fg_sku_name || `line ${p.plan_line_id}`} (${p.problem})`).join("; ")}
          {problems.length > 4 ? ` and ${problems.length - 4} more` : ""}.
        </p>
      ) : null}
      {(data?.notes ?? []).map((n) => (
        <p key={n} className="mt-2 text-[11px] text-[var(--aws-error)]">{n}</p>
      ))}
      {data && all.length > 0 ? (
        <p className="mt-2 text-[11px] text-[var(--text-muted)]">
          Needed is what the job cards will ask the stores for, loss included. In stock is Stock Take&apos;s fresh stock
          across all warehouses and floors, matched by name; it goes down when Stores issues a request.
          {gated.size > 0
            ? ` A job card is not created while ${[...gated].map((g) => g.toUpperCase()).join(" or ")} is short.`
            : ""}
          {gated.has("pm") ? "" : " PM does not block a job card yet."}
        </p>
      ) : null}

      {requesting ? (
        <RequestDialog
          m={requesting}
          onClose={() => setRequesting(null)}
          onRaised={(count) => {
            setRequesting(null);
            setNotice(`${count} request${count === 1 ? "" : "s"} sent to Stores for ${requesting.material}. Track ${count === 1 ? "it" : "them"} in Production → Floor Requisitions.`);
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

// The Request column, as on the job card's Material allocation tab: the open
// request while one is waiting for Stores, else the latest one and a button.
function RequestCell({ m, canRaise, onRequest }: {
  m: MaterialCheckRow; canRaise: boolean; onRequest: () => void;
}) {
  const live = m.requests.filter((r) => r.status !== "cancelled");
  const open = live.filter((r) => r.status === "raised");
  // A line with an open request cannot raise another for the same article.
  const openLines = new Set(open.map((r) => r.plan_line_id));
  const free = m.used_by.some((u) => !openLines.has(u.plan_line_id));
  const latest = live[0];
  return (
    <div className="flex flex-col items-start gap-1">
      {open.length > 0 ? (
        <span className="text-[11px] text-[var(--text-secondary)]">
          {open.map((r) => `#${r.requisition_id}`).join(", ")} waiting for Stores
        </span>
      ) : latest ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
          <span className="font-mono">#{latest.requisition_id}</span>
          <StatusTag status={latest.status} />
          {latest.issued_qty != null ? <span>{formatQty(latest.issued_qty, latest.unit)}</span> : null}
        </span>
      ) : null}
      {free ? (
        <button
          type="button"
          className={m.short_by > 0 ? BTN_PRIMARY : BTN}
          style={{ height: 26, fontSize: 12 }}
          disabled={!canRaise}
          title={canRaise ? "Ask Stores to issue this material for the process order" : "You do not have permission to raise a request"}
          onClick={onRequest}
        >
          Request
        </button>
      ) : null}
    </div>
  );
}

// Raise the request: one per article (process order line) that uses the
// material, each for its own quantity, because what Stores issues is credited to
// the line it was raised for. The quantities open with each article's share of
// the shortage; an article left blank is not requested.
function RequestDialog({ m, onClose, onRaised }: {
  m: MaterialCheckRow;
  onClose: () => void;
  onRaised: (count: number) => void;
}) {
  const firstRef = useRef<HTMLInputElement>(null);
  const openLines = new Set(m.requests.filter((r) => r.status === "raised").map((r) => r.plan_line_id));
  const lines = m.used_by.filter((u) => !openLines.has(u.plan_line_id));
  const outstanding = lines.map((u) => Math.max(0, u.needed - u.issued));
  const total = outstanding.reduce((a, b) => a + b, 0);
  const [qty, setQty] = useState<string[]>(() => lines.map((_, i) => {
    if (!(m.short_by > 0) || total <= 0) return "";
    const share = m.short_by * (outstanding[i] / total);
    if (share <= 0) return "";
    return m.unit === "pcs" ? String(Math.ceil(share)) : String(Math.ceil(share * 1000) / 1000);
  }));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const wanted: { plan_line_id: number; value: number }[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (!qty[i].trim()) continue;
      const checked = checkQty(qty[i], m.unit);
      if (!checked.ok) {
        setError(`${lines[i].fg_sku_name || "Article"}: ${checked.message}`);
        return;
      }
      wanted.push({ plan_line_id: lines[i].plan_line_id, value: checked.value });
    }
    if (wanted.length === 0) {
      setError("Enter a quantity for at least one article.");
      return;
    }
    setSaving(true);
    setError(null);
    let done = 0;
    try {
      for (const w of wanted) {
        await raiseFloorRequisition({
          plan_line_id: w.plan_line_id,
          material_sku_name: m.material,
          requested_qty: w.value,
          note: note.trim() || undefined,
        });
        done++;
      }
      onRaised(done);
    } catch (err) {
      const msg = err instanceof RequisitionConflictError ? err.message : friendlyApiError(err);
      // Some may already be raised: say so, and close on the next open.
      setError(done > 0 ? `${done} request${done === 1 ? " was" : "s were"} sent, then: ${msg}` : msg);
      if (done > 0) onRaised(done);
    } finally {
      setSaving(false);
    }
  }

  return (
    <RequisitionModal title="Request material" onClose={onClose} initialFocus={firstRef} wide={lines.length > 1}>
      <form onSubmit={submit} className="flex flex-col gap-3 p-4">
        <div>
          <p className="text-[13px] font-semibold text-[var(--text-primary)] break-words">{m.material}</p>
          <p className="text-[12px] text-[var(--text-secondary)]">{m.item_type.toUpperCase()} · for the process order (floors and processes not needed)</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px] text-[var(--text-primary)]">
          <dt className="text-[var(--text-muted)]">Needed</dt>
          <dd className="font-mono tabular-nums">{formatQty(m.needed, m.unit)}</dd>
          <dt className="text-[var(--text-muted)]">In stock (Stock Take)</dt>
          <dd className="font-mono tabular-nums">{formatQty(m.in_stock, m.unit)}</dd>
          {m.issued_to_order > 0 ? (
            <>
              <dt className="text-[var(--text-muted)]">Already issued to this order</dt>
              <dd className="font-mono tabular-nums">{formatQty(m.issued_to_order, m.unit)}</dd>
            </>
          ) : null}
          <dt className="text-[var(--text-muted)]">Shortage</dt>
          <dd className={`font-mono tabular-nums ${m.short_by > 0 ? "font-semibold text-[var(--text-danger)]" : ""}`}>
            {m.short_by > 0 ? formatQty(m.short_by, m.unit) : "None"}
          </dd>
        </dl>
        {lines.length === 0 ? (
          <p className="text-[12px] text-[var(--text-secondary)]">Every article that uses this material already has a request waiting for Stores.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-[12px] text-[var(--text-secondary)]">
              Quantity{lines.length > 1 ? " for each article that uses it (leave blank to skip one)" : ""}
            </span>
            {lines.map((u, i) => (
              <label key={u.plan_line_id} className="flex flex-wrap items-center gap-2 text-[12px]">
                {lines.length > 1 ? (
                  <span className="min-w-0 flex-1 text-[var(--text-primary)]">
                    {u.fg_sku_name || `Line ${u.plan_line_id}`}
                    <span className="ml-1 text-[var(--text-muted)]">needs {formatQty(u.needed, m.unit)}</span>
                  </span>
                ) : null}
                <span className={`flex items-center gap-2 ${lines.length > 1 ? "" : "flex-1"}`}>
                  <input
                    ref={i === 0 ? firstRef : undefined}
                    inputMode="decimal"
                    autoComplete="off"
                    value={qty[i]}
                    onChange={(e) => setQty((q) => q.map((v, j) => (j === i ? e.target.value : v)))}
                    className={`${FIELD} ${lines.length > 1 ? "w-[120px]" : "min-w-0 flex-1"} font-mono`}
                    aria-label={`Quantity for ${u.fg_sku_name || "this article"}`}
                  />
                  <span className="text-[13px] text-[var(--text-primary)]">{m.unit}</span>
                </span>
              </label>
            ))}
          </div>
        )}
        <label className="flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]">
          Note (optional)
          <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={TEXTAREA} />
        </label>
        {error ? <p role="alert" className="text-[12px] text-[var(--aws-error)]">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={BTN} onClick={onClose}>Cancel</button>
          <button type="submit" className={BTN_PRIMARY} disabled={saving || lines.length === 0}>
            {saving ? "Raising…" : "Raise request"}
          </button>
        </div>
      </form>
    </RequisitionModal>
  );
}

function Chip({ cls, children }: { cls: string; children: React.ReactNode }) {
  return (
    <span className={`inline-block rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>{children}</span>
  );
}
