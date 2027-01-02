// node src/app/modules/job-card/_accountingExportRun.test.ts
import { collectAccountingRows, type Get } from "./_accountingExportRun.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
async function rejects(name: string, p: Promise<unknown>, pattern: RegExp) {
  try { await p; failures++; console.error(`FAIL ${name}: did not throw`); }
  catch (e) { if (!pattern.test(String((e as Error).message))) { failures++; console.error(`FAIL ${name}: ${(e as Error).message}`); } }
}

// One job card's saved figures (the screenshot's: 1111 kg in, 1100 kg FG).
const detail = {
  bom_lines: [{ bom_line_id: 11, material_sku_name: "Sunflower Seeds Roasted", item_type: "RM", uom: "kg" }],
  consumption_lines: [{ bom_line_id: 11, material_sku_name: "Sunflower Seeds Roasted", actual_consumed_qty: 1111, batch_id: 1 }],
  balance_materials: [], byproducts: [], additives: [],
};
const batch = { batch_id: 1, status: "closed", input_qty_kg: 1111, fg_actual_kg: 1100, process_loss_kg: 11, is_balanced: true, balance_difference_qty: 0 };
const card = (id: number, withSummary = true) => ({
  job_card_id: id, job_card_number: `JC-${id}`, fg_sku_name: "Sunflower 200g",
  ...(withSummary ? { batch_summary: { total: 1 } } : {}),
});

type Calls = string[];
function fakeApi(opts: {
  list?: ReturnType<typeof card>[];
  search?: { results: ReturnType<typeof card>[]; capped?: boolean };
  bulk?: boolean;                       // false = an older backend (no accounting-data route)
  batchesOf?: (id: number) => object[];
  failBulk?: boolean;
}): { get: Get; calls: Calls } {
  const calls: Calls = [];
  const batchesOf = opts.batchesOf ?? (() => [batch]);
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const get: Get = async (path) => {
    calls.push(path);
    const u = new URL(path, "http://x");
    if (u.pathname.endsWith("/search")) {
      const s = opts.search ?? { results: [] };
      return ok({ results: s.results, total: s.results.length, capped: !!s.capped, hard_cap: Number(u.searchParams.get("limit") ?? 1000) });
    }
    if (u.pathname.endsWith("/accounting-data")) {
      if (opts.bulk === false) return { ok: false, status: 422, json: async () => ({}) };
      if (opts.failBulk) return { ok: false, status: 500, json: async () => ({}) };
      const ids = (u.searchParams.get("ids") ?? "").split(",").map(Number);
      return ok({ cards: ids.map((id) => ({ job_card_id: id, detail, batches: batchesOf(id) })), missing: [], forbidden: [] });
    }
    const one = u.pathname.match(/job-cards-v2\/(\d+)(\/batches)?$/);
    if (one) return ok(one[2] ? { batches: batchesOf(Number(one[1])) } : detail);
    // the paginated list
    const all = opts.list ?? [];
    const page = Number(u.searchParams.get("page")), size = Number(u.searchParams.get("page_size"));
    return ok({ results: all.slice((page - 1) * size, page * size), pagination: { total: all.length } });
  };
  return { get, calls };
}

const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => card(from + i));
const params = (q = "") => new URLSearchParams(q);

// ── The list: every page, not only the first 500 ──────────────────────────
{
  const api = fakeApi({ list: range(1203) });
  const r = await collectAccountingRows({ params: params("entity=cfpl"), get: api.get });
  check("1203 cards over three pages are all exported", r.exported, 1203);
  check("each card one row", r.rows.length, 1203);
  const pages = api.calls.filter((p) => !p.includes("accounting-data")).map((p) => new URL(p, "http://x").searchParams.get("page"));
  check("the list is read page by page", pages, ["1", "2", "3"]);
  check("the list keeps the list's filters", api.calls[0].includes("entity=cfpl") && api.calls[0].includes("page_size=500"), true);
  const bulk = api.calls.filter((p) => p.includes("accounting-data"));
  check("cards are read 50 per call", bulk.length, 25);
  check("the rows keep the list's order", [r.rows[0].jobCard, r.rows[1202].jobCard], ["JC-1", "JC-1203"]);
}

// A card that moved pages while the export read the list is counted once.
{
  const list = [...range(500), card(500), ...range(10, 501)];
  const r = await collectAccountingRows({ params: params(), get: fakeApi({ list }).get });
  check("a card seen on two pages is exported once", r.exported, 510);
}

// ── A search reads past the on-screen 1000 cap ────────────────────────────
{
  const api = fakeApi({ search: { results: range(1500).map((c) => card(c.job_card_id, false)) } });
  const r = await collectAccountingRows({ params: params("q=sunflower"), get: api.get });
  check("a search asks for up to 20000", new URL(api.calls[0], "http://x").searchParams.get("limit"), "20000");
  check("search rows (no batch summary) are still read and exported", r.exported, 1500);
}
await rejects("a search past 20000 says to narrow it",
  collectAccountingRows({ params: params("q=a"), get: fakeApi({ search: { results: range(3), capped: true } }).get }),
  /narrow/i);

// ── No batch, cancelled batch ─────────────────────────────────────────────
{
  const api = fakeApi({
    list: [card(1), { ...card(2), batch_summary: { total: 0 } }, card(3)],
    batchesOf: (id) => (id === 3 ? [{ ...batch, status: "cancelled" }] : [batch]),
  });
  const r = await collectAccountingRows({ params: params(), get: api.get });
  check("a card with no batch isn't read", api.calls.some((p) => /ids=[^&]*\b2\b/.test(decodeURIComponent(p))), false);
  check("no batch + only a cancelled batch are left out", [r.exported, r.noBatch], [1, 2]);
}

// ── An older backend without accounting-data: card by card ────────────────
{
  const api = fakeApi({ list: range(7), bulk: false });
  const r = await collectAccountingRows({ params: params(), get: api.get });
  check("falls back to reading card by card", r.exported, 7);
  check("detail + batches per card", api.calls.filter((p) => /job-cards-v2\/\d+(\/batches)?$/.test(p)).length, 14);
}

// ── A failed call names the cards it couldn't read ────────────────────────
{
  const r = await collectAccountingRows({ params: params(), get: fakeApi({ list: range(2), failBulk: true }).get });
  check("a failed chunk is reported, not exported", [r.exported, r.failed], [0, ["JC-1", "JC-2"]]);
}

// ── Progress ──────────────────────────────────────────────────────────────
{
  const seen: [number, number][] = [];
  await collectAccountingRows({ params: params(), get: fakeApi({ list: range(120) }).get, onProgress: (d, t) => seen.push([d, t]) });
  check("progress counts the cards read", seen.at(-1), [120, 120]);
  check("progress starts at zero", seen[0], [0, 120]);
}

// ── Too many ──────────────────────────────────────────────────────────────
await rejects("more than 20000 cards says to narrow the filters",
  collectAccountingRows({
    params: params(),
    get: async () => ({ ok: true, status: 200, json: async () => ({ results: range(500), pagination: { total: 20001 } }) }),
  }),
  /20001 job cards.*narrow/i);

if (failures) { console.error(`${failures} failing`); process.exit(1); }
console.log("accountingExportRun: all checks passed");
