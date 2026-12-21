"use client";

// Delivery Challan + Gate Pass print page for one outward. Loads the outward
// (GET /api/v1/outward/{id}), adds its boxes up into challan lines and renders
// the printable OutwardChallan, then opens the print dialog once. The slim bar
// above the document (Back, Print) shows on screen only.
//
// The customer and the site the goods leave from are asked for by Print DC on
// the outward's own page and saved there. An outward opened here without them
// is not printed: a challan with a blank TO must not leave the gate.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useRequireAuth } from "@/lib/user";
import { getOutward, type OutwardDetail } from "@/lib/outward";
import { dcLines } from "@/lib/outward-rules";
import { OutwardChallan } from "./_OutwardChallan";

const BAR_BTN =
  "h-8 px-3 rounded-[2px] text-[13px] font-semibold border border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-navy)] text-[var(--text-primary)]";

/** The day an outward was opened, as the challan prints it: 21 Dec 2026. */
function challanDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function OutwardDcPage() {
  const router = useRouter();
  const allowed = useRequireAuth(router.replace);
  const params = useParams<{ id: string }>();
  const outwardId = Number(params?.id);
  const validId = Number.isInteger(outwardId) && outwardId > 0;

  const [outward, setOutward] = useState<OutwardDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!validId) { setLoading(false); return; }
    setLoading(true);
    try {
      setOutward(await getOutward(outwardId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Outward not found");
      setOutward(null);
    } finally {
      setLoading(false);
    }
  }, [outwardId, validId]);

  useEffect(() => {
    if (!allowed) return;
    queueMicrotask(() => { void load(); });
  }, [allowed, load]);

  const lines = useMemo(() => dcLines(outward?.boxes ?? []), [outward]);
  const customerName = outward?.customer_name?.trim() ?? "";
  const customerAddress = outward?.customer_address?.trim() ?? "";
  const fromSite = outward?.from_site?.trim() ?? "";
  const printable = outward !== null && customerName !== "" && customerAddress !== "" && fromSite !== "" && lines.length > 0;

  // Print once, after the layout and logo settle.
  useEffect(() => {
    if (!printable) return;
    const t = window.setTimeout(() => window.print(), 500);
    return () => window.clearTimeout(t);
  }, [printable]);

  const back = () => router.push(validId ? `/modules/outward/${outwardId}` : "/modules/outward");

  // No `if (!allowed) return null` gate: useRequireAuth is true on the server
  // but false on the client's first render, so gating the render on it causes a
  // hydration mismatch (the transfer DC page has the same note). The guards
  // below protect the body; the effect is gated on `allowed`.
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-[13px] text-[var(--text-secondary)]">Loading DC…</div>;
  }
  if (error || !outward || !printable) {
    const why = error
      ? `Error: ${error}`
      : !outward ? "This is not an outward number."
      : lines.length === 0 ? "This outward has no boxes yet, so there is nothing to print."
      : "The customer's name and address have not been entered for this outward. Open the outward and use Print DC.";
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-4 text-center">
        <p className={`text-[13px] ${error ? "text-rose-600" : "text-[var(--text-secondary)]"}`}>{why}</p>
        <button type="button" className={BAR_BTN} onClick={back}>Back to outward</button>
      </div>
    );
  }

  return (
    <>
      <div className="dc-screen-only flex items-center justify-between gap-2 px-4 py-2 bg-white border-b border-[var(--aws-border)]">
        <button type="button" className={BAR_BTN} onClick={back}>← Back to outward</button>
        <button type="button" className={BAR_BTN} onClick={() => window.print()}>Print</button>
      </div>
      <OutwardChallan
        outwardId={outward.outward_id}
        invoiceNumber={outward.invoice_number}
        date={challanDate(outward.created_at)}
        fromSite={fromSite}
        customerName={customerName}
        customerAddress={customerAddress}
        vehicleNumber={outward.vehicle_number}
        transporterName={outward.transporter_name ?? ""}
        driverName={outward.driver_name ?? ""}
        driverPhone={outward.driver_phone ?? ""}
        lrNumber={outward.lr_number ?? ""}
        preparedBy={outward.created_by}
        lines={lines}
      />
    </>
  );
}
