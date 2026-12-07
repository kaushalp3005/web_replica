// node "src/app/modules/purchase/material-in/[transaction_no]/_labelText.test.ts"
import { labelDate, mfgExpLine } from "./_labelText.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

// Dates print like the label's own print date: dd/mm/yy.
check("a picked date prints dd/mm/yy", labelDate("2026-12-01"), "01/12/26");
check("a timestamp prints its day", labelDate("2027-06-30T00:00:00"), "30/06/27");
check("any other text prints as typed", labelDate("Dec 2026"), "Dec 2026");
check("a blank date prints a dash", labelDate("  "), "—");
check("no date prints a dash", labelDate(null), "—");

// The label's Mfg / Exp line.
check("both dates", mfgExpLine("2026-12-01", "2027-06-01"), "Mfg: 01/12/26 | Exp: 01/06/27");
check("only one date: the other is a dash", mfgExpLine("", "2027-06-01"), "Mfg: — | Exp: 01/06/27");
check("no dates: no line", mfgExpLine("", ""), null);
check("labels from other modules carry no dates: no line", mfgExpLine(undefined, undefined), null);

if (failures) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("label text: all checks passed");
