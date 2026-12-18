// Carton label master — client for /api/v1/production/carton-labels
// (server_replica app/modules/production/router_carton_labels.py, migration 143).
//
// One row per customer + article: what a shipper-carton sticker prints that the
// ERP does not otherwise know (name as printed, pack size, packets per carton,
// MRP, shelf life in months, the importer / marketer / packer blocks, storage,
// EAN). Three customers have sticker formats: DMart, Del Monte (migration 144)
// and Apollo Healthco (migration 151).

import { apiFetch, readApiErrorMessage } from "@/lib/auth";

export type LabelFormat = "dmart_brand" | "imported" | "delmonte" | "apollo";

export const LABEL_FORMAT_NAME: Record<LabelFormat, string> = {
  apollo: "Apollo (4 × 2 in white label)",
  delmonte: "Del Monte (Candor-packed)",
  dmart_brand: "DMart brand (Healthy Choice / Premia)",
  imported: "Imported dried fruit (Candor)",
};

export type CartonLabel = {
  label_id: number;
  customer_key: string;
  fg_sku_name: string;
  label_format: LabelFormat;
  name_on_label: string;
  pack_size_g: number;
  packets_per_carton: number;
  mrp: number | null;
  shelf_life_months: number;
  importer_name: string | null;
  importer_address: string | null;
  importer_fssai: string | null;
  country_of_origin: string | null;
  ean_code: string | null;
  marketer_name: string | null;
  marketer_address: string | null;
  marketer_fssai: string | null;
  packer_name: string | null;
  packer_address: string | null;
  packer_fssai: string | null;
  storage_text: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
};

/** Writable fields (POST body; PATCH sends any subset). */
export type CartonLabelInput = Omit<CartonLabel, "label_id" | "customer_key" | "created_at" | "updated_at" | "updated_by">;

export type CartonLabelList = {
  customer_key: string;
  customer_label: string;
  labels: CartonLabel[];
  /** Articles on this customer's job cards / SO lines (180 days) with no active row. */
  missing_articles: string[];
};

export type JobCardCartonLabel = {
  job_card_id: number;
  fg_sku_name: string | null;
  customer_name: string | null;
  entity: string | null;
  output_kind: string | null;
  customer_key: string | null;
  customer_label: string | null;
  label: CartonLabel | null;
  /** no_format_for_customer: no sticker format for this customer. article_not_set_up: no master row.
   *  master_not_installed: the server's database lacks migration 143. */
  reason: "no_format_for_customer" | "article_not_set_up" | "master_not_installed" | null;
};

/** A printed carton: an sfg_box row (item_type 'fg') whose id is its QR. */
export type CartonBox = {
  box_id: string;
  carton_no: number | null;
  batch_code: string | null;
  units: number | null;
  net_weight: number | null;
  packed_on: string | null;   // YYYY-MM-DD
  status: string | null;
  created_at: string | null;
  created_by: string | null;
};

export type MintedCartons = {
  job_card_id: number;
  job_card_number: string | null;
  label: CartonLabel;
  batch_no: string;
  packed_on: string;
  packets: number;
  net_weight: number;
  cartons: { box_id: string; carton_no: number | null }[];
};

const BASE = "/api/v1/production/carton-labels";

async function json<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) throw new Error(await readApiErrorMessage(res, fallback));
  return (await res.json()) as T;
}

export async function fetchCartonLabelForJobCard(jobCardId: number): Promise<JobCardCartonLabel> {
  const res = await apiFetch(`${BASE}/job-card/${jobCardId}`);
  if (res.status === 404) {
    const msg = await readApiErrorMessage(res, "Not Found");
    // The route's own 404 names the job card; a bare "Not Found" is FastAPI's
    // answer for a route this server does not have — an older backend.
    if (!/job card/i.test(msg)) {
      throw new Error("This server doesn't have carton stickers yet — its backend needs the carton label update.");
    }
    throw new Error(msg);
  }
  return json(res, "Could not load this card's carton sticker.");
}

/** The cartons printed on a packing card, newest first (for reprints). */
export async function listCartons(jobCardId: number): Promise<CartonBox[]> {
  const res = await apiFetch(`${BASE}/job-card/${jobCardId}/cartons`);
  return (await json<{ cartons: CartonBox[] }>(res, "Could not load the printed cartons.")).cartons;
}

/** Makes `count` carton boxes on the packing card; their ids are the QRs to print. */
export async function mintCartons(
  jobCardId: number,
  body: { count: number; packets: number; batch_no: string; packed_on: string },
): Promise<MintedCartons> {
  const res = await apiFetch(`${BASE}/job-card/${jobCardId}/cartons`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return json(res, "Could not make the cartons.");
}

export async function listCartonLabels(includeInactive = false, customerKey = "dmart"): Promise<CartonLabelList> {
  const q = new URLSearchParams({ customer_key: customerKey });
  if (includeInactive) q.set("include_inactive", "true");
  return json(await apiFetch(`${BASE}?${q}`), "Could not load the carton label master.");
}

export async function createCartonLabel(body: CartonLabelInput, customerKey = "dmart"): Promise<CartonLabel> {
  const res = await apiFetch(`${BASE}?customer_key=${encodeURIComponent(customerKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await json<{ label: CartonLabel }>(res, "Could not save the carton label.")).label;
}

export async function updateCartonLabel(labelId: number, patch: Partial<CartonLabelInput>): Promise<CartonLabel> {
  const res = await apiFetch(`${BASE}/${labelId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (await json<{ label: CartonLabel }>(res, "Could not save the carton label.")).label;
}

// ── Customers with a sticker format ──────────────────────────────────────────
export type CartonCustomerKey = "dmart" | "delmonte" | "apollo";

export type CartonCustomer = {
  key: CartonCustomerKey;
  label: string;
  /** The layouts this customer's stickers use (the server enforces the same). */
  formats: LabelFormat[];
  /** How job cards / SOs spell the customer (the server's rule, for UX only). */
  pattern: RegExp;
};

export const CARTON_CUSTOMERS: CartonCustomer[] = [
  { key: "dmart", label: "DMart (Avenue Supermarts)", formats: ["dmart_brand", "imported"],
    pattern: /avenue\s*super\s*marts?|\bd\s*-?\s*mart\b/i },
  { key: "delmonte", label: "Del Monte Foods", formats: ["delmonte"],
    pattern: /\bdel\s*-?\s*monte\b/i },
  // "APOLLO HEALTHCO LIMITED" on SOs.
  { key: "apollo", label: "Apollo Healthco", formats: ["apollo"],
    pattern: /\bapollo\b/i },
];

/** What a new Apollo article starts with: the Arabian Dates 500 g carton's
 *  label (photo, 18 Dec 2026) — 24 packets, 9 months. */
export const APOLLO_TEMPLATE = {
  pack_size_g: 500,
  packets_per_carton: 24,
  shelf_life_months: 9,
} as const;

/** Which customer's carton sticker a job card prints, from its customer name. */
export function cartonCustomerOf(customerName: string | null | undefined): CartonCustomer | null {
  const name = (customerName ?? "").replace(/\s+/g, " ").trim();
  return name ? CARTON_CUSTOMERS.find((c) => c.pattern.test(name)) ?? null : null;
}

/** What a new Del Monte article starts with on the Carton Labels screen: the
 *  Large Medjoul Dates 500 g label (Candor_Medjoul_Large_500g_Label_4x4.svg,
 *  1 Dec 2026). Every field is the article's own once saved — change what
 *  differs (title, importer, origin, storage, EAN, pack, shelf life). */
export const DELMONTE_TEMPLATE = {
  pack_size_g: 500,
  packets_per_carton: 16,
  shelf_life_months: 6,
  marketer_name: "Del Monte Foods Private Limited",
  marketer_address: "Ground Floor, 31, Sarojini Devi Road, Secunderabad - 500003,\nTelangana",
  marketer_fssai: "10012064000180",
  packer_name: "Candor Foods Private Limited",
  packer_address: "W202A, MIDC, TTC Industrial Area, Khairne, Navi Mumbai, Thane,\nMaharashtra - 400710.",
  packer_fssai: "10016022005363",
  importer_name: "AAT Impex Private Limited",
  importer_address: "BLOCK NO. 981/002, NAVAGAM ROAD, BAREJA, Ahmedabad\nMunicipal Corporation, Ahmedabad, Gujarat - 382425",
  importer_fssai: "10723999000275",
  country_of_origin: "ISRAEL",
  storage_text: "Store under refrigeration at 2–4 °C.\nFor extended shelf-life can be stored at −18 °C",
} as const;
