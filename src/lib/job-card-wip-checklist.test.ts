// node src/lib/job-card-wip-checklist.test.ts
// The Create-WIP checklist kept on the card (job_card_v2.wip_checklist,
// migration 150): {"<step job card id>": {by, at}} as JSON text or an object.
import { tickedFrom, tickNote } from "./job-card-wip-checklist.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const saved = { "41": { by: "Ravi", at: "2026-12-17T10:05:00+05:30" }, "42": { by: null, at: null } };
check("from an object", tickedFrom(saved), { 41: { by: "Ravi", at: "2026-12-17T10:05:00+05:30" }, 42: { by: null, at: null } });
check("from JSON text", tickedFrom(JSON.stringify(saved))[41], { by: "Ravi", at: "2026-12-17T10:05:00+05:30" });
check("nothing saved", tickedFrom(null), {});
check("before migration 150", tickedFrom(undefined), {});
check("bad text", tickedFrom("{oops"), {});
check("an array is not a checklist", tickedFrom([1, 2]), {});
check("non-numeric keys are dropped", tickedFrom({ abc: { by: "x" }, "7": true }), { 7: { by: null, at: null } });
check("note with name", tickNote({ by: "Ravi", at: null }), "ticked by Ravi");
check("no note without name", tickNote({ by: null, at: null }), "");

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("job-card-wip-checklist: all checks passed");
