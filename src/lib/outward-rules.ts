// Outward, the parts that need neither a camera nor a server: what a new
// outward must carry, and the sum done on each scanned box
//     net weight = gross weight − empty carton weight.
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
