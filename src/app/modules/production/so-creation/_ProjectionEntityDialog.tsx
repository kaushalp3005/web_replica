"use client";

// Create Process Order with projection cards selected: a projection has no
// entity, so the operator picks CFPL or CDPL for each one's process order
// here. The order's job cards, WIP and stock are booked under that company
// from the start, and Link SO later offers that company's SOs.

import { useEffect, useState } from "react";
import { fmtKg } from "@/lib/fulfillment";
import type { Entity, ProjectionRow } from "@/lib/projectionOrdersRules";

const ENTITIES: Entity[] = ["cfpl", "cdpl"];

export function ProjectionEntityDialog({
  rows, onDone,
}: {
  /** The projection cards to pick a company for. */
  rows: ProjectionRow[];
  /** A company per card id, or null when the operator cancels. */
  onDone: (picks: Map<number, Entity> | null) => void;
}) {
  const [picks, setPicks] = useState<Map<number, Entity>>(() => new Map());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onDone(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  const pick = (id: number, e: Entity) => setPicks((m) => new Map(m).set(id, e));
  const allPicked = rows.every((r) => picks.has(r.fulfillment_id));

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 px-3 py-6" onClick={() => onDone(null)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="projection-entity-title"
        onClick={(e) => e.stopPropagation()}
        className="mx-auto w-full bg-white rounded-lg shadow-xl border border-[var(--aws-border)]"
        style={{ maxWidth: "min(560px, calc(100vw - 24px))" }}
      >
        <header className="px-5 py-3 border-b border-[var(--aws-border)]">
          <h2 id="projection-entity-title" className="text-[15px] font-semibold text-[var(--text-primary)]">
            Which company makes {rows.length === 1 ? "this projection" : "these projections"}?
          </h2>
          <p className="text-[12px] text-[var(--text-muted)]">
            The process order and its job cards are booked under it, and Link SO will list that company&apos;s SOs.
          </p>
        </header>

        <ul className="px-5 py-3 space-y-2">
          {rows.map((r) => {
            const chosen = picks.get(r.fulfillment_id);
            return (
              <li key={r.fulfillment_id} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                    {r.fg_sku_name ?? "—"}
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] truncate">
                    Projection {r.projection_id} · {r.customer_name ?? "—"} · {fmtKg(Number(r.pending_qty_kg) || 0)} kg left
                  </div>
                </div>
                <div className="flex shrink-0 gap-1" role="group" aria-label={`Company for projection ${r.projection_id}`}>
                  {ENTITIES.map((e) => (
                    <button
                      key={e}
                      type="button"
                      aria-pressed={chosen === e}
                      onClick={() => pick(r.fulfillment_id, e)}
                      className={`h-8 px-3 text-[12px] rounded-[2px] font-semibold border ${
                        chosen === e
                          ? "bg-[var(--aws-navy)] border-[var(--aws-navy)] text-white"
                          : "bg-white border-[var(--aws-border-strong)] text-[var(--text-primary)] hover:border-[var(--aws-navy)]"
                      }`}
                    >
                      {e.toUpperCase()}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>

        <footer className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--aws-border)]">
          <button
            type="button"
            onClick={() => onDone(null)}
            className="h-8 px-3 text-[12px] rounded-[2px] border border-[var(--aws-border)] bg-white hover:bg-[#fafafa]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onDone(picks)}
            disabled={!allPicked}
            title={allPicked ? undefined : "Pick CFPL or CDPL for each projection"}
            className="h-8 px-3 text-[12px] rounded-[2px] font-semibold border bg-[var(--aws-orange)] border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Create process order
          </button>
        </footer>
      </div>
    </div>
  );
}
