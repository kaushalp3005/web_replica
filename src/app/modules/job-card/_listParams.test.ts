// node src/app/modules/job-card/_listParams.test.ts
import { listFilterParams, type ListFilters } from "./_listParams.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const none: ListFilters = {
  entity: "", factory: "", floor: "", statusFilter: [], soNumber: "", dateFrom: "", dateTo: "",
  teamLeader: "", pendingSignoff: false, search: "",
};
const q = (f: Partial<ListFilters>) => listFilterParams({ ...none, ...f }).toString();

check("no filter, no query", q({}), "");
check("every list filter, in the list's order",
  q({
    entity: "cfpl", factory: "W-202", floor: "Second Floor", statusFilter: ["in_progress", "completed"],
    soNumber: "SO123", dateFrom: "2026-12-01", dateTo: "2026-12-31", teamLeader: "Ravi", pendingSignoff: true,
  }),
  "entity=cfpl&factory=W-202&floor=Second+Floor&status=in_progress%2Ccompleted&so_number=SO123"
  + "&date_from=2026-12-01&date_to=2026-12-31&customer=Ravi&pendency=pending_signoff");
check("a search adds q and drops pending sign-off (the search endpoint has no pendency)",
  q({ entity: "cdpl", pendingSignoff: true, search: "almond" }), "entity=cdpl&q=almond");
check("no page or page_size: the caller adds those",
  [...listFilterParams({ ...none, entity: "cfpl" }).keys()], ["entity"]);

if (failures) { console.error(`${failures} failing`); process.exit(1); }
console.log("listParams: all checks passed");
