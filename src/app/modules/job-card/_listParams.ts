// The job card list's filters as a query string, shared by the list fetch and
// Export Excel so the workbook holds exactly the cards the list shows. No
// page / page_size: the list adds its page, the export asks for all of them.

export type ListFilters = {
  entity: string;
  factory: string;
  floor: string;
  statusFilter: string[];
  soNumber: string;
  dateFrom: string;
  dateTo: string;
  teamLeader: string;
  pendingSignoff: boolean;
  /** Free-text search; when set the list reads /search instead of the paginated list. */
  search: string;
};

export function listFilterParams(f: ListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (f.entity) params.set("entity", f.entity);
  if (f.factory) params.set("factory", f.factory);
  if (f.floor) params.set("floor", f.floor);
  if (f.statusFilter.length) params.set("status", f.statusFilter.join(","));
  if (f.soNumber) params.set("so_number", f.soNumber);
  if (f.dateFrom) params.set("date_from", f.dateFrom);
  if (f.dateTo) params.set("date_to", f.dateTo);
  // The team-leader box rides on the list endpoint's `customer` free-text
  // match, the same way the legacy frontend did.
  if (f.teamLeader) params.set("customer", f.teamLeader);
  // Pending sign-off only applies to the paginated list: /search doesn't
  // accept `pendency`, so it is dropped during a free-text search.
  if (f.pendingSignoff && !f.search) params.set("pendency", "pending_signoff");
  if (f.search) params.set("q", f.search);
  return params;
}
