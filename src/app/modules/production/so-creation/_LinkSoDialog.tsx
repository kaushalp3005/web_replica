"use client";

// Link SO: hand a projection order's unlinked kg to real SOs of the same
// article. The SOs are ticked in the order they should be filled; "Takes" is
// the live preview (previewLink, the server's split_link arithmetic) and the
// server decides when Link is pressed. Once an SO is linked the order's job
// cards may print stickers and its Packing card may start.

import { useEffect, useMemo, useState } from "react";
import { friendlyApiError } from "@/lib/apiErrors";
import { fmtDeadline, fmtKg, fmtUnits } from "@/lib/fulfillment";
import { GRID_HEAD_ROW, GRID_TABLE, GRID_TD, GRID_TH, GRID_WRAP } from "@/lib/gridTable";
import {
  ProjectionApiError, fetchSoCandidates, linkSo,
  type LinkSoResult, type ProjectionOrder, type SoCandidates,
} from "@/lib/projectionOrders";
import { previewLink } from "@/lib/projectionOrdersRules";

function errorText(e: unknown): string {
  return e instanceof ProjectionApiError ? e.message : friendlyApiError(e);
}

export function LinkSoDialog({
  order, articleName, onClose, onLinked,
}: {
  order: ProjectionOrder;
  articleName: string;
  onClose: () => void;
  /** Called once the link is saved, so the page can reload what changed. */
  onLinked: (result: LinkSoResult) => void;
}) {
  const [data, setData] = useState<SoCandidates | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // In the order ticked: the first ticked SO is filled first.
  const [ticked, setTicked] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [result, setResult] = useState<LinkSoResult | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    fetchSoCandidates(order.plan_line_id, ctl.signal)
      .then(setData)
      .catch((e) => { if (!ctl.signal.aborted) setLoadError(errorText(e)); });
    return () => ctl.abort();
  }, [order.plan_line_id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const preview = useMemo(() => {
    if (!data) return null;
    const byId = new Map(data.rows.map((r) => [r.so_fulfillment_id, r]));
    return previewLink(data.unlinked_kg, data.unlinked_units,
      ticked.map((id) => byId.get(id)).filter((r) => r != null));
  }, [data, ticked]);
  const takes = useMemo(
    () => new Map((preview?.parts ?? []).map((p) => [p.so_fulfillment_id, p])),
    [preview],
  );
  const empty = useMemo(() => new Set(preview?.emptyIds ?? []), [preview]);

  function toggle(id: number) {
    setSaveError(null);
    setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  }

  async function onLink() {
    if (!preview || preview.parts.length === 0) return;
    setSaving(true);
    setSaveError(null);
    try {
      const r = await linkSo(order.plan_line_id, ticked);
      setResult(r);
      onLinked(r);
    } catch (e) {
      setSaveError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const canLink = !!preview && preview.parts.length > 0 && !saving && !result;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 px-3 py-6" onClick={() => { if (!saving) onClose(); }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-so-title"
        onClick={(e) => e.stopPropagation()}
        className="mx-auto w-full bg-white rounded-lg shadow-xl border border-[var(--aws-border)]"
        style={{ maxWidth: "min(960px, calc(100vw - 24px))" }}
      >
        <header className="flex items-start justify-between gap-3 px-5 py-3 border-b border-[var(--aws-border)]">
          <div className="min-w-0">
            <h2 id="link-so-title" className="text-[15px] font-semibold text-[var(--text-primary)]">
              Link SO — process order {order.plan_id}
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] truncate">
              {articleName} · projection {order.projection_id} ·{" "}
              {data ? `${fmtKg(result ? result.unlinked_kg : data.unlinked_kg)} kg waiting for an SO` : "loading…"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="h-7 px-2.5 text-[12px] rounded-[2px] border border-[var(--aws-border)] bg-white hover:bg-[#fafafa] disabled:opacity-50"
          >
            Close
          </button>
        </header>

        <div className="px-5 py-3">
          {loadError ? (
            <p className="text-[12px] text-[var(--aws-error)]">{loadError}</p>
          ) : !data ? (
            <p className="text-[12px] text-[var(--text-muted)]">Loading the SOs…</p>
          ) : data.rows.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)]">
              No open SO of {data.article ?? "this article"} in {(data.entity ?? "").toUpperCase()} has kg pending. Upload
              or Sync the SO first, then link it here.
            </p>
          ) : (
            <>
              <p className="mb-2 text-[12px] text-[var(--text-secondary)]">
                Tick the SOs in the order they should be filled. {data.projection_customer
                  ? `${data.projection_customer}'s SOs are listed first.` : ""}
              </p>
              <div className={`${GRID_WRAP} overflow-x-auto`}>
                <table className={GRID_TABLE}>
                  <thead>
                    <tr className={GRID_HEAD_ROW}>
                      <th className={GRID_TH} aria-label="Link" />
                      <th className={GRID_TH}>SO</th>
                      <th className={GRID_TH}>Customer</th>
                      <th className={GRID_TH}>Delivery</th>
                      <th className={GRID_TH}>Pending kg</th>
                      <th className={GRID_TH}>Pending pcs</th>
                      <th className={GRID_TH}>Takes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => {
                      const on = ticked.includes(r.so_fulfillment_id);
                      const part = takes.get(r.so_fulfillment_id);
                      return (
                        <tr key={r.so_fulfillment_id} className={on ? "bg-[#fff8f0]" : undefined}>
                          <td className={GRID_TD}>
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={saving || !!result}
                              onChange={() => toggle(r.so_fulfillment_id)}
                              aria-label={`Link ${r.so_number ?? "SO"}`}
                            />
                          </td>
                          <td className={`${GRID_TD} font-semibold`}>{r.so_number ?? "—"}</td>
                          <td className={`${GRID_TD} text-left`}>{r.customer_name ?? "—"}</td>
                          <td className={GRID_TD}>{r.delivery_deadline ? fmtDeadline(r.delivery_deadline) : "—"}</td>
                          <td className={`${GRID_TD} tabular-nums`}>{fmtKg(r.pending_qty_kg)}</td>
                          <td className={`${GRID_TD} tabular-nums`}>{fmtUnits(r.pending_qty_units)}</td>
                          <td className={`${GRID_TD} tabular-nums`}>
                            {part ? `${fmtKg(part.qty_kg)} kg · ${fmtUnits(part.qty_units)} pcs`
                              : on && empty.has(r.so_fulfillment_id) ? (
                                <span className="text-[var(--aws-error)]">nothing left for this one</span>
                              ) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {result ? (
            <p className="mt-3 text-[12px] text-[var(--text-success)]">
              Linked to {result.linked.map((l) => `${l.so_number ?? l.so_fulfillment_id} (${fmtKg(l.qty_kg)} kg)`).join(", ")}.{" "}
              {result.unlinked_kg > 0.0005
                ? `${fmtKg(result.unlinked_kg)} kg is still waiting for an SO.`
                : "Nothing is left waiting: stickers can print on its job cards now."}
            </p>
          ) : null}
          {saveError ? <p className="mt-3 text-[12px] text-[var(--aws-error)]">{saveError}</p> : null}
        </div>

        <footer className="flex items-center justify-between gap-3 px-5 py-3 border-t border-[var(--aws-border)]">
          <span className="text-[12px] text-[var(--text-muted)]">
            {preview && !result
              ? `${fmtKg(preview.parts.reduce((s, p) => s + p.qty_kg, 0))} kg to link · ${fmtKg(preview.unlinkedKgAfter)} kg left waiting`
              : ""}
          </span>
          {result ? (
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 text-[12px] rounded-[2px] font-semibold border border-[var(--aws-border)] bg-white hover:bg-[#fafafa]"
            >
              Done
            </button>
          ) : (
            <button
              type="button"
              onClick={onLink}
              disabled={!canLink}
              className="h-8 px-3 text-[12px] rounded-[2px] font-semibold border bg-[var(--aws-orange)] border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? "Linking…" : "Link"}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
