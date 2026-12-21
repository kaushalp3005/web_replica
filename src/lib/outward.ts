// Outward API client — /api/v1/outward (server_replica app/modules/outward/router.py).
//
// An outward is opened with the invoice number, transport details and the empty
// carton weight. Each scanned box is looked up in sfg_box by its box id, the
// operator types its gross weight, and the server saves it against the invoice
// with net = gross − empty carton weight.
//
// An outward prints a delivery challan and gate pass (app/modules/outward/dc).
// The customer's name and address and the site the goods leave from are asked
// for at Print DC and kept on the outward (PUT …/dc).
//
// Every failure surfaces as OutwardApiError carrying the HTTP status, the
// server's error code and its message, so a screen can tell a box already saved
// (duplicate_box) or an invoice that already has an outward (invoice_exists,
// with its outward_id) from a real outage.

import { apiFetch } from "./auth";
import type { DcSave, OutwardCreate } from "./outward-rules";

const BASE = "/api/v1/outward";

export interface OutwardTotals {
  boxes: number;
  gross_weight: number;
  net_weight: number;
}

export interface Outward {
  /** The outward number: an 8-digit time-based id. */
  outward_id: number;
  invoice_number: string;
  transporter_name: string | null;
  vehicle_number: string;
  driver_name: string | null;
  driver_phone: string | null;
  lr_number: string | null;
  /** kg, one empty carton: subtracted from each box's gross weight. */
  empty_carton_weight: number;
  created_by: string;
  created_at: string;
  totals: OutwardTotals;
}

/** A box saved against an outward (outward_box). */
export interface OutwardBox {
  outward_id: number;
  /** The sticker's box id (sfg_box.carton_id), e.g. 76969502-1. */
  carton_id: string;
  item_type: string | null;
  article: string;
  sfg_code: string | null;
  job_card_id: number | null;
  job_card_number: string | null;
  batch_code: string | null;
  units: number | null;
  label_net_weight: number | null;
  label_gross_weight: number | null;
  empty_carton_weight: number;
  gross_weight: number;
  net_weight: number;
  scanned_by: string;
  scanned_at: string;
}

/** What the delivery challan prints that the outward is not opened with. All
 *  null until Print DC is first used. */
export interface OutwardDc {
  /** Who the goods go to: the challan's TO. */
  customer_name: string | null;
  /** As typed; may be several lines. */
  customer_address: string | null;
  /** Our site the goods leave from, by its canonical name (lib/sites). */
  from_site: string | null;
  /** False on a server without migration 161, where Print DC cannot save. */
  dc_ready: boolean;
}

// Partial: a server from before Print DC sends none of the challan fields.
export interface OutwardDetail extends Outward, Partial<OutwardDc> {
  boxes: OutwardBox[];
}

/** What sfg_box says about a scanned box, shown in the gross weight prompt. */
export interface ScannedBox {
  carton_id: string;
  item_type: string | null;
  article: string;
  sfg_code: string | null;
  job_card_id: number | null;
  job_card_number: string | null;
  entity: string | null;
  floor: string | null;
  stage_bucket: string | null;
  batch_code: string | null;
  units: number | null;
  status: string | null;
  label_net_weight: number | null;
  label_gross_weight: number | null;
}

export class OutwardApiError extends Error {
  status: number;
  /** The server's error code (duplicate_box, box_not_found, invoice_exists …), or "" */
  code: string;
  details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "OutwardApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// The router answers refusals as {detail: {error, message, details}}; the
// request_context middleware wraps anything else as {error, message}.
async function fail(res: Response, fallback: string): Promise<never> {
  let code = "", message = fallback, details: Record<string, unknown> = {};
  try {
    const data = (await res.json()) as {
      error?: unknown; message?: unknown;
      detail?: string | { error?: unknown; message?: unknown; details?: unknown };
    } | null;
    const d = data?.detail;
    if (typeof d === "string" && d) message = d;
    else if (d && typeof d === "object") {
      if (typeof d.error === "string") code = d.error;
      if (typeof d.message === "string" && d.message) message = d.message;
      if (d.details && typeof d.details === "object") details = d.details as Record<string, unknown>;
    } else if (data) {
      if (typeof data.error === "string") code = data.error;
      if (typeof data.message === "string" && data.message) message = data.message;
    }
  } catch {
    /* not JSON — keep the fallback */
  }
  if (res.status === 403 && !code) message = "You don't have permission for Outward. Ask an administrator.";
  throw new OutwardApiError(res.status, code, message, details);
}

export interface OutwardList {
  outwards: Outward[];
  total: number;
  page: number;
  page_size: number;
}

export async function listOutwards(opts: { search?: string; page?: number; pageSize?: number } = {}): Promise<OutwardList> {
  const q = new URLSearchParams();
  if (opts.search?.trim()) q.set("search", opts.search.trim());
  q.set("page", String(opts.page ?? 1));
  q.set("page_size", String(opts.pageSize ?? 50));
  const res = await apiFetch(`${BASE}?${q.toString()}`);
  if (!res.ok) return fail(res, "Couldn't load the outwards.");
  return (await res.json()) as OutwardList;
}

export async function createOutward(body: OutwardCreate): Promise<Outward> {
  const res = await apiFetch(BASE, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) return fail(res, "Couldn't save the outward.");
  return (await res.json()) as Outward;
}

export async function getOutward(outwardId: number): Promise<OutwardDetail> {
  const res = await apiFetch(`${BASE}/${outwardId}`);
  if (!res.ok) return fail(res, "Couldn't load the outward.");
  return (await res.json()) as OutwardDetail;
}

/** The scanned box's details from sfg_box. Refused (OutwardApiError) when the
 *  box is not in sfg_box (box_not_found) or has already gone out (duplicate_box). */
export async function lookupOutwardBox(outwardId: number, code: string): Promise<{ box: ScannedBox; empty_carton_weight: number }> {
  const res = await apiFetch(`${BASE}/${outwardId}/box-lookup?code=${encodeURIComponent(code)}`);
  if (!res.ok) return fail(res, `Couldn't look up box ${code}.`);
  return (await res.json()) as { box: ScannedBox; empty_carton_weight: number };
}

/** Save a scanned box with its typed gross weight. The server works out the net. */
export async function saveOutwardBox(outwardId: number, code: string, grossWeight: number): Promise<{ box: OutwardBox; totals: OutwardTotals }> {
  const res = await apiFetch(`${BASE}/${outwardId}/boxes`, {
    method: "POST",
    body: JSON.stringify({ code, gross_weight: grossWeight }),
  });
  if (!res.ok) return fail(res, `Couldn't save box ${code}.`);
  return (await res.json()) as { box: OutwardBox; totals: OutwardTotals };
}

export async function removeOutwardBox(outwardId: number, cartonId: string): Promise<{ removed: string; totals: OutwardTotals }> {
  const res = await apiFetch(`${BASE}/${outwardId}/boxes/${encodeURIComponent(cartonId)}`, { method: "DELETE" });
  if (!res.ok) return fail(res, `Couldn't remove box ${cartonId}.`);
  return (await res.json()) as { removed: string; totals: OutwardTotals };
}

/** Keep the customer and the site the delivery challan prints. Saving again
 *  replaces them. */
export async function saveOutwardDc(outwardId: number, body: DcSave): Promise<OutwardDc> {
  const res = await apiFetch(`${BASE}/${outwardId}/dc`, { method: "PUT", body: JSON.stringify(body) });
  if (!res.ok) return fail(res, "Couldn't save the delivery challan details.");
  return (await res.json()) as OutwardDc;
}
