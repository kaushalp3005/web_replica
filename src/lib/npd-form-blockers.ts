// What still stops an NPD form from being saved, in words.
//
// The NPD request form and the development job card form both keep their save buttons
// disabled until the form is complete. Neither said what "complete" meant, and several
// of the checks have no mark on the page (a recipe on every article, article names that
// differ, a business head inside a box headed "optional"), so a greyed-out button looked
// like a fault. These return the outstanding items in the order the form asks for them;
// an empty list is what enables the button, so the list and the button cannot disagree.
//
// Pure, so the rules run without a browser:
//
//     node src/lib/npd-form-blockers.test.ts

/** "1 and 3", "a name, pieces and a weight". */
function list(items: readonly (string | number)[]): string {
  if (items.length <= 1) return String(items[0] ?? "");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export interface ArticleCheck {
  name: string;
  /** Lines in the article's trial recipe. */
  lineCount: number;
  /** A picked base BOM's recipe is still being fetched. */
  seeding: boolean;
}

/** Each article on a development job card needs a name of its own and a recipe. */
export function articleBlockers(articles: readonly ArticleCheck[]): string[] {
  if (articles.length === 0) return ["Add at least one article."];
  const out: string[] = [];
  const several = articles.length > 1;
  articles.forEach((a, i) => {
    const name = a.name.trim();
    const label = name ? `Article ${i + 1} (${name})` : `Article ${i + 1}`;
    if (!name) out.push(`Article ${i + 1} needs a target product name.`);
    if (a.seeding) out.push(`${label}: the base BOM's recipe is still loading.`);
    else if (a.lineCount === 0) {
      // A request's target articles all arrive on the card; one that is not being
      // developed now has to be taken off, not left empty.
      out.push(`${label} has no trial recipe yet. Pick a base BOM or add an ingredient`
        + `${several ? ", or remove the article" : ""}.`);
    }
  });
  // Exact match after trimming: the same rule the server applies, since each article is
  // promoted into its own BOM under this name.
  const at = new Map<string, number[]>();
  articles.forEach((a, i) => {
    const name = a.name.trim();
    if (name) at.set(name, [...(at.get(name) ?? []), i + 1]);
  });
  for (const [name, numbers] of at) {
    if (numbers.length > 1) {
      out.push(`Articles ${list(numbers)} share the name "${name}". `
        + "Each article becomes its own BOM, so give each a different name.");
    }
  }
  return out;
}

export function devCardBlockers(f: {
  title: string;
  articles: readonly ArticleCheck[];
  /** From billingError(): null when the Return & payment box is consistent. */
  billingError: string | null;
}): string[] {
  const out: string[] = [];
  if (!f.title.trim()) out.push("Give the card a title.");
  out.push(...articleBlockers(f.articles));
  if (f.billingError) out.push(`Return & payment: ${f.billingError}`);
  return out;
}

export interface TargetCheck {
  name: string;
  pcs: string;
  weightPerPiece: string;
}

export function npdRequestBlockers(f: {
  warehouse: string;
  targets: readonly TargetCheck[];
  /** The chosen business head's name; "" when none is chosen. */
  businessHead: string;
  /** How many business heads the picker offers; null while the list is loading. */
  businessHeadsListed: number | null;
  company: string;
  customer: string;
  /** From dispatchDateError(). */
  dateError: string | null;
  billingError: string | null;
}): string[] {
  const out: string[] = [];
  if (!f.warehouse) out.push("Pick a warehouse.");
  if (f.targets.length === 0) out.push("Add a target article.");
  f.targets.forEach((t, i) => {
    const missing: string[] = [];
    if (!t.name.trim()) missing.push("a name");
    if (!(Number(t.pcs) > 0)) missing.push("pieces (more than 0)");
    if (!(Number(t.weightPerPiece) > 0)) missing.push("a weight per piece (more than 0)");
    if (missing.length > 0) {
      const label = f.targets.length > 1 ? `Target article ${i + 1}` : "The target article";
      out.push(`${label} needs ${list(missing)}.`);
    }
  });
  if (!f.businessHead.trim()) {
    // An empty picker cannot be answered, so say that instead of "choose one".
    out.push(f.businessHeadsListed === 0
      ? "No business heads could be listed, so one can't be chosen. Reload the page; "
        + "if the list is still empty, ask an admin."
      : "Choose a business head.");
  }
  if (!f.company.trim()) out.push("Enter the company name.");
  if (!f.customer.trim()) out.push("Enter the customer name.");
  if (f.dateError) out.push(`${f.dateError}.`);
  if (f.billingError) out.push(`Return & payment: ${f.billingError}`);
  return out;
}
