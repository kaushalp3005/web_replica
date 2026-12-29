// Stock Take — typed client for the read-only latest-stock view.
//
// The rows come from `new_stock_entries` — the canonical copy of the
// `stocktake_entries` that the separate Stock Take app (Stock_Take/backend_st)
// writes into the same RDS warehouse_db that server_replica reads. This console
// is a reader: there is no create/update path here, and counting stays in that app.
//
// WHY THAT MATTERS TO THIS FILE: floor names arrive canonicalised. The floor app
// records free text, so the same floor reached the browser as "1 ST FLOOR ",
// "1ST FLOOR" and "FIRST FLOOR"; here it is the single "First Floor" that
// FLOORS_BY_WAREHOUSE (admin-api.ts) declares. Filter values are still compared
// case- and whitespace-insensitively server-side, so a stale value keeps working.
//
// Every call goes through apiFetch so it picks up the bearer token and the
// silent-refresh retry.

import { apiFetch, readApiErrorMessage } from "./auth";

const BASE = "/api/v1/stock-take";

export interface StockTakeItem {
  item_name: string;
  item_type: string | null;
  item_category: string | null;
  item_subcategory: string | null;
  /** "Fresh Stock" or "Off Grade/Rejection" — never summed together. */
  stock_type: string;
  /** NETTED: counted at the last count, plus adjustments posted since. */
  total_quantity: number;
  total_weight: number;
  /** The counted half on its own, so the derived figure is never the only one shown. */
  counted_weight: number;
  net_adjustment_kg: number;
  net_adjustment_units: number;
  /** How many raw count rows folded into this item. 0 = adjusted but never counted. */
  entry_count: number;
  /**
   * The day THIS article was last physically counted (YYYY-MM-DD), or null if it
   * has only ever been adjusted. Rows on one page come from many different days,
   * so a weight is not interpretable without it.
   */
  last_counted_date: string | null;
  /** Age of that count in days, measured against the day being viewed. */
  days_since_count: number | null;
  transaction_count: number;
  warehouse_count: number;
  floor_count: number;
  /** Sign-off for the whole line — every entries row behind this figure.
   *  BOOL_AND server-side: one unverified row means the figure is not signed. */
  verified: boolean;
  verified_by: string | null;
  verified_at: string | null;
}

export interface StockTakeTotals {
  items: number;
  entries: number;
  transactions: number;
  total_quantity: number;
  total_weight: number;
  counted_weight: number;
  net_adjustment_kg: number;
  /**
   * The span of count dates this page represents, and how much of it is old.
   * A single total that mixes a count from today with one from eight months ago
   * looks equally authoritative either way, so the span travels with it.
   */
  oldest_counted_date: string | null;
  newest_counted_date: string | null;
  /** Articles whose last count is more than 30 days old. */
  stale_items: number;
  /** Articles that have only ever been adjusted, never counted. */
  never_counted_items: number;
  /** Off Grade/Rejection, broken out of the same aggregate. It is a separate
   *  LINE per article, not a property of one, so it is already inside
   *  total_weight — this says how much of the figure is rejection stock. */
  off_grade_weight: number;
  off_grade_items: number;
  /** Stock on hand: a line below zero counts as nil instead of cancelling
   *  stock on other lines (total_weight is the signed net). Optional so the
   *  page still reads an older backend; fall back to total_weight. */
  on_hand_weight?: number;
  off_grade_on_hand_weight?: number;
  /** Lines below zero — posting errors, e.g. issued twice — and their kg (≤ 0). */
  below_zero_weight?: number;
  below_zero_items?: number;
}

export interface LatestStockResponse {
  /** YYYY-MM-DD, or null when no row matches the filters. */
  as_of_date: string | null;
  items: StockTakeItem[];
  totals: StockTakeTotals;
  pagination: { page: number; page_size: number; total: number; total_pages: number };
  sort: { sort_by: string; sort_order: string };
  filters: Record<string, unknown>;
}

export interface StockTakeFilterOptions {
  /** Scoped to the caller's profile — allowed_warehouses, or every warehouse
   *  holding stock when the profile does not restrict. */
  warehouses: string[];
  /** Every floor across `warehouses`, for when no warehouse is selected. */
  floors: string[];
  item_types: string[];
  stock_types: string[];
  /** Floors per warehouse, so Floor can narrow once a Warehouse is picked.
   *  Built from floors stock is RECORDED at, not the declared floor profile the
   *  Adjust form uses: a floor nobody declared can still hold counted stock, and
   *  a filter that cannot name it would make that stock unreachable. */
  floors_by_warehouse?: Record<string, string[]>;
  /** What people call a warehouse, by code: D39 -> "Savla D-39". Codes with no
   *  name are absent; show the code. */
  warehouse_labels?: Record<string, string>;
  /** Which of `warehouses` are the third-party cold stores (Savla, Rishi, ...). */
  cold_warehouses?: string[];
  /** What Stock Take shows for a floor whose stored name stays as it is:
   *  "Dmart Packing Area" -> "Packing Area" (backend stock_take/floors.py
   *  FLOOR_DISPLAY). Display only — filters and posts keep the stored name. */
  floor_labels?: Record<string, string>;
}

/** "Savla D-39" for D39; the code itself when the server sent no name for it. */
export function warehouseLabel(code: string, labels?: Record<string, string>): string {
  return labels?.[code] ?? code;
}

/** "Packing Area" for "Dmart Packing Area"; any other floor as given. Matches
 *  ignoring case and outer spaces, the way the server compares floors. */
export function floorLabel(floor: string | null | undefined, labels?: Record<string, string>): string {
  const name = String(floor ?? "").trim();
  if (!labels || !name) return name;
  const key = name.toUpperCase();
  for (const [stored, shown] of Object.entries(labels)) {
    if (stored.trim().toUpperCase() === key) return shown;
  }
  return name;
}

export interface LatestStockQuery {
  warehouse?: string[];
  floorName?: string[];
  itemType?: string[];
  category?: string[];
  subcategory?: string[];
  stockType?: string[];
  enteredBy?: string;
  search?: string;
  /** Only lines carrying at least one adjustment. Counted on the ledger half
   *  of the merge, so a line adjusted +10 then −10 still qualifies — it was
   *  adjusted twice, and netting to zero is exactly what a reviewer looks for. */
  adjustedOnly?: boolean;
  verified?: boolean;
  includeDrafts?: boolean;
  /** Latest count on or before this day, YYYY-MM-DD. */
  asOf?: string;
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

/** Multi-value params are repeated (`?warehouse=A&warehouse=B`), which is what
 *  FastAPI's `list[str]` Query binding expects — a comma-joined single value
 *  would arrive as one string containing a comma. */
function buildParams(q: LatestStockQuery): string {
  const p = new URLSearchParams();
  const lists: [keyof LatestStockQuery, string][] = [
    ["warehouse", "warehouse"],
    ["floorName", "floorName"],
    ["itemType", "itemType"],
    ["category", "category"],
    ["subcategory", "subcategory"],
    ["stockType", "stockType"],
  ];
  for (const [key, name] of lists) {
    const v = q[key] as string[] | undefined;
    if (v?.length) v.forEach((one) => p.append(name, one));
  }
  if (q.enteredBy) p.set("enteredBy", q.enteredBy);
  if (q.search) p.set("search", q.search);
  if (q.adjustedOnly) p.set("adjustedOnly", "true");
  if (q.verified !== undefined) p.set("verified", String(q.verified));
  if (q.includeDrafts) p.set("includeDrafts", "true");
  if (q.asOf) p.set("asOf", q.asOf);
  if (q.page) p.set("page", String(q.page));
  if (q.pageSize) p.set("pageSize", String(q.pageSize));
  if (q.sortBy) p.set("sortBy", q.sortBy);
  if (q.sortOrder) p.set("sortOrder", q.sortOrder);
  return p.toString();
}

export async function fetchLatestStock(
  q: LatestStockQuery = {},
  signal?: AbortSignal,
): Promise<LatestStockResponse> {
  const qs = buildParams(q);
  const res = await apiFetch(`${BASE}/latest-stock${qs ? `?${qs}` : ""}`, { signal });
  if (!res.ok) {
    // Surface the API's own message (e.g. an invalid asOf) rather than a bare
    // "HTTP 400" — readApiErrorMessage unwraps the house error envelope.
    throw new Error(await readApiErrorMessage(res, `Stock take HTTP ${res.status}`));
  }
  return (await res.json()) as LatestStockResponse;
}

export async function fetchStockTakeFilterOptions(
  signal?: AbortSignal,
): Promise<StockTakeFilterOptions> {
  const res = await apiFetch(`${BASE}/filter-options`, { signal });
  if (!res.ok) {
    throw new Error(await readApiErrorMessage(res, `Stock take filters HTTP ${res.status}`));
  }
  return (await res.json()) as StockTakeFilterOptions;
}

/** en-IN grouping, matching the rest of the console's quantity columns. */
export function formatNumber(n: number, dp = 2): string {
  return n.toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/** "2026-09-02" -> "02 Sep 2026". Parsed as parts, never `new Date(str)`, which
 *  would treat the value as UTC midnight and render the previous day west of
 *  Greenwich. */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
}

// ── Stock adjustment ledger (stocktake_transactions) ───────────────────────
// Append-only: a posted row is final and the table blocks UPDATE/DELETE at the
// database level, so there is deliberately no update or delete client here.
// Corrections are new rows carrying reverses_txn_id.

const TXN_BASE = "/api/v1/stock-take";

export type StockOperation = "ADDITION" | "SUBTRACTION";

/** What the signed-in user may post against, and why not when they may not. */
export interface StockTakeScope {
  warehouses: string[];
  floors: string[];
  /** Floors per warehouse, so the form can narrow the list once a warehouse is
   *  chosen. The server builds this from the ERP profile (FLOORS_BY_WAREHOUSE),
   *  falling back to the data only for warehouses that declare no floors. */
  floors_by_warehouse?: Record<string, string[]>;
  /** D39 -> "Savla D-39", as on the Stock Take page. */
  warehouse_labels?: Record<string, string>;
  /** "Dmart Packing Area" -> "Packing Area"; see StockTakeFilterOptions.floor_labels. */
  floor_labels?: Record<string, string>;
  can_post: boolean;
  blocked_reason: "no_stock_data" | "no_floor_access" | "no_warehouse_access" | null;
  warehouses_unrestricted?: boolean;
  floors_unrestricted?: boolean;
}

export interface StockBalance {
  /** Baseline count date for this article at this place; null = never counted. */
  as_of_date: string | null;
  counted_kg: number;
  net_adjustment_kg: number;
  available_kg: number;
  uncounted: boolean;
}

export interface StockTransaction {
  /** Internal key. The FK target of reverses_txn_id — never displayed. */
  txn_id: number;
  /** 8-digit reference shown to operators: YYMMDD + a per-day sequence, e.g. "26090401". */
  txn_code: string;
  item_name: string;
  sku_id: number | null;
  is_new_article: boolean;
  material_type: string;
  item_category: string;
  item_subcategory: string;
  stock_type: string;
  units: number | null;
  qty_kg: number | null;
  operation: StockOperation;
  reason: string;
  warehouse: string;
  location: string;
  reverses_txn_id: number | null;
  /** The target's txn_code, resolved server-side so the UI shows one id format. */
  reverses_txn_code: string | null;
  is_reversal: boolean;
  created_by: string;
  created_at: string;
  /** The Asia/Kolkata calendar day this posting belongs to, YYYY-MM-DD.
   *  created_at is an absolute instant whose ISO form is UTC, so slicing a day
   *  off it would put anything after 18:30 IST on the previous day. */
  business_day?: string;
  /** Sign-off on THIS posting, stored on the ledger row itself since
   *  110_stocktake_txn_verification.sql. The ledger is still append-only — the
   *  posting's own facts are frozen — but these three columns are exempt,
   *  because whether someone has checked a posting is not part of the posting.
   *  Kept in step with the line: the adjustment row in new_stock_entries is
   *  verified exactly when every posting behind it is. */
  verified?: boolean;
  verified_by?: string | null;
  verified_at?: string | null;
}

export interface VerifyAdjustmentsInput {
  /** Specific adjustment rows. Omit to sign off a whole day. */
  entryIds?: number[];
  /** IST day, YYYY-MM-DD. Defaults to today. */
  day?: string;
  warehouse?: string;
  floorName?: string;
  /** Narrow to one article, so a reviewer can sign off a single line. */
  itemName?: string;
  stockType?: string;
  /** false withdraws the sign-off, clearing the name and time with it. */
  verified?: boolean;
}

export interface VerifyAdjustmentsResult {
  verified_count: number;
  verified?: boolean;
  /** How many individual postings the line's sign-off dragged with it (rule 2). */
  transactions_cascaded?: number;
  verified_by: string | null;
  rows: {
    entry_id: number;
    item_name: string;
    warehouse: string;
    floor_name: string;
    total_weight: number;
    verified_by: string;
    verified_at: string;
  }[];
}

export interface VerifyTransactionsResult {
  /** Postings whose state actually moved. Re-ticking a signed one returns 0. */
  changed: number;
  /** Lines the reconciliation moved as a consequence (rule 1). */
  entries_reconciled: number;
  verified: boolean;
  transactions: {
    txn_id: number;
    txn_code: string;
    verified: boolean;
    verified_by: string | null;
    verified_at: string | null;
  }[];
}

/** Sign off (or withdraw) individual postings by txn_id.
 *
 *  THE TWO HALVES ARE ONE INVARIANT. A line in new_stock_entries is verified
 *  exactly when every posting behind it — same article, place, stock type and
 *  IST day — is verified. So signing the last unsigned posting here signs the
 *  line off by itself, and un-ticking any one of them takes the line's signature
 *  back off. `entries_reconciled` says how many lines moved as a result, which
 *  is the caller's cue to re-read rather than patch local state.
 *
 *  Requires the `verify` action, the same gate verifyAdjustments uses. */
export async function verifyTransactions(
  txnIds: number[],
  verified = true,
  signal?: AbortSignal,
): Promise<VerifyTransactionsResult> {
  const res = await apiFetch(`${TXN_BASE}/transactions/verify`, {
    method: "POST",
    body: JSON.stringify({ txnIds, verified }),
    signal,
  });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Verify HTTP ${res.status}`));
  return (await res.json()) as VerifyTransactionsResult;
}

/** Sign off console stock adjustments. Requires the `verify` action, which the
 *  stock_take role deliberately does not hold — posting and approving are
 *  separate jobs. Re-running touches only rows that are still unverified, so a
 *  second click cannot rewrite who signed a figure off. */
export async function verifyAdjustments(
  input: VerifyAdjustmentsInput = {},
  signal?: AbortSignal,
): Promise<VerifyAdjustmentsResult> {
  const res = await apiFetch(`${TXN_BASE}/adjustments/verify`, {
    method: "POST",
    body: JSON.stringify(input),
    signal,
  });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Verify HTTP ${res.status}`));
  return (await res.json()) as VerifyAdjustmentsResult;
}

export interface CreateTransactionInput {
  item_name: string;
  sku_id?: number | null;
  is_new_article?: boolean;
  material_type: string;
  item_category: string;
  item_subcategory: string;
  stock_type?: string;
  units: number;
  qty_kg: number;
  operation: StockOperation;
  reason: string;
  /** Only to CHOOSE among granted values; the server validates against the token. */
  warehouse?: string;
  location?: string;
  reverses_txn_id?: number | null;
}

export interface CreateTransactionResult {
  transaction: StockTransaction;
  balance_before: StockBalance;
  balance_after_kg: number;
  /** Advisory: a subtraction beyond the available balance still posts. */
  overdrawn: boolean;
}

export async function fetchStockTakeScope(signal?: AbortSignal): Promise<StockTakeScope> {
  const res = await apiFetch(`${TXN_BASE}/scope`, { signal });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Scope HTTP ${res.status}`));
  return (await res.json()) as StockTakeScope;
}

export async function fetchStockBalance(
  q: { itemName: string; stockType?: string; warehouse?: string; location?: string },
  signal?: AbortSignal,
): Promise<StockBalance> {
  const p = new URLSearchParams({ itemName: q.itemName });
  if (q.stockType) p.set("stockType", q.stockType);
  if (q.warehouse) p.set("warehouse", q.warehouse);
  if (q.location) p.set("location", q.location);
  const res = await apiFetch(`${TXN_BASE}/balance?${p}`, { signal });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Balance HTTP ${res.status}`));
  return (await res.json()) as StockBalance;
}

/** One article on one warehouse + floor, as GET /floor-stock returns it. Same
 *  rule as the Stock Take screen: the latest count THERE, plus adjustments posted
 *  there since. Fresh Stock and Off Grade/Rejection are separate rows. */
export interface FloorStockItem {
  item_name: string;
  item_type: string | null;
  item_category: string | null;
  item_subcategory: string | null;
  stock_type: string;
  /** The floor app's pack weight, kg per unit (0.05, 1.0; 0 = not recorded) — NOT a unit
   *  name. The quantity is a count of those units (pieces for packaging). */
  unit_uom: number | null;
  counted_quantity: number;
  counted_weight: number;
  net_adjustment_kg: number;
  net_adjustment_units: number;
  available_quantity: number;
  available_kg: number;
  /** Last physical count at this place (YYYY-MM-DD); null = adjusted here, never counted here. */
  last_counted_date: string | null;
  entry_count: number;
  txn_count: number;
}

export interface FloorStockResponse {
  /** Unhyphenated, as the entries table stores it (W202). */
  warehouse: string;
  floor: string;
  /** Largest available first. */
  items: FloorStockItem[];
}

/** Everything recorded on one warehouse + floor — the job card's material tab. */
export async function fetchFloorStock(
  q: { warehouse: string; floor: string },
  signal?: AbortSignal,
): Promise<FloorStockResponse> {
  const p = new URLSearchParams({ warehouse: q.warehouse, floorName: q.floor });
  const res = await apiFetch(`${BASE}/floor-stock?${p}`, { signal });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Floor stock HTTP ${res.status}`));
  return (await res.json()) as FloorStockResponse;
}

export async function createStockTransaction(
  input: CreateTransactionInput,
  signal?: AbortSignal,
): Promise<CreateTransactionResult> {
  const res = await apiFetch(`${TXN_BASE}/transactions`, {
    method: "POST",
    body: JSON.stringify(input),
    signal,
  });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Transaction HTTP ${res.status}`));
  return (await res.json()) as CreateTransactionResult;
}

export async function listStockTransactions(
  q: { warehouse?: string; location?: string; itemName?: string; stockType?: StockTypeName;
       dateTo?: string; page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<{ transactions: StockTransaction[]; pagination: { page: number; page_size: number; total: number; total_pages: number } }> {
  const p = new URLSearchParams();
  if (q.warehouse) p.set("warehouse", q.warehouse);
  if (q.location) p.set("location", q.location);
  if (q.itemName) p.set("itemName", q.itemName);
  if (q.stockType) p.set("stockType", q.stockType);
  if (q.dateTo) p.set("dateTo", q.dateTo);
  if (q.page) p.set("page", String(q.page));
  if (q.pageSize) p.set("pageSize", String(q.pageSize));
  const qs = p.toString();
  const res = await apiFetch(`${TXN_BASE}/transactions${qs ? `?${qs}` : ""}`, { signal });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Ledger HTTP ${res.status}`));
  return await res.json();
}

// ── Ledger view + export ───────────────────────────────────────────────────
// Both use the SAME filter shape, because the server builds both from one
// WHERE clause — an export that filtered differently from the screen it was
// launched from would hand someone a spreadsheet that disagrees with it.

/** The two values chk_nse_stock_type admits. Half of an article's identity. */
export type StockTypeName = "Fresh Stock" | "Off Grade/Rejection";

export interface LedgerFilters {
  warehouse?: string;
  location?: string;
  /** EXACT article name — identity, not a search. The adjust screen's row
   *  breakdown sends this and must get back one article's postings and no
   *  neighbour's: nine article pairs in this ledger have one name contained in
   *  another, so "ZAHIDI DATES" loosened to a substring also matches
   *  PL ZAHIDI DATES 500G and ZAHIDI DATES 1KG. */
  itemName?: string;
  /** Substring of the article name, case-insensitive — what a search box sends. */
  itemSearch?: string;
  stockType?: StockTypeName;
  operation?: StockOperation;
  /** Exact day, YYYY-MM-DD. Overrides the range server-side. */
  date?: string;
  dateFrom?: string;
  dateTo?: string;
}

function ledgerParams(f: LedgerFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.warehouse) p.set("warehouse", f.warehouse);
  if (f.location) p.set("location", f.location);
  if (f.itemName) p.set("itemName", f.itemName);
  if (f.itemSearch) p.set("itemSearch", f.itemSearch);
  if (f.stockType) p.set("stockType", f.stockType);
  if (f.operation) p.set("operation", f.operation);
  if (f.date) p.set("date", f.date);
  else {
    if (f.dateFrom) p.set("dateFrom", f.dateFrom);
    if (f.dateTo) p.set("dateTo", f.dateTo);
  }
  return p;
}

export interface LedgerPage {
  transactions: StockTransaction[];
  pagination: { page: number; page_size: number; total: number; total_pages: number };
  filters: Record<string, unknown>;
}

/** One page of the ledger. The server defaults to 200 per page. */
export async function fetchLedger(
  f: LedgerFilters & { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<LedgerPage> {
  const p = ledgerParams(f);
  if (f.page) p.set("page", String(f.page));
  if (f.pageSize) p.set("pageSize", String(f.pageSize));
  const res = await apiFetch(`${TXN_BASE}/transactions?${p}`, { signal });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Ledger HTTP ${res.status}`));
  return (await res.json()) as LedgerPage;
}

/** Download every matching row as .xlsx — no paging is sent or accepted.
 *
 *  The blob is fetched through apiFetch (rather than pointing the browser at the
 *  URL) because the endpoint needs the bearer token, which a plain navigation
 *  would not carry. */
export async function downloadLedgerExcel(f: LedgerFilters = {}): Promise<number> {
  const res = await apiFetch(`${TXN_BASE}/transactions/export?${ledgerParams(f)}`);
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Export HTTP ${res.status}`));
  const rows = Number(res.headers.get("X-Total-Rows") ?? 0);
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? "stock-transactions.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked on the next tick: revoking synchronously can cancel the download in
  // some browsers before it has read the blob.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return rows;
}


// ── Floor count export ─────────────────────────────────────────────────────
// The raw counting rows behind the aggregate on the Stock Take landing page:
// one row per weighing, not one per article. Same filter shape as
// fetchLatestStock so the file matches the screen it was launched from, plus a
// date range, because a raw-row sheet is read by period.

/** Filters for the count-row export. A superset of the floor app's five. */
export interface EntriesExportFilters {
  warehouse?: string[];
  floorName?: string[];
  itemType?: string[];
  category?: string[];
  subcategory?: string[];
  stockType?: string[];
  enteredBy?: string;
  search?: string;
  verified?: boolean;
  /** IST calendar day, YYYY-MM-DD, inclusive. */
  dateFrom?: string;
  dateTo?: string;
}

/** What the download actually contained, for the confirmation message. */
export interface EntriesExportResult {
  /** Submitted count rows written to the sheet. */
  rows: number;
  /** Draft rows the export deliberately left out. */
  drafts: number;
  filename: string;
}

function entriesParams(f: EntriesExportFilters): URLSearchParams {
  const p = new URLSearchParams();
  const lists: [keyof EntriesExportFilters, string][] = [
    ["warehouse", "warehouse"],
    ["floorName", "floorName"],
    ["itemType", "itemType"],
    ["category", "category"],
    ["subcategory", "subcategory"],
    ["stockType", "stockType"],
  ];
  for (const [key, name] of lists) {
    const v = f[key] as string[] | undefined;
    if (v?.length) v.forEach((one) => p.append(name, one));
  }
  if (f.enteredBy) p.set("enteredBy", f.enteredBy);
  if (f.search) p.set("search", f.search);
  if (f.verified !== undefined) p.set("verified", String(f.verified));
  if (f.dateFrom) p.set("dateFrom", f.dateFrom);
  if (f.dateTo) p.set("dateTo", f.dateTo);
  return p;
}

/** Download every matching count row as .xlsx. Drafts are never included.
 *
 *  Like the ledger export this is unpaginated and fetched through apiFetch
 *  rather than by pointing the browser at the URL, because the endpoint needs
 *  the bearer token a plain navigation would not carry.
 *
 *  X-Total-Rows / X-Draft-Rows / Content-Disposition are only readable because
 *  they are in the API's CORS expose_headers — an unlisted header comes back as
 *  null with no error, which is why the counts below have fallbacks. */
export async function downloadEntriesExcel(
  f: EntriesExportFilters = {},
): Promise<EntriesExportResult> {
  const qs = entriesParams(f).toString();
  const res = await apiFetch(`${TXN_BASE}/entries/export${qs ? `?${qs}` : ""}`);
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Export HTTP ${res.status}`));
  const rows = Number(res.headers.get("X-Total-Rows") ?? 0);
  const drafts = Number(res.headers.get("X-Draft-Rows") ?? 0);
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? "StockTakeEntries.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { rows, drafts, filename };
}

// ── Current stock export ───────────────────────────────────────────────────
// The landing page's figures kept apart per warehouse and floor, for every
// warehouse the caller may see (the cold stores included): a Summary sheet with
// a total per warehouse and floor, and every item under it. Same filters as the
// page, so the file matches the screen it was downloaded from.

export interface StockExportFilters {
  warehouse?: string[];
  floorName?: string[];
  itemType?: string[];
  category?: string[];
  subcategory?: string[];
  stockType?: string[];
  search?: string;
  asOf?: string;
}

/** Download current stock by warehouse and floor as .xlsx. */
export async function downloadStockExcel(
  f: StockExportFilters = {},
): Promise<{ rows: number; filename: string }> {
  const p = new URLSearchParams();
  const lists: [keyof StockExportFilters, string][] = [
    ["warehouse", "warehouse"],
    ["floorName", "floorName"],
    ["itemType", "itemType"],
    ["category", "category"],
    ["subcategory", "subcategory"],
    ["stockType", "stockType"],
  ];
  for (const [key, name] of lists) {
    const v = f[key] as string[] | undefined;
    if (v?.length) v.forEach((one) => p.append(name, one));
  }
  if (f.search) p.set("search", f.search);
  if (f.asOf) p.set("asOf", f.asOf);
  const qs = p.toString();
  const res = await apiFetch(`${BASE}/latest-stock/export${qs ? `?${qs}` : ""}`);
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Download HTTP ${res.status}`));
  const rows = Number(res.headers.get("X-Total-Rows") ?? 0);
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? "Current_Stock.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { rows, filename };
}

// ── Daily floor checks (backend migration 142) ─────────────────────────────
// A floor where nothing moved has nothing to post, so its last entry date goes
// stale. Instead the floor reports "checked, no movement" for today (needs
// `create`, the right to post there) and an inventory manager approves or
// rejects it (needs `approve`), here or from the WhatsApp notice. No stock
// figure changes either way.

export type FloorCheckStatus = "pending" | "approved" | "rejected";
/** What a floor's day adds up to. `entries` wins: posting stock is a stock take. */
export type FloorDayState = "entries" | "approved" | "pending" | "rejected" | "none";

export interface FloorCheck {
  check_id: number;
  check_day: string;
  warehouse: string;
  floor_name: string;
  floor_label: string;
  status: FloorCheckStatus;
  note: string | null;
  checked_by: string;
  checked_by_user_id: number | null;
  checked_at: string;
  /** 1, plus 1 each time the floor reported again after a rejection. */
  submissions: number;
  decided_by: string | null;
  decided_by_user_id: number | null;
  decided_at: string | null;
  decided_via: "erp" | "whatsapp" | null;
  reject_reason: string | null;
}

export interface FloorDayStatus {
  warehouse: string;
  warehouse_label: string;
  floor: string;
  floor_label: string;
  last_entry_at: string | null;
  last_entry_by: string | null;
  entries_on_day: number;
  check: FloorCheck | null;
  state: FloorDayState;
  /** The later of the last entry and the day's approved check. */
  last_activity_at: string | null;
}

export interface FloorChecksResponse {
  day: string;
  today: string;
  /** False until migration 142 is on the database; the list then has no checks. */
  checks_installed: boolean;
  floors: FloorDayStatus[];
}

export async function fetchFloorChecks(
  q: { day?: string; warehouse?: string } = {},
  signal?: AbortSignal,
): Promise<FloorChecksResponse> {
  const p = new URLSearchParams();
  if (q.day) p.set("day", q.day);
  if (q.warehouse) p.set("warehouse", q.warehouse);
  const qs = p.toString();
  const res = await apiFetch(`${TXN_BASE}/floor-checks${qs ? `?${qs}` : ""}`, { signal });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Floor checks HTTP ${res.status}`));
  return (await res.json()) as FloorChecksResponse;
}

/** Report "checked, no movement" for one of your floors, for today. */
export async function reportFloorCheck(input: {
  warehouse: string;
  floor: string;
  note?: string;
}): Promise<FloorCheck> {
  const res = await apiFetch(`${TXN_BASE}/floor-checks`, {
    method: "POST",
    body: JSON.stringify({ warehouse: input.warehouse, floor: input.floor, note: input.note || null }),
  });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Report check HTTP ${res.status}`));
  return (await res.json()) as FloorCheck;
}

/** Approve or reject a pending check. Needs `approve` (inventory managers). */
export async function decideFloorCheck(
  checkId: number,
  decision: "approve" | "reject",
  reason?: string,
): Promise<FloorCheck> {
  const res = await apiFetch(`${TXN_BASE}/floor-checks/${checkId}/decision`, {
    method: "POST",
    body: JSON.stringify({ decision, reason: reason || null }),
  });
  if (!res.ok) throw new Error(await readApiErrorMessage(res, `Decision HTTP ${res.status}`));
  return (await res.json()) as FloorCheck;
}

/** "2026-11-23T04:45:00+00:00" -> "23 Nov, 10:15" in the reader's own zone. */
export function formatDayTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())} ${M[d.getMonth()]}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ── Cold storage report upload ─────────────────────────────────────────────
// The Savla / Rishi report, uploaded here instead of being loaded by script.
// preview: read, mapped and loaded in a rolled-back transaction (writes nothing);
// apply: loaded for real, Stock Take read back, then the stock summary mail.
// Needs stock_take / upload: inventory managers and admins (migration 164).

/** A refusal from the cold-report routes, with its stable code and details
 *  (e.g. the report lines that match no article). */
export class ColdReportError extends Error {
  code: string | null;
  details: unknown;
  status: number;
  constructor(message: string, code: string | null, details: unknown, status: number) {
    super(message);
    this.name = "ColdReportError";
    this.code = code;
    this.details = details;
    this.status = status;
  }
}

async function coldError(res: Response, fallback: string): Promise<ColdReportError> {
  try {
    const data = (await res.json()) as { detail?: unknown } | null;
    const d = data?.detail;
    if (d && typeof d === "object") {
      const o = d as { message?: string; error?: string; details?: unknown };
      return new ColdReportError(o.message || o.error || fallback, o.error ?? null, o.details ?? null, res.status);
    }
    if (typeof d === "string" && d) return new ColdReportError(d, null, null, res.status);
  } catch { /* non-JSON body */ }
  return new ColdReportError(fallback, null, null, res.status);
}

export interface ColdPlace {
  warehouse: string;
  floor: string;
  lines: number;
  kg: number;
  previous_lines: number | null;
  previous_kg: number | null;
  /** Adjustments / transfers there dated on or after the report day: added on top. */
  postings_since: number;
  postings_net_kg: number;
  /** After apply only: Stock Take's figure for the store, read back. */
  stock_take_kg?: number;
}

export interface ColdNotLoadedStore {
  unit: string;
  location: string;
  lines: number;
  kg: number;
  rows: number[];
}

export interface ColdZeroedArticle {
  warehouse: string;
  floor_name: string;
  item_name: string;
  stock_type: string;
  remark: string;
}

interface ColdReportSummary {
  entry_id: string;
  day: string;
  as_on: string;
  sheet: string;
  source: string;
  report_kg: number;
  lines: number;
  kg: number;
  a185_cold: { lines: number; kg: number };
  zero_kg_lines: number;
  off_grade: string;
  not_loaded_stores: ColdNotLoadedStore[];
  places: ColdPlace[];
  zeroed: ColdZeroedArticle[];
  unknown_articles: string[];
}

export interface ColdReportPreview extends ColdReportSummary {
  token: string;
  previous_load: { entry_id: string; day: string } | null;
  mail_to: string[];
}

export interface ColdMailResult {
  status: "sent" | "not_configured" | "no_recipients" | "dry_run" | "failed";
  error?: string;
  subject?: string;
  to?: string[];
  sent_at?: string;
  images?: { name: string; rows: number; kg: number; value: number | null }[];
}

export interface ColdReportApplied extends ColdReportSummary {
  loaded_at: string;
  uploaded_by: string;
  file_kept: boolean;
  mail: ColdMailResult;
}

export interface ColdReportLoad {
  entry_id: string;
  day: string;
  entered_by: string | null;
  lines: number;
  zeroed: number;
  kg: number;
  /** False for loads made by script: no file kept, so no resend. */
  uploaded: boolean;
  source: string | null;
  uploaded_by: string | null;
  loaded_at: string | null;
  last_mail: { at: string; by: string; status: ColdMailResult["status"]; error: string | null;
               sent_at: string | null; to: number; resend?: boolean } | null;
}

export async function previewColdReport(file: File): Promise<ColdReportPreview> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await apiFetch(`${TXN_BASE}/cold-report/preview`, { method: "POST", body: fd });
  if (!res.ok) throw await coldError(res, `Preview HTTP ${res.status}`);
  return (await res.json()) as ColdReportPreview;
}

export async function applyColdReport(token: string): Promise<ColdReportApplied> {
  const res = await apiFetch(`${TXN_BASE}/cold-report/apply`, {
    method: "POST",
    body: JSON.stringify({ token }),
  });
  if (!res.ok) throw await coldError(res, `Load HTTP ${res.status}`);
  return (await res.json()) as ColdReportApplied;
}

export async function resendColdReportMail(entryId: string): Promise<{ entry_id: string; mail: ColdMailResult }> {
  const res = await apiFetch(`${TXN_BASE}/cold-report/${encodeURIComponent(entryId)}/mail`, { method: "POST" });
  if (!res.ok) throw await coldError(res, `Mail HTTP ${res.status}`);
  return (await res.json()) as { entry_id: string; mail: ColdMailResult };
}

export async function fetchColdReportHistory(signal?: AbortSignal): Promise<ColdReportLoad[]> {
  const res = await apiFetch(`${TXN_BASE}/cold-report/history`, { signal });
  if (!res.ok) throw await coldError(res, `History HTTP ${res.status}`);
  return ((await res.json()) as { loads: ColdReportLoad[] }).loads;
}
