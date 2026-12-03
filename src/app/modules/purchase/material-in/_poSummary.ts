// The numbers and labels of Material In's expanded-row summary (_PoSummaryCards).
// A figure nobody recorded is null (shown as a dash), never 0.

import type { PoLineOut, PoListItem, ReceiptLine, ReceivingDetails } from "@/lib/po";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function label(y: number, m: number, d: number): string {
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
}

// A plain day ("2026-12-01") as "01 Dec 2026", whatever the browser's time zone.
export function dayLabel(day: string | null | undefined): string {
  if (!day) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? label(Number(m[1]), Number(m[2]), Number(m[3])) : day;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// A timestamp as "24 Nov 2026 11:21" in India time.
export function dayTimeLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const hhmm = ist.toISOString().slice(11, 16);
  return `${label(ist.getUTCFullYear(), ist.getUTCMonth() + 1, ist.getUTCDate())} ${hhmm}`;
}

// Sum of what is recorded; null when nothing is.
function sum(values: (number | null | undefined)[], places: number): number | null {
  const known = values.filter((v): v is number => v != null);
  if (known.length === 0) return null;
  return Number(known.reduce((a, b) => a + b, 0).toFixed(places));
}

export function money(po: Partial<PoListItem>): {
  value: number | null; tax: number | null; charges: number | null; total: number | null;
} {
  const value = po.total_amount ?? null;
  return {
    value,
    tax: sum([po.sgst_amount, po.cgst_amount, po.igst_amount], 2),
    charges: sum([
      po.freight_transport_local, po.freight_transport_charges, po.loading_unloading_charges,
      po.apmc_tax, po.packing_charges, po.other_charges_non_gst, po.round_off,
    ], 2),
    total: po.gross_total ?? value,
  };
}

export function weights(
  lines: Pick<PoLineOut, "pack_count">[] | undefined,
  received: Pick<ReceiptLine, "received_boxes" | "received_weight" | "received_gross_weight">[] | undefined,
): { quantity: number | null; articles: number | null; boxes: number | null; net: number | null; gross: number | null } {
  const boxes = received ? received.reduce((n, l) => n + l.received_boxes, 0) : null;
  return {
    quantity: sum((lines ?? []).map((l) => l.pack_count), 3),
    articles: lines ? lines.length : null,
    boxes,
    net: boxes ? sum((received ?? []).map((l) => l.received_weight), 3) : null,
    gross: boxes ? sum((received ?? []).map((l) => l.received_gross_weight), 3) : null,
  };
}

// What the Stores team has filled in on the inward form, and what is still due.
export function receivingSteps(r: ReceivingDetails): { done: string[]; due: string[] } {
  const steps: [string, boolean][] = [
    ["Warehouse", !!r.warehouse],
    ["Inward Authority", !!r.inward_authority],
    ["Transport", !!r.vehicle_number && !!r.transporter_name],
    ["GRN", !!r.grn_number],
  ];
  return {
    done: steps.filter(([, ok]) => ok).map(([name]) => name),
    due: steps.filter(([, ok]) => !ok).map(([name]) => name),
  };
}

/** The received count shown against the PO count in Received vs PO Quantity:
 *  null (a dash) when no box has a Count typed in and the line is matched on
 *  weight, since the figure would only be the number of boxes. A line with no
 *  PO weight is matched on its boxes, so that number shows. */
export function receivedCount(
  l: Pick<ReceiptLine, "received_count" | "count_entered" | "ordered_weight">,
): number | null {
  return l.count_entered === false && l.ordered_weight != null ? null : l.received_count;
}
