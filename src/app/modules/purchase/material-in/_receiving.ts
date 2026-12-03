// Material In receiving helpers: each section's order, and when a PO's last box
// came in.
//
// A PO stays in its Site / Pending section, tagged "Partially received", until
// the whole order is in; it then moves to Completed (decided server side from
// the PO's receiving status). While no sort is picked, Completed lists the PO
// whose last box came in most recently first, and Site and Pending go by PO
// date, newest first. A column sort the user picks applies to every section.

export type SectionKey = "site" | "pending" | "completed";

export function sectionSort(section: SectionKey, sort: string | undefined): string {
  return sort || (section === "completed" ? "last_received_at:desc" : "po_date:desc");
}

// The sort a click on column `col` in this section picks: the other direction of
// the order the section already has, else the column's first (newest / A to Z).
export function nextSort(section: SectionKey, sort: string | undefined, col: string): string {
  const [active, dir] = sectionSort(section, sort).split(":");
  if (active === col) return `${col}:${dir === "asc" ? "desc" : "asc"}`;
  return `${col}:${col === "po_date" ? "desc" : "asc"}`;
}

const DAY_MONTH = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

// "Last box 25 Nov" for a PO's last_received_at; null when no box is in yet.
export function lastBoxLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return `Last box ${DAY_MONTH.format(at)}`;
}
