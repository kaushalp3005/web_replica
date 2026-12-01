// Material In receiving helpers: each section's order, and when a PO's last box
// came in.
//
// A PO stays in its Site / Pending section, tagged "Partially received", until
// the whole order is in; it then moves to Completed (decided server side from
// the PO's receiving status). Completed lists the PO whose last box came in most
// recently first; Site and Pending keep the toolbar's order (PO date, newest
// first, by default). A column sort the user picks applies to every section.

export type SectionKey = "site" | "pending" | "completed";

const DEFAULT_SORT = "po_date:desc";

export function sectionSort(section: SectionKey, sort: string | undefined): string {
  const chosen = sort || DEFAULT_SORT;
  if (section === "completed" && chosen === DEFAULT_SORT) return "last_received_at:desc";
  return chosen;
}

const DAY_MONTH = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

// "Last box 25 Nov" for a PO's last_received_at; null when no box is in yet.
export function lastBoxLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return `Last box ${DAY_MONTH.format(at)}`;
}
