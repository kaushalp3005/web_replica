// node src/lib/job-card-packing-name.test.ts
import { isPackingStage, packingDisplayName, sfgNamesOf } from "./job-card-packing-name.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const ARTICLE = "Healthy Choice Roasted Pumpkin Seeds 100 g";
const packing = {
  fg_sku_name: ARTICLE, output_kind: "FG", input_code: "SFG-PUMPKINSEE",
  bom_lines: [
    { material_sku_name: "Roasted Pumpkin Seeds  Bulk", item_type: "sfg" },
    { material_sku_name: "pm24-d mart healthy choice pumpkin pouch 100 gm", item_type: "PM" },
    { material_sku_name: "pumpkin seeds", item_type: "RM" },
  ],
};

check("FG card is a packing stage", isPackingStage("FG"), true);
check("no output kind counts as packing (single-card FG)", isPackingStage(null), true);
check("SFG / WIP makers are not", [isPackingStage("SFG"), isPackingStage("wip")], [false, false]);
check("SFG names: input code + SFG BOM lines, folded", [...sfgNamesOf(packing)].sort(),
  ["roasted pumpkin seeds bulk", "sfg-pumpkinsee"]);

const show = packingDisplayName(packing);
check("the chain's SFG code shows as the article", show("SFG-PUMPKINSEE"), ARTICLE);
check("any case / spacing of it too", show(" sfg-pumpkinsee "), ARTICLE);
check("the SFG BOM line's bulk name shows as the article", show("Roasted Pumpkin Seeds Bulk"), ARTICLE);
check("a PM box keeps its own name", show("pm24-d mart healthy choice pumpkin pouch 100 gm"), "pm24-d mart healthy choice pumpkin pouch 100 gm");
check("an RM box keeps its own name", show("pumpkin seeds"), "pumpkin seeds");
check("a box already named for the article stays", show(ARTICLE), ARTICLE);
check("null stays null", show(null), null);

const roasting = packingDisplayName({ ...packing, output_kind: "SFG", input_code: null });
check("a process (SFG-making) card keeps the SFG name", roasting("Roasted Pumpkin Seeds Bulk"), "Roasted Pumpkin Seeds Bulk");
const noArticle = packingDisplayName({ ...packing, fg_sku_name: "  " });
check("no article to show: names unchanged", noArticle("SFG-PUMPKINSEE"), "SFG-PUMPKINSEE");
const plain = packingDisplayName({ fg_sku_name: ARTICLE, output_kind: "FG" });
check("a packing card with no SFG input changes nothing", plain("SFG-PUMPKINSEE"), "SFG-PUMPKINSEE");

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("job-card-packing-name: all checks passed");
