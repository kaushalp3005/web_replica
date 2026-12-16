// Material In receiving helpers: each section's order, and when a PO's last box
// came in.
//
// A PO stays in its Site / Pending section, tagged "Partially received", until
// the whole order is in; it then moves to Completed (decided server side from
// the PO's receiving status). While no sort is picked, Completed lists the PO
// whose last box came in most recently first, and Site and Pending go by PO
// date, newest first. A column sort the user picks applies to every section; a
// date sort goes by each section's own date column: Completed shows the inward
// date (when the PO's first box was entered), the others the PO date.

export type SectionKey = "site" | "pending" | "completed";

const DATE_COLUMNS = ["po_date", "first_received_at"];

/** The section's date column (and its sort key). */
export function dateColumn(section: SectionKey): string {
  return section === "completed" ? "first_received_at" : "po_date";
}

export function sectionSort(section: SectionKey, sort: string | undefined): string {
  if (!sort) return section === "completed" ? "last_received_at:desc" : "po_date:desc";
  const [col, dir] = sort.split(":");
  return DATE_COLUMNS.includes(col) ? `${dateColumn(section)}:${dir}` : sort;
}

// The sort a click on column `col` in this section picks: the other direction of
// the order the section already has, else the column's first (newest / A to Z).
export function nextSort(section: SectionKey, sort: string | undefined, col: string): string {
  const [active, dir] = sectionSort(section, sort).split(":");
  if (active === col) return `${col}:${dir === "asc" ? "desc" : "asc"}`;
  return `${col}:${DATE_COLUMNS.includes(col) ? "desc" : "asc"}`;
}

const DAY_MONTH = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

// "Last box 25 Nov" for a PO's last_received_at; null when no box is in yet.
export function lastBoxLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return `Last box ${DAY_MONTH.format(at)}`;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "27 Nov 2026", the day of a PO's first box (first_received_at) in India time;
// null when no box is in yet.
export function inwardDayLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return `${String(ist.getUTCDate()).padStart(2, "0")} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}`;
}

export type ReceivingPill = { text: string; bg: string; color: string; border: string };

// The PO's receiving status (po_header.status) as a pill. Set on every box change
// (backend services/receipt_match.py): fully received once every article's received
// quantity matches the order; extra = more net weight than ordered. "NO PO" is an
// IMS entry no ERP PO carries, copied onto a PO of its own (scratch/ims_boxes_to_erp.py
// --no-po): goods already in, listed under Completed. Pending / none: no pill.
const RECEIVING_PILLS: Record<string, ReceivingPill> = {
  "fully received": { text: "Fully received", bg: "#eaf6ed", color: "var(--text-success)", border: "#b6dbb1" },
  "extra received": { text: "Extra received", bg: "#fbe7d6", color: "#9a5b00", border: "#f0cfa0" },
  "partially received": { text: "Partially received", bg: "#eaf0fb", color: "#2c5fa8", border: "#c3d4f0" },
  "no po": { text: "No PO", bg: "#f3eefb", color: "#6b4fa0", border: "#d8cbef" },
};

export function receivingPill(status: string | null | undefined): ReceivingPill | null {
  return RECEIVING_PILLS[(status ?? "").toLowerCase()] ?? null;
}
