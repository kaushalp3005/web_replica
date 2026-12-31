// Exercises lib/jobCardProjectionWait. No test runner is configured in this
// project, so this runs directly on Node's native TypeScript stripping:
//
//     node src/lib/jobCardProjectionWait.test.ts
//
// The rule mirrors the server's waiting_refusal_for_card
// (server_replica app/modules/production/services/projection_orders.py):
// box and carton stickers wait on every card of the order; Open Batch and the
// SFG scan-in wait only on the Packing card (output FG).

import { projectionHold, waitBannerText } from "./jobCardProjectionWait.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const free = { stickers: false, packing: false, projectionId: null };

check("no projection_wait key (older server) holds nothing",
  projectionHold({ output_kind: "FG" }), free);
check("projection_wait null holds nothing",
  projectionHold({ projection_wait: null, output_kind: "FG" }), free);

check("a waiting producer card holds stickers only",
  projectionHold({ projection_wait: { projection_id: 76543210 }, output_kind: "SFG" }),
  { stickers: true, packing: false, projectionId: 76543210 });
check("a waiting WIP card holds stickers only",
  projectionHold({ projection_wait: { projection_id: 76543210 }, output_kind: "wip" }),
  { stickers: true, packing: false, projectionId: 76543210 });

check("a waiting Packing card holds stickers and packing",
  projectionHold({ projection_wait: { projection_id: 76543210 }, output_kind: "FG" }),
  { stickers: true, packing: true, projectionId: 76543210 });
check("output kind compares case-insensitively and trimmed",
  projectionHold({ projection_wait: { projection_id: 1 }, output_kind: " fg " }),
  { stickers: true, packing: true, projectionId: 1 });
check("a waiting card with no output kind holds stickers only",
  projectionHold({ projection_wait: { projection_id: 1 }, output_kind: null }),
  { stickers: true, packing: false, projectionId: 1 });

check("a wait without a usable id holds nothing",
  projectionHold({ projection_wait: { projection_id: null as unknown as number }, output_kind: "FG" }), free);

check("banner text names the projection",
  waitBannerText(76543210),
  "Waiting for an SO — projection 76543210. Stickers print after it is linked on SO Creation.");
check("on the Packing card it says packing waits too",
  waitBannerText(76543210, true),
  "Waiting for an SO — projection 76543210. Packing and stickers wait until it is linked on SO Creation.");

if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
console.log("all checks passed");
