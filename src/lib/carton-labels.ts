// Carton label master — client for /api/v1/production/carton-labels
// (server_replica app/modules/production/router_carton_labels.py, migration 143).
//
// One row per customer + article: what a shipper-carton sticker prints that the
// ERP does not otherwise know (name as printed, pack size, packets per carton,
// MRP, shelf life in months, the importer / marketer / packer blocks, storage,
// EAN, article no., ingredients). DMart, Del Monte (migration 144), Apollo
// Healthco (151) and — from the label files of 20 Dec 2026 (152) — Trent, the
// co-packed brands, More, Handful of Health, MedPlus and Scootsy have sticker
// formats; "candor" holds own-label / bulk rows that print for any customer.

import { apiFetch, readApiErrorMessage } from "@/lib/auth";

export type LabelFormat = "dmart_brand" | "imported" | "delmonte" | "apollo"
  | "trent_mrp" | "trent_loose" | "copack" | "candor_own" | "bulk" | "compact" | "more_munchin" | "hoh_loose"
  | "delmonte_wholesale" | "eatrite" | "noice" | "importer_text" | "ship_to";

export const LABEL_FORMAT_NAME: Record<LabelFormat, string> = {
  apollo: "Apollo (4 × 2 in white label)",
  bulk: "Bulk pack label",
  candor_own: "Candor carton label (own brand, no barcode)",
  compact: "Four-line sticker (4 × 2 in)",
  copack: "Candor carton label (marketed by the brand)",
  delmonte: "Del Monte (Candor-packed)",
  delmonte_wholesale: "Del Monte wholesale pack (Royal Arabian Fard Dates artwork)",
  dmart_brand: "DMart brand (Healthy Choice / Premia)",
  eatrite: "EatRite Fard Dates artwork",
  hoh_loose: "Handful of Health loose label (Code 128)",
  imported: "Imported dried fruit (Candor)",
  importer_text: "Importer's all-text label",
  more_munchin: "More Munch In sticker (4 × 2 in)",
  noice: "Noice artwork (100 × 170 mm)",
  ship_to: "Ship-to address label",
  trent_loose: "Trent loose label (Ez / Ex … Loose)",
  trent_mrp: "Trent MRP carton label (Fabsta)",
};

/** How a layout uses a master field: it must be filled, may be, or is not printed. */
export type FieldUse = "required" | "optional" | "none";

/** What each layout prints from the master row (the server enforces the
 *  required ones): which fields the Carton Labels form shows, and which it
 *  clears on save. `nameLines` is how many lines the printed name may take. */
export type FormatFields = {
  mrp: FieldUse; ean: FieldUse; articleNo: FieldUse; origin: FieldUse; storage: FieldUse; ingredients: FieldUse;
  packer: FieldUse; packerCaption: FieldUse; marketer: FieldUse; importer: FieldUse;
  nameLines: 1 | 2;
  /** What the article number is called on this layout. */
  articleNoLabel?: string;
  /** Other names the shared fields go by on a layout that uses them differently. */
  nameLabel?: string;
  packerCaptionLabel?: string;
  storageLabel?: string;
  marketerLabel?: string;
  /** The "marketed by" block here is a name (and address) with no licence. */
  marketerNoFssai?: boolean;
};

const NONE: FormatFields = {
  mrp: "none", ean: "none", articleNo: "none", origin: "none", storage: "none", ingredients: "none",
  packer: "none", packerCaption: "none", marketer: "none", importer: "none", nameLines: 1,
};

// The MRP is optional wherever it is printed (22 Dec 2026): a row saves without
// one and its sticker leaves the MRP line off. No layout has mrp "required".
export const FORMAT_FIELDS: Record<LabelFormat, FormatFields> = {
  dmart_brand: { ...NONE, mrp: "optional" },
  imported: { ...NONE, ean: "required", origin: "optional", importer: "required" },
  delmonte: { ...NONE, ean: "required", origin: "optional", storage: "optional", packer: "required",
    marketer: "required", importer: "optional", nameLines: 2 },
  apollo: NONE,
  trent_mrp: { ...NONE, mrp: "optional", ean: "required", articleNo: "required", storage: "optional",
    packer: "required", packerCaption: "optional", marketer: "required", articleNoLabel: "Trent article no." },
  trent_loose: { ...NONE, ean: "required", articleNo: "required", origin: "optional", storage: "optional",
    ingredients: "optional", packer: "required", packerCaption: "optional", articleNoLabel: "Trent article no." },
  copack: { ...NONE, ean: "required", origin: "optional", storage: "optional", packer: "required",
    packerCaption: "optional", marketer: "required" },
  candor_own: { ...NONE, origin: "optional", storage: "optional", packer: "required", packerCaption: "optional" },
  bulk: { ...NONE, packer: "required" },
  compact: NONE,
  more_munchin: { ...NONE, packer: "required", packerCaption: "optional" },
  hoh_loose: { ...NONE, articleNo: "required", packer: "required", packerCaption: "optional", marketer: "required",
    articleNoLabel: "Item code (printed as the Code 128 barcode)" },
  delmonte_wholesale: NONE,
  eatrite: NONE,
  noice: NONE,
  importer_text: { ...NONE, origin: "optional", storage: "optional", ingredients: "optional", marketer: "optional",
    importer: "required", marketerLabel: "Produced by (name; address optional)", marketerNoFssai: true,
    storageLabel: "Allergen / food category lines (two lines, blank = none)" },
  ship_to: { ...NONE, articleNo: "optional", packerCaption: "optional", marketer: "required",
    nameLabel: "Person to deliver to (as printed)", articleNoLabel: "Phone no.",
    packerCaptionLabel: "Trade name line (e.g. Bigbasket.com)", marketerLabel: "Ship to — company and address",
    marketerNoFssai: true },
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
  /** Migration 152; absent on a server from before it. */
  article_no?: string | null;
  ingredients?: string | null;
  packer_caption?: string | null;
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
export type CartonCustomerKey = "dmart" | "delmonte" | "apollo" | "trent" | "copack" | "more" | "handful"
  | "medplus" | "scootsy" | "candor";

export type CartonCustomer = {
  key: CartonCustomerKey;
  label: string;
  /** The layouts this customer's stickers use (the server enforces the same). */
  formats: LabelFormat[];
  /** How job cards / SOs spell the customer (the server's rule, for UX only);
   *  null for "candor", whose rows print for any customer. */
  pattern: RegExp | null;
};

export const CARTON_CUSTOMERS: CartonCustomer[] = [
  { key: "dmart", label: "DMart (Avenue Supermarts)", formats: ["dmart_brand", "imported", "compact"],
    pattern: /avenue\s*super\s*marts?|\bd\s*-?\s*mart\b/i },
  { key: "delmonte", label: "Del Monte Foods", formats: ["delmonte", "delmonte_wholesale"],
    pattern: /\bdel\s*-?\s*monte\b/i },
  // "APOLLO HEALTHCO LIMITED" on SOs.
  { key: "apollo", label: "Apollo Healthco", formats: ["apollo"],
    pattern: /\bapollo\b/i },
  // The label files of 20 Dec 2026 (migration 152).
  { key: "trent", label: "Trent Hypermarket", formats: ["trent_mrp", "trent_loose"],
    pattern: /\btrent\b/i },
  { key: "copack", label: "Co-packed brands (Natch, Alpino, Bajo)", formats: ["copack"],
    pattern: /\b(?:natch|alpino|bajo)\b/i },
  { key: "more", label: "More Retail", formats: ["more_munchin", "compact"],
    pattern: /\bmore\s+retail\b|\baditya\s+birla\s+retail\b|\babrl\b/i },
  { key: "handful", label: "Handful of Health", formats: ["hoh_loose"],
    pattern: /\bhandful\s+of\s+health\b/i },
  { key: "medplus", label: "MedPlus (EatRite)", formats: ["eatrite"],
    pattern: /\bmed\s*plus\b/i },
  { key: "scootsy", label: "Scootsy (Noice)", formats: ["noice"],
    pattern: /\bscootsy\b/i },
  // Not a customer: own-label and bulk rows, printed for whoever the job
  // card's customer is when that customer has no row of its own for the article.
  { key: "candor", label: "Candor own label / bulk (any customer)", formats: ["candor_own", "bulk", "compact", "importer_text", "ship_to"],
    pattern: null },
];

/** Candor's packing units as the label files print them — what a new row of a
 *  layout with a packed-by block starts with. */
export const CANDOR_UNITS = {
  w202a: {
    packer_name: "Candor Foods Private Limited",
    packer_address: "W-202A MIDC, TTC Industrial Area, Khairne, Navi Mumbai,Thane, Maharashtra, India - 400710.",
    packer_fssai: "10016022005363",
  },
  a185: {
    packer_name: "Candor Foods Pvt. Ltd,",
    packer_address: "A185, MIDC, TTC Industrial Area, Khairne,\nNavi Mumbai, Thane, Maharashtra - 400709.",
    packer_fssai: "11521998000014",
  },
} as const;

/** What a new article of each migration-152 layout starts with on the Carton
 *  Labels screen (the label files' own text) — change what differs. */
export const FORMAT_TEMPLATE: Partial<Record<LabelFormat, Partial<CartonLabelInput>>> = {
  trent_mrp: {
    packets_per_carton: 36, shelf_life_months: 4, packer_caption: "PROCESSED & PACKED BY",
    packer_name: CANDOR_UNITS.w202a.packer_name,
    packer_address: "W-202A MIDC, TTC Industrial Area, Khairne, Navi Mumbai, Navi Mumbai Municipal Corporation Vibhag A,\nThane, Maharashtra - 400710.",
    packer_fssai: CANDOR_UNITS.w202a.packer_fssai,
    marketer_name: "Trent Hypermarket Pvt. Ltd.",
    marketer_address: "26th Floor,Vios Tower, New Cuffe Parade, Sewri – Chembur Road, Near\nImax Dome Theatre, Wadala, Mumbai, Maharashtra – 400 037.",
    marketer_fssai: "10017022006910",
    storage_text: "STORE IN A COOL & DRY PLACE. ONCE OPENED, STORE IN AN AIRTIGHT CONTAINER.",
  },
  trent_loose: {
    pack_size_g: 1000, packets_per_carton: 10, shelf_life_months: 6, packer_caption: "IMPORTED, PACKED& MARKETED BY",
    ...CANDOR_UNITS.w202a, storage_text: "STORE IN A COOL & DRY PLACE.",
  },
  copack: {
    packets_per_carton: 24, shelf_life_months: 6, packer_caption: "Packed By", ...CANDOR_UNITS.a185,
    country_of_origin: "INDIA", storage_text: "STORE IN A COOL, DRY & HYGIENIC PLACE.",
  },
  candor_own: {
    packets_per_carton: 1, shelf_life_months: 6, packer_caption: "Process Packed & Marketed By",
    packer_name: "Candor Foods Pvt. Ltd,",
    packer_address: "PLOT NO,W202(A) MIDC, TTC Industrial Area, Khairne,\nNavi Mumbai, Thane, Maharashtra - 400710.",
    packer_fssai: "10016022005363", country_of_origin: "INDIA", storage_text: "STORE IN A COOL, DRY & HYGIENIC PLACE.",
  },
  bulk: {
    packets_per_carton: 1, shelf_life_months: 6, packer_name: "Candor Foods Pvt.Ltd.",
    packer_address: "Plot No.A-185, TTC Industrial Area,MIDC,Kairne,Navi-Mumbai 400709 Maharashtra,India\nwww.candorfoods.in",
    packer_fssai: "11521998000014",
  },
  compact: { packets_per_carton: 24, shelf_life_months: 6 },
  more_munchin: {
    packets_per_carton: 30, shelf_life_months: 6, packer_caption: "PACKED & MANUFACTURED BY",
    packer_name: "CANDOR FOODS PVT. LTD.",
    packer_address: "Plot No.A-185, TTC Industrial Area,MIDC,Kairne,Navi-Mumbai\n400709 Maharashtra,India   www.candorfoods.in",
    packer_fssai: "11521998000014",
  },
  hoh_loose: {
    pack_size_g: 1000, packets_per_carton: 1, shelf_life_months: 6, packer_caption: "PACKED BY",
    packer_name: CANDOR_UNITS.w202a.packer_name,
    packer_address: "W-202A MIDC, TTC\nIndustrial Area, Khairne, Navi Mumbai,Thane, Maharashtra, India - 400710.",
    packer_fssai: CANDOR_UNITS.w202a.packer_fssai,
    marketer_name: "Handful of Health pvt.ltd.",
    marketer_address: "Plot No.A-101,TTC Industrial Area,MIDC,kairne,Navi-Mumbai\n400710 Maharashtra,India\nwww.handfulofhealth",
    marketer_fssai: "11522998000380",
  },
  delmonte_wholesale: { pack_size_g: 200, packets_per_carton: 36, shelf_life_months: 12 },
  eatrite: { pack_size_g: 500, packets_per_carton: 16, shelf_life_months: 6 },
  noice: { pack_size_g: 90, packets_per_carton: 40, shelf_life_months: 4 },
  importer_text: { pack_size_g: 10000, packets_per_carton: 1, shelf_life_months: 18 },
  ship_to: { packets_per_carton: 1, shelf_life_months: 12 },
};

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
  return name ? CARTON_CUSTOMERS.find((c) => c.pattern?.test(name)) ?? null : null;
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
