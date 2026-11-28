// node "src/app/modules/production/so-creation/filterHelpers.test.ts"
import { linesForArticles, pinnedFirst } from "./filterHelpers.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const entries = [
  { line: { so_line_id: 1, sku_name: "Healthy Choice Chia Seeds 100 g" } },
  { line: { so_line_id: 2, sku_name: "Healthy Choice Roasted Pumpkin Seeds 100 g" } },
  { line: { so_line_id: 3, sku_name: "Healthy Choice Chia Seeds 200 g " } },
  { line: { so_line_id: 4, sku_name: null } },
];
const ids = (xs: { line: { so_line_id: number } }[]) => xs.map((e) => e.line.so_line_id);

check("no article filter keeps every line", ids(linesForArticles(entries, [])), [1, 2, 3, 4]);
check("one article keeps only its line", ids(linesForArticles(entries, ["Healthy Choice Chia Seeds 100 g"])), [1]);
check("several articles keep each of theirs, in line order",
  ids(linesForArticles(entries, ["Healthy Choice Chia Seeds 200 g", "Healthy Choice Chia Seeds 100 g"])), [1, 3]);
check("a 100 g pick does not pull in the 200 g line (exact match, not 'contains')",
  ids(linesForArticles(entries, ["Healthy Choice Chia Seeds"])), []);
check("surrounding spaces are ignored on both sides", ids(linesForArticles(entries, [" Healthy Choice Chia Seeds 200 g"])), [3]);

const opts = ["Apollo", "Avenue", "Jagdish", "Trent"];
check("nothing ticked: the list as it is", pinnedFirst(opts, []), opts);
check("ticked values first, in the list's order", pinnedFirst(opts, ["Trent", "Avenue"]), ["Avenue", "Trent", "Apollo", "Jagdish"]);
check("a ticked value the list no longer offers still shows, after the offered ones",
  pinnedFirst(opts, ["Gone", "Jagdish"]), ["Jagdish", "Gone", "Apollo", "Avenue", "Trent"]);
check("a value ticked twice shows once", pinnedFirst(opts, ["Gone", "Gone"]), ["Gone", ...opts]);
check("every value ticked: same order", pinnedFirst(opts, [...opts].reverse()), opts);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("filterHelpers: all checks passed");
