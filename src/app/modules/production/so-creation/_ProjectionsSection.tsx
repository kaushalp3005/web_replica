"use client";

// SO Creation › Projections: what customers are expected to buy, beside the SOs.
// Ticking a projection puts it in "Selected for process order" as a card of its
// own (projectionOrdersRules.toProjectionRow), so production can start before
// the SO arrives. Each projection opens to the process orders made against it;
// Link SO hands an order's kg to real SOs when they come in.

import { Fragment, useCallback, useEffect, useState } from "react";
import { friendlyApiError } from "@/lib/apiErrors";
import { fmtKg } from "@/lib/fulfillment";
import { GRID_HEAD_ROW, GRID_ROW, GRID_TABLE, GRID_TD, GRID_TH, GRID_WRAP } from "@/lib/gridTable";
import {
  ProjectionApiError, listProjectionOrders,
  type ProjectionOrder, type ProjectionWithOrders,
} from "@/lib/projectionOrders";
import { projectionRowId } from "@/lib/projectionOrdersRules";
import { formatInr } from "@/lib/projections-rules";
import { LinkSoDialog } from "./_LinkSoDialog";

const STEP = 0.0005;

export function ProjectionsSection({
  entity, selectedIds, onToggle, reloadKey, seesCost, onLinked,
}: {
  /** The page's entity filter: "" (All), "CFPL" or "CDPL". */
  entity: string;
  /** The plan builder's selected card ids (a projection's is -projection_id). */
  selectedIds: Set<number>;
  onToggle: (p: ProjectionWithOrders, checked: boolean) => void;
  /** Bumped by the page after a process order is created: reload. */
  reloadKey: number;
  seesCost: boolean;
  /** After a Link SO is saved (the SOs' pending kg changed). */
  onLinked: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [list, setList] = useState<ProjectionWithOrders[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [linkFor, setLinkFor] = useState<{ order: ProjectionOrder; article: string } | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    listProjectionOrders(ctl.signal)
      .then((l) => { setList(l); setError(null); })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setError(e instanceof ProjectionApiError ? e.message : friendlyApiError(e));
      });
    return () => ctl.abort();
  }, [reloadKey, reloads]);

  const toggleExpanded = useCallback((pid: number) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(pid)) n.delete(pid); else n.add(pid);
      return n;
    });
  }, []);

  const noEntity = !entity;
  const count = list?.length ?? 0;
  const cols = seesCost ? 9 : 8;

  return (
    <section className="mt-4 mb-3" aria-label="Projections">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-2 mb-2 text-left"
      >
        <span aria-hidden className="text-[11px] text-[var(--text-muted)]">{open ? "▾" : "▸"}</span>
        <span className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-secondary)]">Projections</span>
        <span className="text-[11px] text-[var(--text-muted)]">
          · {list ? `${count} with kg to order or to link` : "loading…"}
        </span>
        <span className="text-[11px] text-[var(--text-muted)] hidden md:inline">
          · tick one to make a process order before its SO comes in
        </span>
      </button>

      {!open ? null : error ? (
        <p className="text-[12px] text-[var(--aws-error)]">{error}</p>
      ) : !list ? null : count === 0 ? (
        <p className="text-[12px] text-[var(--text-muted)]">No projection has kg left to order or an order waiting for an SO.</p>
      ) : (
        <div className={`${GRID_WRAP} overflow-x-auto`}>
          <table className={GRID_TABLE}>
            <thead>
              <tr className={GRID_HEAD_ROW}>
                <th className={GRID_TH} aria-label="Select" />
                <th className={GRID_TH}>Projection</th>
                <th className={GRID_TH}>Customer</th>
                <th className={GRID_TH}>Article</th>
                <th className={GRID_TH}>Projection kg</th>
                <th className={GRID_TH}>Ordered kg</th>
                <th className={GRID_TH}>Remaining kg</th>
                {seesCost ? <th className={GRID_TH}>Value ₹</th> : null}
                <th className={GRID_TH}>Orders</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const nothingLeft = p.remaining_kg <= STEP;
                const checked = selectedIds.has(projectionRowId(p.projection_id));
                const isOpen = expanded.has(p.projection_id);
                const waiting = p.orders.filter((o) => o.unlinked_kg > STEP).length;
                return (
                  <Fragment key={p.projection_id}>
                    <tr className={GRID_ROW}>
                      <td className={GRID_TD}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!checked && (noEntity || nothingLeft)}
                          title={noEntity ? "Pick CFPL or CDPL first"
                            : nothingLeft ? "Nothing left to order on this projection" : "Make a process order against it"}
                          onChange={(e) => onToggle(p, e.target.checked)}
                          aria-label={`Select projection ${p.projection_id}`}
                        />
                      </td>
                      <td className={`${GRID_TD} font-semibold tabular-nums`}>{p.projection_id}</td>
                      <td className={`${GRID_TD} text-left`}>{p.customer_name}</td>
                      <td className={`${GRID_TD} text-left`}>{p.article_name}</td>
                      <td className={`${GRID_TD} tabular-nums`}>{fmtKg(p.quantity_kg)}</td>
                      <td className={`${GRID_TD} tabular-nums`}>{fmtKg(p.ordered_kg)}</td>
                      <td className={`${GRID_TD} tabular-nums font-semibold`}>{fmtKg(Math.max(0, p.remaining_kg))}</td>
                      {seesCost ? <td className={`${GRID_TD} tabular-nums`}>{formatInr(p.value_inr)}</td> : null}
                      <td className={GRID_TD}>
                        {p.orders.length === 0 ? (
                          <span className="text-[var(--text-muted)]">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(p.projection_id)}
                            aria-expanded={isOpen}
                            className="text-[12px] text-[var(--aws-link)] hover:underline"
                          >
                            {p.orders.length} order{p.orders.length === 1 ? "" : "s"}
                            {waiting ? ` · ${waiting} waiting for an SO` : ""} {isOpen ? "▴" : "▾"}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isOpen && p.orders.length > 0 ? (
                      <tr>
                        <td className={`${GRID_TD} bg-[#fafafa]`} colSpan={cols}>
                          <table className={GRID_TABLE}>
                            <thead>
                              <tr className={GRID_HEAD_ROW}>
                                <th className={GRID_TH}>Process order</th>
                                <th className={GRID_TH}>Status</th>
                                <th className={GRID_TH}>Entity</th>
                                <th className={GRID_TH}>kg</th>
                                <th className={GRID_TH}>Linked kg</th>
                                <th className={GRID_TH}>Unlinked kg</th>
                                <th className={GRID_TH}>SOs</th>
                                <th className={GRID_TH} aria-label="Link" />
                              </tr>
                            </thead>
                            <tbody>
                              {p.orders.map((o) => (
                                <tr key={o.plan_line_id} className="bg-white">
                                  <td className={`${GRID_TD} font-semibold tabular-nums`}>{o.plan_id}</td>
                                  <td className={GRID_TD}>{o.plan_status}</td>
                                  <td className={GRID_TD}>{(o.entity ?? "").toUpperCase() || "—"}</td>
                                  <td className={`${GRID_TD} tabular-nums`}>{fmtKg(o.planned_qty_kg)}</td>
                                  <td className={`${GRID_TD} tabular-nums`}>{fmtKg(o.linked_kg)}</td>
                                  <td className={`${GRID_TD} tabular-nums ${o.unlinked_kg > STEP ? "font-semibold text-[var(--aws-orange)]" : ""}`}>
                                    {fmtKg(o.unlinked_kg)}
                                  </td>
                                  <td className={`${GRID_TD} text-left`}>{o.so_numbers.length ? o.so_numbers.join(", ") : "—"}</td>
                                  <td className={GRID_TD}>
                                    {o.unlinked_kg > STEP && o.plan_status !== "cancelled" ? (
                                      <button
                                        type="button"
                                        onClick={() => setLinkFor({ order: o, article: p.article_name })}
                                        className="h-7 px-2.5 text-[12px] rounded-[2px] font-semibold border bg-[var(--aws-orange)] border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white"
                                      >
                                        Link SO
                                      </button>
                                    ) : null}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {linkFor ? (
        <LinkSoDialog
          order={linkFor.order}
          articleName={linkFor.article}
          onClose={() => setLinkFor(null)}
          onLinked={() => { setReloads((n) => n + 1); onLinked(); }}
        />
      ) : null}
    </section>
  );
}
