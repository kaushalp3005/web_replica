// PO (Purchase Order) client. Mirrors the Electron renderer's
// frontend_replica/src/shared/js/po-view.js + po-creation.js. All endpoints
// under /api/v1/po except manual create (/api/v1/purchase/create, pending).

import { apiFetch } from "./auth";
import * as XLSX from "xlsx-js-style";
import { PO_XLSX_STYLES, appendArticleTotalsSheet, type PoArticleTotalsResponse } from "./po-article-sheet";

export type { PoArticleTotal, PoArticleTotalsResponse } from "./po-article-sheet";

// ── Listing / detail types (schemas/po_api.py: PoListItem, PoLineOut) ──
export interface PoListItem {
  transaction_no: string;
  entity: string;
  status?: string | null; // pending | partially received | fully received | extra received
  last_received_at?: string | null; // when the PO's last box was entered; null while none is
  first_received_at?: string | null; // when its first box was: the inward date; null while none is
  po_number?: string | null;
  po_date?: string | null;
  voucher_type?: string | null;
  order_reference_no?: string | null;
  narration?: string | null;
  vendor_supplier_name?: string | null;
  consignee_address?: string | null;
  other_site?: boolean; // for a warehouse outside the user's access: listed after the user's own
  consignee_site?: string | null; // plant the address is for: W202, A185, A68
  site?: string | null; // the PO's site: the inward's Warehouse, else consignee_site
  supplier_id?: string | null;
  gross_total?: number | null;
  total_amount?: number | null;
  sgst_amount?: number | null;
  cgst_amount?: number | null;
  igst_amount?: number | null;
  round_off?: number | null;
  freight_transport_local?: number | null;
  apmc_tax?: number | null;
  packing_charges?: number | null;
  freight_transport_charges?: number | null;
  loading_unloading_charges?: number | null;
  other_charges_non_gst?: number | null;
  deleted_at?: string | null;
}

export interface PoLineOut {
  transaction_no: string;
  line_number: number;
  sku_name?: string | null;
  uom?: string | null;
  pack_count?: number | null;
  po_weight?: number | null;
  rate?: number | null;
  amount?: number | null;
  particulars?: string | null;
  item_category?: string | null;
  sub_category?: string | null;
  item_type?: string | null;
  sales_group?: string | null;
  gst_rate?: number | null;
  match_score?: number | null;
  match_source?: string | null;
  matched_item?: { sku_code?: string | null } & Record<string, unknown>;
}

export interface PoListResponse {
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
  items: PoListItem[];
}
export interface PoLinesResponse {
  header: PoListItem;
  total_lines: number;
  lines: PoLineOut[];
}
export interface PoDeleteResponse {
  transaction_no: string;
  entity: string;
  po_number?: string | null;
  deleted_at: string;
  deleted_by: string;
  delete_reason: string;
  dependent_records: { dock_arrivals: number; grns: number; po_boxes: number };
}

// ── Preview / commit types (schemas/po_api.py) ──
export interface PreviewHeader {
  po_number?: string | null;
  po_date?: string | null;
  voucher_type?: string | null;
  order_reference_no?: string | null;
  narration?: string | null;
  vendor_supplier_name?: string | null;
  consignee_address?: string | null;
  supplier_id?: string | null;
  gross_total?: number | null;
  total_amount?: number | null;
  sgst_amount?: number | null;
  cgst_amount?: number | null;
  igst_amount?: number | null;
  round_off?: number | null;
  [k: string]: unknown; // extra='allow' round-trip
}
export interface PreviewLine {
  line_number: number;
  sku_name?: string | null;
  uom?: string | null;
  pack_count?: number | null;
  po_weight?: number | null;
  rate?: number | null;
  amount?: number | null;
  gst_rate?: number | null;
  match_score?: number | null;
  match_source?: string | null;
  matched_item?: ({ sku_code?: string | null } & Record<string, unknown>) | null;
  [k: string]: unknown;
}
export interface PreviewPo {
  is_duplicate: boolean;
  duplicate_key: string;
  transaction_no: string;
  header: PreviewHeader;
  incoming: Record<string, unknown>;
  existing?: PreviewHeader | null;
  diff?: Record<string, unknown> | null;
  lines: PreviewLine[];
  warnings: string[];
  [k: string]: unknown;
}
export interface PreviewSummary {
  total_pos: number;
  new: number;
  duplicates: number;
  matched_lines: number;
  unmatched_lines: number;
}
export interface PreviewResponse { summary: PreviewSummary; pos: PreviewPo[] }

export type CommitMode = "create_only" | "update_only" | "upsert";
export interface CommitPo {
  duplicate_key?: string | null;
  transaction_no?: string | null;
  header: Record<string, unknown>;
  lines: Record<string, unknown>[];
  incoming?: Record<string, unknown> | null;
}
export interface CommitResponse {
  created: string[];
  updated: string[];
  skipped_duplicates: string[];
  skipped_missing: string[];
  errors: { po_number?: string | null; transaction_no?: string | null; duplicate_key?: string | null; reason: string }[];
}

// ── Listing query ──
export interface PoListQuery {
  page?: number;
  page_size?: number;
  sort?: string; // "<col>:<dir>"
  entity?: string;
  po_number_contains?: string;
  search?: string; // the search box: part of the PO number, transaction number or an article
  vendor_supplier_name_contains?: string;
  order_reference_no_contains?: string;
  narration_contains?: string;
  consignee_address_contains?: string;
  supplier_id?: string;
  voucher_type?: string;
  po_date_from?: string;
  po_date_to?: string;
  // Material In dashboard section partition (server-side site/pending/completed).
  section?: "site" | "today" | "pending" | "completed";
  site?: string;       // consignee sites for the site section, comma-separated ("W202,A185")
  all_sites?: boolean; // also list other warehouses' POs, after the user's own (Material In)
  today_date?: string; // older date partition: client local YYYY-MM-DD for "today"
}

function toQuery(q: PoListQuery): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === "" || v == null) continue;
    p.set(k, String(v));
  }
  return p.toString();
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    const d = body?.detail;
    if (typeof d === "string") return d;
    if (d && typeof d === "object" && typeof d.message === "string") return d.message;
  } catch { /* ignore */ }
  return `${fallback} (HTTP ${res.status})`;
}

// ── Endpoints ──
// Preview result carries the server's x-request-id (stamped on every response by
// the request_context middleware and CORS-exposed) so the review screen can show
// it for traceability — mirrors the Electron client's reqId capture.
export interface PreviewResult {
  preview: PreviewResponse;
  requestId: string | null;
}

export async function previewPo(file: File, entity: string): Promise<PreviewResult> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await apiFetch(`/api/v1/po/preview?entity=${encodeURIComponent(entity)}`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(await readError(res, "Preview failed"));
  const requestId = res.headers.get("x-request-id");
  const preview = (await res.json()) as PreviewResponse;
  return { preview, requestId };
}

export async function commitPo(body: { entity: string; mode: CommitMode; pos: CommitPo[] }): Promise<CommitResponse> {
  const res = await apiFetch(`/api/v1/po/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res, "Commit failed"));
  return res.json();
}

// ── Batched commit ──────────────────────────────────────────────────────────
// A whole PO Book (2,500+ POs) in one /commit body is over the proxy's request
// size limit (HTTP 413) and would outlast its timeout too. The server commits
// each PO in its own transaction, so the selection goes in batches.
export const COMMIT_BATCH_POS = 100;
const COMMIT_BATCH_BYTES = 500_000;

// What /commit reads of a preview PO (po_commit.commit): header, lines and the
// keys -- not the preview's echo of the header, the existing PO, the diff, the
// warnings, or each line's matched master row.
export function commitPayload(po: CommitPo): CommitPo {
  const lines = (po.lines ?? []).map((l) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { matched_item, ...rest } = l as Record<string, unknown>;
    return rest;
  });
  return { duplicate_key: po.duplicate_key ?? null, transaction_no: po.transaction_no ?? null, header: po.header, lines };
}

// Consecutive batches of at most `maxPos` POs and about `maxBytes` of JSON
// (one PO bigger than that still goes, alone).
export function commitBatches(pos: CommitPo[], maxPos = COMMIT_BATCH_POS, maxBytes = COMMIT_BATCH_BYTES): CommitPo[][] {
  const out: CommitPo[][] = [];
  let cur: CommitPo[] = [];
  let bytes = 0;
  for (const po of pos) {
    const size = JSON.stringify(po).length;
    if (cur.length > 0 && (cur.length >= maxPos || bytes + size > maxBytes)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(po);
    bytes += size;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

// A batch failed after earlier ones went through: what they committed, and the
// duplicate_keys of their POs, so the page can leave those out of a retry.
export class CommitBatchError extends Error {
  constructor(message: string, readonly partial: CommitResponse, readonly committedKeys: string[]) {
    super(message);
  }
}

export async function commitPoInBatches(
  body: { entity: string; mode: CommitMode; pos: CommitPo[] },
  onProgress?: (done: number, total: number) => void,
): Promise<CommitResponse> {
  const out: CommitResponse = { created: [], updated: [], skipped_duplicates: [], skipped_missing: [], errors: [] };
  const committed: string[] = [];
  const total = body.pos.length;
  let done = 0;
  for (const batch of commitBatches(body.pos.map(commitPayload))) {
    let r: CommitResponse;
    try {
      r = await commitPo({ ...body, pos: batch });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Commit failed";
      throw new CommitBatchError(
        done > 0 ? `${msg} — ${done} of ${total} POs were committed before it; Retry commits the rest.` : msg,
        out,
        committed,
      );
    }
    out.created.push(...r.created);
    out.updated.push(...r.updated);
    out.skipped_duplicates.push(...r.skipped_duplicates);
    out.skipped_missing.push(...r.skipped_missing);
    out.errors.push(...r.errors);
    for (const p of batch) if (p.duplicate_key) committed.push(p.duplicate_key);
    done += batch.length;
    onProgress?.(done, total);
  }
  return out;
}

export async function listPos(q: PoListQuery, signal?: AbortSignal): Promise<PoListResponse> {
  const res = await apiFetch(`/api/v1/po?${toQuery(q)}`, { signal });
  if (!res.ok) throw new Error(await readError(res, "Failed to load POs"));
  return res.json();
}

export async function getPoLines(transactionNo: string): Promise<PoLinesResponse> {
  const res = await apiFetch(`/api/v1/po/${encodeURIComponent(transactionNo)}/lines`);
  if (!res.ok) throw new Error(await readError(res, "Failed to load articles"));
  return res.json();
}

// ── Receipt summary (received-vs-ordered per line + matched flags) ──────────
export interface ReceiptLine {
  line_number: number;
  sku_name?: string | null;
  particulars?: string | null;
  ordered_weight?: number | null;
  received_weight: number;
  ordered_count?: number | null;
  received_count: number;
  count_entered?: boolean; // false: no box has a Count, received_count is the box total
  received_boxes: number;
  received_gross_weight?: number | null; // null when no box records a gross weight
  weight_matched: boolean;
  count_matched: boolean;
  matched: boolean;
}
// The Stores team's details of a receipt (the Material In inward form).
export interface ReceivingDetails {
  warehouse?: string | null;
  source_location?: string | null;
  customer_party_name?: string | null;
  invoice_number?: string | null;
  challan_number?: string | null;
  lr_number?: string | null;
  vehicle_number?: string | null;
  transporter_name?: string | null;
  inward_authority?: string | null;
  purchased_by?: string | null;
  grn_number?: string | null;
  system_grn_date?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
}
export interface ReceiptSummary {
  transaction_no: string;
  entity?: string | null;
  consignee_address?: string | null;
  completed: boolean; // received qty fully matches ordered on weight + count
  status?: string; // pending | partially received | fully received | extra received
  receiving?: ReceivingDetails; // absent from an older backend
  inward_at?: string | null; // when the first box was entered; null until one is
  total_lines: number;
  lines: ReceiptLine[];
}
export async function getReceiptSummary(
  transactionNo: string,
  signal?: AbortSignal,
): Promise<ReceiptSummary> {
  const res = await apiFetch(`/api/v1/po/${encodeURIComponent(transactionNo)}/receipt-summary`, { signal });
  if (res.status === 404) throw new Error("Receipt summary isn't available on this backend yet.");
  if (!res.ok) throw new Error(await readError(res, "Failed to load receipt summary"));
  return res.json();
}

export async function deletePo(transactionNo: string, reason: string): Promise<PoDeleteResponse> {
  const res = await apiFetch(`/api/v1/po/${encodeURIComponent(transactionNo)}?reason=${encodeURIComponent(reason)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await readError(res, "Delete failed"));
  return res.json();
}

// ── QC Intimation ──────────────────────────────────────────────────────────────
export interface QcIntimationBody { line_numbers: number[]; vehicle_number: string; invoice_no: string; }
export interface QcIntimationRecipient { role: string; phone: string; status: string; error?: string | null; }
export interface QcIntimationResult {
  template: string | null;   // null since 28 Dec 2026: no WhatsApp template is sent
  recipients: QcIntimationRecipient[];
  skipped: { role: string; reason: string }[];
  errors: string[];
}
export async function sendQcIntimation(transactionNo: string, body: QcIntimationBody): Promise<QcIntimationResult> {
  const res = await apiFetch(`/api/v1/po/${encodeURIComponent(transactionNo)}/intimation`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (res.status === 404) throw new Error("QC intimation isn't available on this backend yet.");
  if (!res.ok) throw new Error(await readError(res, "Failed to send intimation"));
  return res.json();
}

// ── Walk-in (no-PO) Purchase Intimation ──────────────────────────────────────
// Articles are chosen from the global SKU master (/api/v1/so/sku-lookup); the
// backend records the arrival with po_number=null under a generated WI-* txn.
// rate = ₹/kg, qty = kgs. GST% is looked up server-side from all_sku, so the
// Base Value / GST Value columns in the WhatsApp intimation can't be spoofed.
export interface WalkInIntimationItem { sku_id?: number | null; sku_name: string; rate?: number; qty?: number; }
export interface WalkInIntimationBody {
  entity?: string; // "cfpl" | "cdpl"
  vendor_name?: string;
  vehicle_number?: string;
  invoice_no?: string;
  warehouse?: string;
  indentor?: string; // defaults to the signed-in user's name server-side
  items: WalkInIntimationItem[];
}
export interface WalkInIntimationResult extends QcIntimationResult {
  transaction_no: string; // the generated WI-* id
}
export async function sendWalkInIntimation(body: WalkInIntimationBody): Promise<WalkInIntimationResult> {
  const res = await apiFetch(`/api/v1/po/walk-in-intimation`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (res.status === 404) throw new Error("Walk-in intimation isn't available on this backend yet.");
  if (!res.ok) throw new Error(await readError(res, "Failed to send intimation"));
  return res.json();
}

// Manual create — backend route pending. Mirrors manual-entry.js payload.
// TODO: type the payload + return once POST /api/v1/purchase/create is implemented on the backend.
export async function createPo(payload: Record<string, unknown>): Promise<unknown> {
  const res = await apiFetch(`/api/v1/purchase/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 404 || res.status === 405) {
    throw new Error("Manual PO creation isn't available yet — the backend create endpoint is not implemented.");
  }
  if (!res.ok) throw new Error(await readError(res, "Failed to create PO"));
  return res.json();
}

// ── SKU lookup — reuse so.ts's typed client (accepts AbortSignal for debounced autocomplete) ──
// SKU lookup is shared with the SO module — reuse so.ts's typed client
// (it already accepts an AbortSignal for debounced autocomplete).
export { lookupSku as skuLookup, type SkuLookupParams, type SkuLookupResponse } from "./so";

// ── Shared formatters (mirror po-view.js) ──
export function fmtDate(d?: string | null): string {
  if (!d) return "—";
  const p = String(d).split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0].slice(2)}` : String(d);
}
export function fmtCur(n?: number | string | null): string {
  if (n == null || n === "") return "—";
  const v = typeof n === "number" ? n : parseFloat(n);
  if (Number.isNaN(v)) return "—";
  return "₹" + v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function fmtNum(n?: number | string | null): string {
  if (n == null || n === "") return "—";
  const v = typeof n === "number" ? n : parseFloat(n);
  if (Number.isNaN(v)) return "—";
  return v.toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

// ── CSV export (mirror po-view.js EXPORT_COLUMNS, 21 cols; CSV not xlsx) ──
export const PO_EXPORT_COLUMNS: { key: keyof PoListItem; label: string }[] = [
  { key: "transaction_no", label: "Transaction No" },
  { key: "po_number", label: "PO Number" },
  { key: "po_date", label: "PO Date" },
  { key: "voucher_type", label: "Voucher Type" },
  { key: "order_reference_no", label: "Order Ref" },
  { key: "narration", label: "Narration" },
  { key: "vendor_supplier_name", label: "Vendor" },
  { key: "consignee_address", label: "Consignee Address" },
  { key: "supplier_id", label: "Supplier ID" },
  { key: "entity", label: "Entity" },
  { key: "gross_total", label: "Gross Total" },
  { key: "total_amount", label: "Total Amount" },
  { key: "sgst_amount", label: "SGST" },
  { key: "cgst_amount", label: "CGST" },
  { key: "igst_amount", label: "IGST" },
  { key: "round_off", label: "Round Off" },
  { key: "freight_transport_local", label: "Freight (Local)" },
  { key: "freight_transport_charges", label: "Freight Charges" },
  { key: "apmc_tax", label: "APMC Tax" },
  { key: "packing_charges", label: "Packing" },
  { key: "loading_unloading_charges", label: "Loading/Unloading" },
  { key: "other_charges_non_gst", label: "Other Non-GST" },
];

// Styled .xlsx export — ports the Electron client's `_buildAndDownloadExcel`
// (xlsx-js-style): dark-navy/gold header, zebra body rows, autosized columns, a
// frozen header row, and an autofilter. Same 21 columns as PO_EXPORT_COLUMNS.
// `xlsx-js-style` (a SheetJS fork) carries the cell `.s` style + the `!freeze`/
// `!autofilter` sheet props the base SheetJS types don't declare, so those
// non-standard props are assigned through a plain-record cast.
type XlsxStyle = Record<string, unknown>;
interface StyledCell {
  v: string | number;
  s: XlsxStyle;
}

/** `articles`: Material In's Direct export adds the "Article Totals" sheet
 *  (GET /api/v1/po/article-totals, lib/po-article-sheet.ts) after the POs. */
export function buildPoXlsx(
  items: PoListItem[], cols: { key: keyof PoListItem; label: string }[], articles?: PoArticleTotalsResponse,
): Blob {
  const { header: headerStyle, cell: cellStyle, altRow: altRowStyle } = PO_XLSX_STYLES;

  const data: StyledCell[][] = [];
  data.push(cols.map((c) => ({ v: c.label, s: headerStyle })));
  items.forEach((po, rowIdx) => {
    const base = rowIdx % 2 === 1 ? altRowStyle : cellStyle;
    data.push(
      cols.map((c) => {
        const raw = po[c.key];
        const v: string | number = raw == null ? "" : typeof raw === "number" ? raw : String(raw);
        return { v, s: base };
      }),
    );
  });

  const ws = XLSX.utils.aoa_to_sheet(data as unknown as unknown[][]);
  const wsAny = ws as Record<string, unknown>;
  wsAny["!cols"] = cols.map((c, i) => {
    let maxLen = c.label.length;
    for (const row of data) {
      const len = String(row[i]?.v ?? "").length;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(maxLen + 4, 40) };
  });
  wsAny["!freeze"] = { xSplit: 0, ySplit: 1 };
  wsAny["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: cols.length - 1 } }) };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Purchase Orders");
  if (articles) appendArticleTotalsSheet(wb, articles.articles, articles.total_pos);
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  return new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

/** Article-wise totals over every PO the list's filters select (not one page):
 *  the Direct export's "Article Totals" sheet. */
export async function fetchPoArticleTotals(q: PoListQuery): Promise<PoArticleTotalsResponse> {
  const { page: _page, page_size: _size, sort: _sort, ...filters } = q;
  void _page; void _size; void _sort;
  const res = await apiFetch(`/api/v1/po/article-totals?${toQuery(filters)}`);
  // An older backend answers this path as the PO "article-totals": not found.
  if (res.status === 404) throw new Error("The article totals sheet needs the backend update.");
  if (!res.ok) throw new Error(await readError(res, "Could not load the article totals"));
  return res.json();
}

// Page through /api/v1/po collecting all matching items for export (cap 5000).
export async function fetchAllPosForExport(q: PoListQuery): Promise<PoListItem[]> {
  const all: PoListItem[] = [];
  let page = 1;
  const HARD = 5000;
  while (all.length < HARD) {
    const data = await listPos({ ...q, page, page_size: 200 });
    all.push(...data.items);
    if (!data.has_next || data.items.length === 0) break;
    page++;
  }
  return all;
}
