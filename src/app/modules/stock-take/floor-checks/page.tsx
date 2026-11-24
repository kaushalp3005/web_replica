"use client";

// Daily floor checks — every floor, one day.
//
// Management wants every floor stock-taken every day. A floor has been, that
// day, when either
//   • stock was posted there (entries), or
//   • it reported "checked, no movement" and an inventory manager approved it.
// This page shows each floor's day: last entry, entries that day, the check and
// its decision. Inventory managers (the `approve` action) approve or reject
// pending checks here; they can also do it from the WhatsApp notice.
// Floors report their check on the Adjust stock screen, for their own floor.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import { BackLink } from "@/components/BackLink";
import { useRequireAuth, useUserInitial, useHasPermission } from "@/lib/user";
import { istToday } from "@/app/modules/customer-returns/_dates";
import {
  decideFloorCheck,
  fetchFloorChecks,
  formatDate,
  formatDayTime,
  type FloorChecksResponse,
  type FloorDayState,
  type FloorDayStatus,
} from "@/lib/stock-take";

const FIELD =
  "h-9 w-full px-3 text-[14px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e]";
const LABEL = "block text-[12px] font-medium text-[var(--text-primary)] mb-1";
const CELL = "border border-[var(--aws-border)] px-3 py-2 text-left align-top";

const STATE: Record<FloorDayState, { label: string; cls: string }> = {
  entries:  { label: "Stock posted",            cls: "bg-[#e9f5ea] text-[#1d7324]" },
  approved: { label: "No movement · approved",  cls: "bg-[#e9f5ea] text-[#1d7324]" },
  pending:  { label: "Awaiting approval",       cls: "bg-[#fff4e5] text-[#a8500a]" },
  rejected: { label: "Rejected",                cls: "bg-[#fdecea] text-[#d13212]" },
  none:     { label: "Not done",                cls: "bg-[#f2f3f3] text-[var(--text-secondary)]" },
};
const ORDER: FloorDayState[] = ["entries", "approved", "pending", "rejected", "none"];

export default function FloorChecksPage() {
  const router = useRouter();
  const initial = useUserInitial();
  useRequireAuth(router.replace);
  const canView = useHasPermission("stock_take");
  // inventory_manager (migration 142). Not the stock_take role: whoever reports
  // a floor's check must not be the one who approves it.
  const canApprove = useHasPermission("stock_take", null, null, "approve");

  const today = istToday();
  const [day, setDay] = useState(today);
  const [warehouse, setWarehouse] = useState("");
  const [data, setData] = useState<FloorChecksResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  // The check whose reject reason is being typed, and the text.
  const [rejecting, setRejecting] = useState<number | null>(null);
  const [reason, setReason] = useState("");

  const reqId = useRef(0);
  const load = useCallback((signal?: AbortSignal) => {
    const id = ++reqId.current;
    fetchFloorChecks({ day: day || undefined }, signal).then(
      (d) => { if (id === reqId.current) { setData(d); setError(null); } },
      (e: Error) => {
        if (id !== reqId.current || e.name === "AbortError") return;
        setError(e.message); setData(null);
      },
    );
  }, [day]);

  useEffect(() => {
    if (!canView) return;
    const c = new AbortController();
    load(c.signal);
    return () => c.abort();
  }, [load, canView]);

  const warehouses = useMemo(() => {
    const seen = new Map<string, string>();
    for (const f of data?.floors ?? []) seen.set(f.warehouse, f.warehouse_label);
    return [...seen.entries()];
  }, [data]);

  const rows = useMemo(
    () => (data?.floors ?? []).filter((f) => !warehouse || f.warehouse === warehouse),
    [data, warehouse]);

  const counts = useMemo(() => {
    const c: Record<FloorDayState, number> = { entries: 0, approved: 0, pending: 0, rejected: 0, none: 0 };
    for (const f of rows) c[f.state] += 1;
    return c;
  }, [rows]);

  async function decide(f: FloorDayStatus, decision: "approve" | "reject") {
    if (!f.check) return;
    setBusy(f.check.check_id); setError(null); setFlash(null);
    try {
      const done = await decideFloorCheck(f.check.check_id, decision, decision === "reject" ? reason.trim() : undefined);
      setFlash(`${done.status === "approved" ? "Approved" : "Rejected"}: ${f.floor_label} (${f.warehouse_label}).`);
      setRejecting(null); setReason("");
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The decision could not be saved");
    } finally {
      setBusy(null);
    }
  }

  const isToday = data ? data.day === data.today : day === today;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--background)]">
      <header className="bg-[var(--aws-navy)] h-[45px] flex items-center px-6 gap-4">
        <BrandMark />
        <span className="text-[#d5dbdb] text-[13px] hidden sm:inline">Console</span>
        <nav className="text-[12px] text-[#d5dbdb] hidden md:flex items-center gap-2 ml-2">
          <button onClick={() => router.push("/modules")} className="hover:underline">Modules</button>
          <span>/</span>
          <button onClick={() => router.push("/modules/stock-take")} className="hover:underline">Stock Take</button>
          <span>/</span>
          <span className="text-white">Daily floor checks</span>
        </nav>
        <div className="flex-1" />
        <button onClick={() => router.push("/modules/profile")} aria-label="Open profile"
                className="w-8 h-8 rounded-full bg-[var(--aws-orange)] text-white text-[13px] font-bold flex items-center justify-center hover:bg-[var(--aws-orange-hover)]">
          {initial}
        </button>
      </header>

      <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6">
        <div className="mb-3"><BackLink parentHref="/modules/stock-take" label="stock take" /></div>

        <div className="mb-5">
          <h1 className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)]">Daily floor checks</h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            A floor is stock-taken for the day when stock was posted there, or when it reported
            &ldquo;checked, no movement&rdquo; and an inventory manager approved it. Floors report the check on
            the Adjust stock screen.
          </p>
        </div>

        {!canView && (
          <section className="bg-white border border-[var(--aws-border)] rounded-md p-6 mb-4 text-[13px] text-[var(--text-secondary)]">
            You don&rsquo;t have access to the Stock Take module. Ask an administrator for access.
          </section>
        )}
        {flash && <section className="bg-white border border-[#1d7324] rounded-md p-3 mb-4 text-[13px] text-[#1d7324]">{flash}</section>}
        {error && <section className="bg-white border border-[#d13212] rounded-md p-4 mb-4 text-[13px] text-[#d13212]">{error}</section>}
        {data && !data.checks_installed && (
          <section className="bg-white border border-[var(--aws-orange)] rounded-md p-3 mb-4 text-[13px]">
            Daily floor checks are not set up on the server yet (database migration 142), so only entries are shown.
          </section>
        )}

        {canView && (
          <section className="bg-white border border-[var(--aws-border)] rounded-md p-4 mb-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={LABEL} htmlFor="day">Day</label>
                <input id="day" type="date" className={FIELD} value={day} max={today}
                       onChange={(e) => { setDay(e.target.value || today); setData(null); setFlash(null); }} />
              </div>
              <div>
                <label className={LABEL} htmlFor="wh">Warehouse</label>
                <select id="wh" className={FIELD} value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
                  <option value="">All warehouses</option>
                  {warehouses.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-[12px]">
              {ORDER.map((s) => (
                <span key={s} className={`px-2 py-0.5 rounded-sm font-medium ${STATE[s].cls}`}>
                  {STATE[s].label}: {counts[s]}
                </span>
              ))}
            </div>
          </section>
        )}

        {canView && (
          <section className="bg-white border border-[var(--aws-border)] rounded-md overflow-x-auto">
            {!data && !error ? (
              <p className="p-4 text-[13px] text-[var(--text-secondary)]">Loading…</p>
            ) : rows.length === 0 ? (
              <p className="p-4 text-[13px] text-[var(--text-secondary)]">No floors to show.</p>
            ) : (
              <table className="w-full border-collapse text-[13px]">
                <thead className="bg-[#fafafa]">
                  <tr>
                    <th className={CELL}>Warehouse</th>
                    <th className={CELL}>Floor</th>
                    <th className={CELL}>Status {data ? `· ${formatDate(data.day)}` : ""}</th>
                    <th className={CELL}>Entries that day</th>
                    <th className={CELL}>Last entry</th>
                    <th className={CELL}>No-movement check</th>
                    <th className={CELL}>Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((f) => {
                    const c = f.check;
                    const pending = c?.status === "pending";
                    return (
                      <Fragment key={`${f.warehouse}|${f.floor}`}>
                        <tr>
                          <td className={CELL}>{f.warehouse_label}</td>
                          <td className={`${CELL} font-medium`}>{f.floor_label}</td>
                          <td className={CELL}>
                            <span className={`px-2 py-0.5 rounded-sm text-[12px] font-medium ${STATE[f.state].cls}`}>
                              {STATE[f.state].label}
                            </span>
                          </td>
                          <td className={CELL}>{f.entries_on_day || "-"}</td>
                          <td className={CELL}>
                            {f.last_entry_at ? <>{formatDayTime(f.last_entry_at)}<br />
                              <span className="text-[var(--text-secondary)]">{f.last_entry_by}</span></> : "-"}
                          </td>
                          <td className={CELL}>
                            {c ? (
                              <>
                                {c.checked_by}, {formatDayTime(c.checked_at)}
                                {c.submissions > 1 && <span className="text-[var(--text-secondary)]"> (report {c.submissions})</span>}
                                {c.note && <div className="text-[var(--text-secondary)]">&ldquo;{c.note}&rdquo;</div>}
                              </>
                            ) : "-"}
                          </td>
                          <td className={CELL}>
                            {c && c.status !== "pending" ? (
                              <>
                                {c.status === "approved" ? "Approved" : "Rejected"} by {c.decided_by}, {formatDayTime(c.decided_at)}
                                {c.decided_via === "whatsapp" && <span className="text-[var(--text-secondary)]"> (WhatsApp)</span>}
                                {c.reject_reason && <div className="text-[#d13212]">{c.reject_reason}</div>}
                              </>
                            ) : pending && canApprove ? (
                              <div className="flex flex-wrap gap-2">
                                <button onClick={() => decide(f, "approve")} disabled={busy === c!.check_id}
                                        className="h-8 px-3 rounded-[2px] bg-[#1d7324] text-white text-[13px] font-medium disabled:opacity-40">
                                  {busy === c!.check_id ? "…" : "Approve"}
                                </button>
                                <button onClick={() => { setRejecting(c!.check_id); setReason(""); }}
                                        disabled={busy === c!.check_id}
                                        className="h-8 px-3 rounded-[2px] border border-[#d13212] text-[#d13212] bg-white text-[13px] font-medium disabled:opacity-40">
                                  Reject
                                </button>
                              </div>
                            ) : pending ? (
                              <span className="text-[var(--text-secondary)]">Waiting for the inventory manager</span>
                            ) : "-"}
                          </td>
                        </tr>
                        {rejecting === c?.check_id && pending && (
                          <tr>
                            <td className={CELL} colSpan={7}>
                              <div className="flex flex-wrap items-center gap-2">
                                <span>Why is {f.floor_label} rejected?</span>
                                <input className={`${FIELD} max-w-[420px]`} maxLength={500} value={reason}
                                       onChange={(e) => setReason(e.target.value)}
                                       placeholder="e.g. recount the racks (optional)" />
                                <button onClick={() => decide(f, "reject")} disabled={busy === c!.check_id}
                                        className="h-8 px-3 rounded-[2px] bg-[#d13212] text-white text-[13px] font-medium disabled:opacity-40">
                                  Reject check
                                </button>
                                <button onClick={() => setRejecting(null)}
                                        className="h-8 px-3 rounded-[2px] border border-[var(--aws-border-strong)] bg-white text-[13px]">
                                  Cancel
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        )}
        {canView && data && isToday && (
          <p className="mt-3 text-[12px] text-[var(--text-muted)]">
            &ldquo;Not done&rdquo; floors have neither posted stock nor reported a check today.
          </p>
        )}
      </main>
    </div>
  );
}
