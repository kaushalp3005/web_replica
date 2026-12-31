// Exercises lib/npd-form-blockers. No test runner is configured in this project, so this
// runs directly on Node's native TypeScript stripping:
//
//     node src/lib/npd-form-blockers.test.ts

import {
  articleBlockers, devCardBlockers, npdRequestBlockers, type ArticleCheck,
} from "./npd-form-blockers.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

const art = (over: Partial<ArticleCheck> = {}): ArticleCheck =>
  ({ name: "Almond Bar", lineCount: 3, seeding: false, ...over });

// ── articles ──
check("a named article with a recipe is fine", articleBlockers([art()]), []);
check("no articles", articleBlockers([]), ["Add at least one article."]);
check("the untouched first article",
  articleBlockers([art({ name: "", lineCount: 0 })]),
  ["Article 1 needs a target product name.",
   "Article 1 has no trial recipe yet. Pick a base BOM or add an ingredient."]);
check("everything typed in but no recipe: the case with no mark on the page",
  articleBlockers([art({ lineCount: 0 })]),
  ["Article 1 (Almond Bar) has no trial recipe yet. Pick a base BOM or add an ingredient."]);
check("a request's second target left empty can be removed instead",
  articleBlockers([art(), art({ name: "Date Bar", lineCount: 0 })]),
  ["Article 2 (Date Bar) has no trial recipe yet. Pick a base BOM or add an ingredient, or remove the article."]);
check("a base BOM still loading is not called an empty recipe",
  articleBlockers([art({ lineCount: 0, seeding: true })]),
  ["Article 1 (Almond Bar): the base BOM's recipe is still loading."]);
check("two articles with one name",
  articleBlockers([art(), art({ name: " Almond Bar " })]),
  ["Articles 1 and 2 share the name \"Almond Bar\". Each article becomes its own BOM, so give each a different name."]);
check("names that differ only by case are different, as on the server",
  articleBlockers([art(), art({ name: "almond bar" })]), []);
check("two unnamed articles are reported once each, not as a clash",
  articleBlockers([art({ name: "" }), art({ name: "  " })]),
  ["Article 1 needs a target product name.", "Article 2 needs a target product name."]);
check("three of a kind",
  articleBlockers([art(), art(), art({ name: "Date Bar" }), art()]).at(-1),
  "Articles 1, 2 and 4 share the name \"Almond Bar\". Each article becomes its own BOM, so give each a different name.");

// ── the development job card ──
check("a complete card", devCardBlockers({ title: "Feb trials", articles: [art()], billingError: null }), []);
check("a new, empty card lists what to do, in page order",
  devCardBlockers({ title: " ", articles: [art({ name: "", lineCount: 0 })], billingError: null }),
  ["Give the card a title.", "Article 1 needs a target product name.",
   "Article 1 has no trial recipe yet. Pick a base BOM or add an ingredient."]);
check("paid with no amount is named by its box",
  devCardBlockers({ title: "Feb trials", articles: [art()],
    billingError: "Amount is required and must be greater than 0 when Paid." }),
  ["Return & payment: Amount is required and must be greater than 0 when Paid."]);

// ── the NPD request ──
const request = {
  warehouse: "W202",
  targets: [{ name: "Almond Bar", pcs: "25", weightPerPiece: "0.5" }],
  businessHead: "R. Shah",
  businessHeadsListed: 4,
  company: "Acme Foods",
  customer: "BigBasket",
  dateError: null,
  billingError: null,
};
check("a complete request", npdRequestBlockers(request), []);
check("no business head chosen: the field under the box headed optional",
  npdRequestBlockers({ ...request, businessHead: "" }), ["Choose a business head."]);
check("the list is still loading: ask for a choice, do not call it empty",
  npdRequestBlockers({ ...request, businessHead: "", businessHeadsListed: null }), ["Choose a business head."]);
check("an empty list cannot be chosen from",
  npdRequestBlockers({ ...request, businessHead: "", businessHeadsListed: 0 }),
  ["No business heads could be listed, so one can't be chosen. Reload the page; if the list is still empty, ask an admin."]);
check("a target with a name only",
  npdRequestBlockers({ ...request, targets: [{ name: "Almond Bar", pcs: "", weightPerPiece: "0" }] }),
  ["The target article needs pieces (more than 0) and a weight per piece (more than 0)."]);
check("the second of two targets is named by its number",
  npdRequestBlockers({ ...request, targets: [request.targets[0], { name: "", pcs: "10", weightPerPiece: "1" }] }),
  ["Target article 2 needs a name."]);
check("an untouched request, in page order",
  npdRequestBlockers({ warehouse: "", targets: [{ name: "", pcs: "", weightPerPiece: "" }], businessHead: "",
    businessHeadsListed: 4, company: "", customer: " ", dateError: null, billingError: null }),
  ["Pick a warehouse.",
   "The target article needs a name, pieces (more than 0) and a weight per piece (more than 0).",
   "Choose a business head.", "Enter the company name.", "Enter the customer name."]);
check("a past dispatch date and a billing clash",
  npdRequestBlockers({ ...request, dateError: "Expected dispatch date can't be before today",
    billingError: "Pick only one of Returnable / Non-returnable." }),
  ["Expected dispatch date can't be before today.",
   "Return & payment: Pick only one of Returnable / Non-returnable."]);

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("npd-form-blockers: all checks passed");
