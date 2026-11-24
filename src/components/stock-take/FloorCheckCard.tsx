"use client";

// Today's stock take for one floor, on the Adjust stock screen.
//
// A floor where stock moved today has entries, and that is its stock take. A
// floor where nothing moved has nothing to post, so it reports "checked, no
// movement" here and an inventory manager approves or rejects it (Daily floor
// checks page, or the WhatsApp notice). No stock figure changes.
//
// Only shown for a floor on the daily list (W202 and A185 floors). Re-reads when
// `refreshKey` changes, so a posting made on this screen moves the card to
// "entries posted" without a reload.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchFloorChecks,
  formatDayTime,
  reportFloorCheck,
  type FloorDayStatus,
} from "@/lib/stock-take";

const BOX = "bg-white border rounded-md p-4 mb-5 text-[13px]";
const BTN =
  "h-8 px-3 rounded-[2px] text-[13px] font-medium disabled:opacity-40";

export function FloorCheckCard({ warehouse, floor, refreshKey }: {
  warehouse: string;
  floor: string;
  refreshKey?: string | number;
}) {
  const [status, setStatus] = useState<FloorDayStatus | null>(null);
  const [installed, setInstalled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const reqId = useRef(0);
  const load = useCallback((signal?: AbortSignal) => {
    const id = ++reqId.current;
    fetchFloorChecks({ warehouse }, signal).then(
      (r) => {
        if (id !== reqId.current) return;
        const key = floor.trim().toUpperCase();
        setStatus(r.floors.find((f) => f.floor.trim().toUpperCase() === key) ?? null);
        setInstalled(r.checks_installed);
        setLoaded(true);
        setError(null);
      },
      (e: Error) => {
        if (id !== reqId.current || e.name === "AbortError") return;
        setError(e.message);
        setLoaded(true);
      },
    );
  }, [warehouse, floor]);

  useEffect(() => {
    const c = new AbortController();
    load(c.signal);
    return () => c.abort();
  }, [load, refreshKey]);

  async function onReport() {
    setBusy(true); setError(null); setFlash(null);
    try {
      await reportFloorCheck({ warehouse, floor, note: note.trim() || undefined });
      setConfirming(false); setNote("");
      setFlash("Reported. The inventory manager has been asked to approve it.");
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not report the check");
    } finally {
      setBusy(false);
    }
  }

  // Not a floor on the daily list (a cold store, say): say nothing.
  if (!loaded || (!status && !error)) return null;

  const label = status?.floor_label || floor;
  const check = status?.check ?? null;
  const tone =
    status?.state === "entries" || status?.state === "approved" ? "border-[#1d7324]"
      : status?.state === "rejected" ? "border-[#d13212]"
      : status?.state === "pending" ? "border-[var(--aws-orange)]"
      : "border-[var(--aws-border)]";

  const canReport = installed && (status?.state === "none" || status?.state === "rejected");

  return (
    <section className={`${BOX} ${tone}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Today&rsquo;s floor check &middot; {label}</h2>
          <p className="mt-1 text-[var(--text-secondary)]">
            {error ? (
              <span className="text-[#d13212]">{error}</span>
            ) : !installed ? (
              <>Daily floor checks are not set up on the server yet. Tell IT.</>
            ) : status?.state === "entries" ? (
              <span className="text-[#1d7324]">
                {status.entries_on_day} entr{status.entries_on_day === 1 ? "y" : "ies"} posted on this floor today, so it is
                stock-taken for today. No check is needed.
              </span>
            ) : status?.state === "approved" && check ? (
              <span className="text-[#1d7324]">
                No movement today &mdash; approved by {check.decided_by} at {formatDayTime(check.decided_at)}
                {check.decided_via === "whatsapp" ? " (WhatsApp)" : ""}. Reported by {check.checked_by} at{" "}
                {formatDayTime(check.checked_at)}.
              </span>
            ) : status?.state === "pending" && check ? (
              <>
                No movement reported by {check.checked_by} at {formatDayTime(check.checked_at)}. Waiting for the
                inventory manager to approve it.
              </>
            ) : status?.state === "rejected" && check ? (
              <span className="text-[#d13212]">
                Rejected by {check.decided_by} at {formatDayTime(check.decided_at)}
                {check.reject_reason ? `: ${check.reject_reason}` : ""}. Check the floor again; post any movement, or
                report again if nothing moved.
              </span>
            ) : (
              <>
                Nothing has been posted on this floor today
                {status?.last_entry_at ? ` (last entry ${formatDayTime(status.last_entry_at)} by ${status.last_entry_by})` : ""}.
                If you have checked the floor and no stock moved, report it for the inventory manager to approve.
              </>
            )}
          </p>
          {flash && <p className="mt-1 text-[#1d7324]">{flash}</p>}
        </div>
        {canReport && !confirming && (
          <button onClick={() => { setConfirming(true); setFlash(null); }}
                  className={`${BTN} bg-[var(--aws-orange)] text-white hover:bg-[var(--aws-orange-hover)] shrink-0`}>
            Checked &ndash; no movement today
          </button>
        )}
      </div>

      {canReport && confirming && (
        <div className="mt-3 border-t border-[var(--aws-border)] pt-3">
          <p className="text-[var(--text-primary)] mb-2">
            Confirm: you have checked <span className="font-medium">{label}</span> and no stock moved today.
          </p>
          <input
            className="h-9 w-full max-w-[520px] px-3 text-[14px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[#9a393e]"
            maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Note for the inventory manager (optional)" />
          <div className="mt-2 flex gap-2">
            <button onClick={onReport} disabled={busy}
                    className={`${BTN} bg-[var(--aws-orange)] text-white hover:bg-[var(--aws-orange-hover)]`}>
              {busy ? "Reporting…" : "Yes, report it"}
            </button>
            <button onClick={() => { setConfirming(false); setNote(""); }} disabled={busy}
                    className={`${BTN} border border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-orange)]`}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
