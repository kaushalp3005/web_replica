// Projections, the parts that need no server: what the form must carry before it
// is sent, how typed kg and rupees are read, and how amounts are shown.
// The server repeats every check (server_replica
// app/modules/projections/services/projection_service.py); these are here so the
// person filling the form is told before the request goes.

export const MAX_CUSTOMER_NAME = 200;

/** An article picked from the article master (GET /api/v1/projections/articles). */
export type ProjectionArticle = {
  sku_id: number;
  particulars: string;
  item_type: string | null;
};

/** What the New / Edit projection form holds, as typed. `articleText` is what
 *  the article box shows; `article` is set only by picking from the list, and
 *  typing in the box again clears it. */
export type ProjectionFormInput = {
  customerName: string;
  article: ProjectionArticle | null;
  articleText: string;
  quantityKg: string;
  valueInr: string;
};

export const BLANK_PROJECTION_FORM: ProjectionFormInput = {
  customerName: "", article: null, articleText: "", quantityKg: "", valueInr: "",
};

/** The body POST /api/v1/projections and PUT …/{id} take. */
export type ProjectionSave = {
  customer_name: string;
  sku_id: number;
  quantity_kg: number;
  value_inr: number;
};

export type ProjectionFormCheck =
  | { ok: true; body: ProjectionSave }
  | { ok: false; field: keyof ProjectionFormInput; message: string };

/** A number as typed, allowing Indian digit grouping (3,52,000) and a ₹ sign. */
function readNumber(text: string): number | null {
  const t = text.replace(/[,\s₹]/g, "");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Kg rounded to the gram; null unless it is more than 0. */
export function readQuantityKg(text: string): number | null {
  const n = readNumber(text);
  if (n === null) return null;
  const kg = Math.round(n * 1000) / 1000;
  return kg > 0 ? kg : null;
}

/** Rupees rounded to the paisa; null when it is not a number, 0 or more. */
export function readValueInr(text: string): number | null {
  const n = readNumber(text);
  if (n === null || n < 0) return null;
  return Math.round(n * 100) / 100;
}

/** The four fields, checked in the order the form shows them. */
export function checkProjectionForm(input: ProjectionFormInput): ProjectionFormCheck {
  const customer = input.customerName.split(/\s+/).filter(Boolean).join(" ");
  if (!customer) return { ok: false, field: "customerName", message: "Enter the customer name." };
  if (customer.length > MAX_CUSTOMER_NAME) {
    return { ok: false, field: "customerName", message: `Customer name can be at most ${MAX_CUSTOMER_NAME} characters.` };
  }
  if (!input.article) return { ok: false, field: "article", message: "Pick the article from the list." };
  if (input.quantityKg.trim() === "") return { ok: false, field: "quantityKg", message: "Enter the quantity in kg." };
  const quantity = readQuantityKg(input.quantityKg);
  if (quantity === null) {
    return { ok: false, field: "quantityKg", message: "Quantity must be a number more than 0 kg." };
  }
  if (input.valueInr.trim() === "") return { ok: false, field: "valueInr", message: "Enter the value in INR." };
  const value = readValueInr(input.valueInr);
  if (value === null) return { ok: false, field: "valueInr", message: "Value must be a number, 0 or more." };
  return {
    ok: true,
    body: { customer_name: customer, sku_id: input.article.sku_id, quantity_kg: quantity, value_inr: value },
  };
}

/** The fields of a saved projection that the Edit form starts from. */
export type SavedProjectionFields = {
  projection_id: number;
  customer_name: string;
  sku_id: number | null;
  article_name: string;
  item_type: string | null;
  quantity_kg: number;
  value_inr: number;
};

/** The Edit form for a saved projection. Its article counts as picked when it
 *  carries its sku id; without one it must be picked again. */
export function formFromProjection(p: SavedProjectionFields): ProjectionFormInput {
  return {
    customerName: p.customer_name,
    article: p.sku_id ? { sku_id: p.sku_id, particulars: p.article_name, item_type: p.item_type } : null,
    articleText: p.article_name,
    quantityKg: String(p.quantity_kg),
    valueInr: String(p.value_inr),
  };
}

const INR = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const KG = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 3 });

/** ₹3,52,000.00 */
export function formatInr(n: number): string {
  return INR.format(n);
}

/** 1,234.5 (kg, up to 3 decimals) */
export function formatKg(n: number): string {
  return KG.format(n);
}
