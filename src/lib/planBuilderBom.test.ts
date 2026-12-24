// node src/lib/planBuilderBom.test.ts
import { cardsToReloadBom } from "./planBuilderBom.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const cfg = new Map<number, { stepsLoaded?: boolean; stepsLoading?: boolean }>([
  [1, { stepsLoaded: true }],                     // BOM shown on the card: reload it
  [2, { stepsLoaded: false, stepsLoading: true }], // fetching now: already fresh
  [3, {}],                                         // never opened: loads fresh on first open
  [4, { stepsLoaded: true }],                      // loaded, but no longer selected
  [5, { stepsLoaded: true }],
]);

check("selected cards whose BOM is loaded", cardsToReloadBom(new Set([1, 2, 3, 5]), cfg), [1, 5]);
check("selected card with no config at all", cardsToReloadBom(new Set([9]), cfg), []);
check("nothing selected", cardsToReloadBom(new Set(), cfg), []);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("planBuilderBom: all checks passed");
