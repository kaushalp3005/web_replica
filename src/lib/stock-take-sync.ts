// What a Material In box save posted to Stock Take, and the line the Save toast adds.
//
// PUT and POST /api/v1/purchase/{txn}/boxes (the two requests one Save makes) post the
// boxes they stored to Stock Take, one entry per item and place, and report it in the
// reply's `stock_take` (backend stock_take_sync.sync_after_save). The boxes are saved
// whatever Stock Take does; a Save that could not update it is retried by the next.
// Plain .ts with no imports, so node can run the test next to it:
//
//     node --no-warnings src/lib/stock-take-sync.test.ts

export interface StockTakePosting {
  operation: "ADDITION" | "SUBTRACTION";
  item_name: string;
  place: string; // "W202 · Store", "Savla D-39 · Savla", "F53"
  units: number; // boxes
  qty_kg: number;
  txn_code?: string | null;
}

export interface StockTakeSync {
  postings?: StockTakePosting[];
  skipped?: "not_set_up" | "no_warehouse" | "unknown_warehouse";
  warehouse?: string | null;
  error?: string;
}

const num = (n: number, digits: number) =>
  n.toLocaleString("en-IN", { maximumFractionDigits: digits });

/** The Stock Take line for a Save's replies, or null when there is nothing to say
 *  (nothing posted, migration not applied, or a backend that doesn't report it).
 *  `failed` when Stock Take was not updated. */
export function stockTakeNote(
  results: readonly (StockTakeSync | null | undefined)[],
): { text: string; failed: boolean } | null {
  // Per direction and place, in the order first seen: subtractions before additions,
  // as the server posts them.
  const sums = new Map<string, { sign: string; place: string; units: number; kg: number }>();
  for (const op of ["SUBTRACTION", "ADDITION"] as const) {
    for (const r of results) {
      for (const p of r?.postings ?? []) {
        if (p.operation !== op) continue;
        const key = `${op}|${p.place}`;
        const s = sums.get(key) ?? { sign: op === "ADDITION" ? "+" : "−", place: p.place, units: 0, kg: 0 };
        s.units += p.units;
        s.kg += p.qty_kg;
        sums.set(key, s);
      }
    }
  }
  const parts: string[] = [];
  if (sums.size) {
    const each = [...sums.values()].map(
      (s) => `${s.sign}${num(s.units, 0)} box${s.units === 1 ? "" : "es"}, ${num(Math.round(s.kg * 1000) / 1000, 3)} kg at ${s.place}`,
    );
    parts.push(`Stock Take: ${each.join("; ")}.`);
  }
  let failed = false;
  const error = results.find((r) => r?.error)?.error;
  const skipped = results.find((r) => r?.skipped && r.skipped !== "not_set_up");
  if (error) {
    failed = true;
    parts.push(`Stock Take was not updated: ${error}. Save again to retry.`);
  } else if (skipped?.skipped === "no_warehouse") {
    failed = true;
    parts.push("Stock Take was not updated: choose the warehouse first, then Save again.");
  } else if (skipped?.skipped === "unknown_warehouse") {
    failed = true;
    parts.push(`Stock Take was not updated: it has no location for warehouse "${skipped.warehouse ?? ""}".`);
  }
  return parts.length ? { text: parts.join(" "), failed } : null;
}
