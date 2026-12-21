// Outward, the parts that need neither a camera nor a server: what a new
// outward must carry, the sum done on each scanned box
//     net weight = gross weight − empty carton weight,
// what Print DC must be told, and the lines the delivery challan prints.
// The server repeats every check (server_replica outward_service.py); these are
// here so the operator is told before the request is sent.

/** A weight in kg as typed, rounded to the gram; null when it is not a number ≥ 0. */
export function readKg(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1000) / 1000;
}

/** What the New outward form holds, as typed. */
export type OutwardFormInput = {
  invoiceNumber: string;
  vehicleNumber: string;
  transporterName: string;
  driverName: string;
  driverPhone: string;
  lrNumber: string;
  emptyCartonWeight: string;
};

export type OutwardCreate = {
  invoice_number: string;
  vehicle_number: string;
  transporter_name: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  lr_number: string | null;
  empty_carton_weight: number;
};

export type OutwardFormCheck = { ok: true; body: OutwardCreate } | { ok: false; message: string };

const orNull = (s: string) => s.trim() || null;

/** The invoice number, the vehicle number and the empty carton weight are required. */
export function checkOutwardForm(input: OutwardFormInput): OutwardFormCheck {
  const invoice = input.invoiceNumber.trim();
  if (!invoice) return { ok: false, message: "Enter the invoice number." };
  const vehicle = input.vehicleNumber.trim();
  if (!vehicle) return { ok: false, message: "Enter the vehicle number." };
  if (input.emptyCartonWeight.trim() === "") return { ok: false, message: "Enter the empty carton weight." };
  const empty = readKg(input.emptyCartonWeight);
  if (empty === null) return { ok: false, message: "Empty carton weight must be a number, 0 or more." };
  return {
    ok: true,
    body: {
      invoice_number: invoice,
      vehicle_number: vehicle,
      transporter_name: orNull(input.transporterName),
      driver_name: orNull(input.driverName),
      driver_phone: orNull(input.driverPhone),
      lr_number: orNull(input.lrNumber),
      empty_carton_weight: empty,
    },
  };
}

export type GrossCheck =
  | { ok: true; gross: number; net: number }
  | { ok: false; message: string };

/** The typed gross weight of a box and the net weight left once the empty
 *  carton is taken off. A box no heavier than its empty carton is refused. */
export function checkGross(grossText: string, emptyCartonWeight: number): GrossCheck {
  if (grossText.trim() === "") return { ok: false, message: "Enter the gross weight." };
  const gross = readKg(grossText);
  if (gross === null || gross === 0) return { ok: false, message: "Gross weight must be more than 0." };
  const net = Math.round((gross - emptyCartonWeight) * 1000) / 1000;
  if (net <= 0) {
    return { ok: false, message: `Gross weight must be more than the empty carton weight (${formatKg(emptyCartonWeight)} kg).` };
  }
  return { ok: true, gross, net };
}

/** A weight for display: three decimals, "—" when there is none. */
export function formatKg(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || !Number.isFinite(Number(kg))) return "—";
  return Number(kg).toFixed(3);
}

// ── The delivery challan ────────────────────────────────────────────────────

export const MAX_CUSTOMER_NAME = 200;
export const MAX_CUSTOMER_ADDRESS = 1000;

/** What Print DC asks for, as typed. */
export type DcFormInput = {
  customerName: string;
  customerAddress: string;
  /** One of our sites, by its canonical name (lib/sites). */
  fromSite: string;
};

export type DcSave = {
  customer_name: string;
  customer_address: string;
  from_site: string;
};

export type DcFormCheck = { ok: true; body: DcSave } | { ok: false; message: string };

/** The challan goes to a customer, so all three are required: who the goods go
 *  to, where, and which of our sites they leave from. The address keeps its
 *  line breaks. */
export function checkDcForm(input: DcFormInput): DcFormCheck {
  const name = input.customerName.trim();
  if (!name) return { ok: false, message: "Enter the customer name." };
  if (name.length > MAX_CUSTOMER_NAME) {
    return { ok: false, message: `Customer name can be at most ${MAX_CUSTOMER_NAME} characters.` };
  }
  const address = input.customerAddress.trim();
  if (!address) return { ok: false, message: "Enter the customer address." };
  if (address.length > MAX_CUSTOMER_ADDRESS) {
    return { ok: false, message: `Customer address can be at most ${MAX_CUSTOMER_ADDRESS} characters.` };
  }
  const site = input.fromSite.trim();
  if (!site) return { ok: false, message: "Choose the site the goods are sent from." };
  return { ok: true, body: { customer_name: name, customer_address: address, from_site: site } };
}

/** What a challan line needs of a saved box. */
export type DcBox = {
  article: string;
  item_type: string | null;
  units: number | null;
  gross_weight: number;
  net_weight: number;
  scanned_at: string;
};

/** One line of the challan: every box of one article. */
export type DcLine = {
  article: string;
  /** FG, SFG or RM; "" when the box did not say. */
  category: string;
  boxes: number;
  /** Units in those boxes; null when none of them carries a count. */
  units: number | null;
  gross_weight: number;
  net_weight: number;
};

const grams = (kg: number) => Math.round(kg * 1000);

/** The boxes as the challan lists them: one line per article and type, in the
 *  order the articles were first scanned, with the boxes counted and the
 *  weights added up (in grams, so the totals carry no float dust). */
export function dcLines(boxes: readonly DcBox[]): DcLine[] {
  const inScanOrder = [...boxes].sort((a, b) => a.scanned_at.localeCompare(b.scanned_at));
  const lines = new Map<string, DcLine & { grossG: number; netG: number }>();
  for (const box of inScanOrder) {
    const article = box.article.trim();
    const category = (box.item_type ?? "").trim().toUpperCase();
    const key = `${article.toUpperCase()}__${category}`;
    let line = lines.get(key);
    if (!line) {
      line = { article, category, boxes: 0, units: null, gross_weight: 0, net_weight: 0, grossG: 0, netG: 0 };
      lines.set(key, line);
    }
    line.boxes += 1;
    if (box.units != null) line.units = (line.units ?? 0) + box.units;
    line.grossG += grams(box.gross_weight);
    line.netG += grams(box.net_weight);
  }
  return Array.from(lines.values()).map(({ grossG, netG, ...line }) => ({
    ...line, gross_weight: grossG / 1000, net_weight: netG / 1000,
  }));
}

/** The challan's bottom line. Units are null when no line carries a count. */
export function dcTotals(lines: readonly DcLine[]): { boxes: number; units: number | null; gross_weight: number; net_weight: number } {
  let boxes = 0, grossG = 0, netG = 0;
  let units: number | null = null;
  for (const line of lines) {
    boxes += line.boxes;
    if (line.units != null) units = (units ?? 0) + line.units;
    grossG += grams(line.gross_weight);
    netG += grams(line.net_weight);
  }
  return { boxes, units, gross_weight: grossG / 1000, net_weight: netG / 1000 };
}
